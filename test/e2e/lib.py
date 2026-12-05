"""Shared CDP harness for the Codex WebUI browser e2e tests.

Prerequisites: a running WebUI (WEBUI_URL), its password file
(WEBUI_PASSWORD_FILE), Chrome, python3 + websocket-client.
"""

import json
import os
import shutil
import socket
import subprocess
import tempfile
import time
import urllib.request

from websocket import create_connection

WEBUI_URL = os.environ.get('WEBUI_URL', 'http://127.0.0.1:8899').rstrip('/')
PASSWORD_FILE = os.environ.get('WEBUI_PASSWORD_FILE', '/root/.codex-webui-password')
REPO_ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))


def free_port():
    with socket.socket() as sock:
        sock.bind(('127.0.0.1', 0))
        return sock.getsockname()[1]


def chrome_bin():
    return (os.environ.get('CHROME_BIN') or shutil.which('google-chrome')
            or shutil.which('chromium') or shutil.which('chromium-browser'))


class Browser:
    """Headless Chrome driven over the DevTools protocol, mobile-emulated."""

    def __init__(self, width=390, height=844):
        binary = chrome_bin()
        if not binary:
            raise RuntimeError('no Chrome binary found; set CHROME_BIN')
        self.port = free_port()
        self.profile = tempfile.mkdtemp(prefix='webui-e2e-')
        self.proc = subprocess.Popen([
            binary, '--headless=new', f'--remote-debugging-port={self.port}',
            f'--user-data-dir={self.profile}', '--no-first-run', '--no-default-browser-check',
            '--disable-gpu', '--no-sandbox', '--remote-allow-origins=*', 'about:blank',
        ], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        time.sleep(2)
        targets = json.load(urllib.request.urlopen(f'http://127.0.0.1:{self.port}/json'))
        self.ws = create_connection(
            [t for t in targets if t['type'] == 'page'][0]['webSocketDebuggerUrl'], timeout=15)
        self.counter = 0
        self.send('Emulation.setDeviceMetricsOverride', {
            'width': width, 'height': height, 'deviceScaleFactor': 3, 'mobile': True,
        })
        self.send('Emulation.setTouchEmulationEnabled', {'enabled': True, 'maxTouchPoints': 5})

    def close(self):
        try:
            self.proc.terminate()
            self.proc.wait(timeout=5)
        finally:
            shutil.rmtree(self.profile, ignore_errors=True)

    def send(self, method, params=None):
        self.counter += 1
        self.ws.send(json.dumps({'id': self.counter, 'method': method, 'params': params or {}}))
        while True:
            message = json.loads(self.ws.recv())
            if message.get('id') == self.counter:
                return message.get('result', message)

    def ev(self, expr, wait=0):
        """Evaluate JS in the page; raise on uncaught exceptions."""
        result = self.send('Runtime.evaluate', {
            'expression': expr, 'returnByValue': True, 'awaitPromise': True,
        })
        if 'exceptionDetails' in result:
            raise RuntimeError(result['exceptionDetails'])
        if wait:
            time.sleep(wait)
        return result.get('result', {}).get('value')

    def goto(self, url, wait=2.0):
        self.send('Page.navigate', {'url': url})
        time.sleep(wait)

    # --- app-level helpers -------------------------------------------------

    def login(self, prefs=None):
        """Log in through the real login form. prefs: dict stored before the
        main page loads (loadPrefs caches state.prefs at initialize time)."""
        self.goto(f'{WEBUI_URL}/login.html', 1.5)
        password = open(PASSWORD_FILE).read().strip()
        self.ev(f"document.getElementById('password').value = {json.dumps(password)};")
        self.ev("document.getElementById('login-form').requestSubmit();")
        time.sleep(1.5)
        if prefs is not None:
            self.ev(f"localStorage.setItem('codex-webui-prefs-v1', {json.dumps(json.dumps(prefs))});")

    def open_main(self, force_new_thread=True):
        self.goto(f'{WEBUI_URL}/')
        # Serialize synthetic touch dispatches: headless Chrome can coalesce
        # touchMove dispatches and leak one into the next gesture otherwise.
        self.ev("window.__tc = {s: 0, m: 0, e: 0};"
                " ['touchstart', 'touchmove', 'touchend'].forEach((n) =>"
                " document.addEventListener(n, () => window.__tc[n[5] === 's' ? 's' : n[5] === 'm' ? 'm' : 'e']++, {capture: true}));")
        # The shared daemon often has other sessions running; the page would
        # auto-resume one of them (openThread closes the sidebar mid-test).
        # loadThreads() can take seconds, so wait for its first render before
        # clicking New thread. Clicking earlier lets initialize() call
        # openThread() afterwards and re-activate that thread mid-test.
        if force_new_thread:
            deadline = time.time() + 10
            while time.time() < deadline:
                if self.ev("!!document.querySelector('#thread-list .thread-item')"):
                    break
                time.sleep(0.1)
            self.new_thread()
            time.sleep(0.6)
            if self.running() or self.ev("localStorage.getItem('codex-webui-active-thread')"):
                self.new_thread()
                time.sleep(0.6)
            if self.running() or self.ev("localStorage.getItem('codex-webui-active-thread')"):
                raise RuntimeError('could not reach a clean New-thread state')

    def new_thread(self):
        self.ev("document.getElementById('new-thread').click()")
        time.sleep(0.3)

    def send_msg(self, text):
        self.ev(f"""(() => {{
            const msg = document.getElementById('message');
            msg.value = {json.dumps(text)};
            msg.dispatchEvent(new Event('input', {{bubbles: true}}));
            document.getElementById('composer-form').requestSubmit();
        }})()""")

    # --- app state (DOM-observable only; app.js internals are block-scoped) --

    def running(self):
        return not self.ev("document.getElementById('interrupt').classList.contains('hidden')")

    def wait_running(self, timeout=40, settle=0.8):
        start = time.time()
        while time.time() - start < timeout:
            if self.running():
                # thread/status/changed shows Stop before turn/started sets turnId
                time.sleep(settle)
                return time.time() - start
            time.sleep(0.25)
        raise AssertionError('turn never started (Stop not visible)')

    def wait_stopped(self, timeout=15):
        start = time.time()
        while time.time() - start < timeout:
            if not self.running():
                return time.time() - start
            time.sleep(0.25)
        raise AssertionError('turn never stopped (Stop still visible)')

    # --- input --------------------------------------------------------------

    def _barrier(self, kind, count):
        start = time.time()
        while time.time() - start < 3:
            if self.ev(f'window.__tc.{kind}') >= count:
                return
            time.sleep(0.03)
        raise AssertionError(f'touch {kind} barrier {count} timed out')

    def _dispatch_touch(self, kind, points):
        short = {'touchStart': 's', 'touchMove': 'm', 'touchEnd': 'e'}[kind]
        before = self.ev(f'window.__tc.{short}')
        self.send('Input.dispatchTouchEvent', {'type': kind, 'touchPoints': points})
        self._barrier(short, before + 1)

    def tap(self, x, y):
        self._dispatch_touch('touchStart', [{'x': x, 'y': y}])
        self._dispatch_touch('touchEnd', [])
        time.sleep(0.3)

    def swipe(self, x0, y0, x1, y1, step_ms=40):
        """One synthetic move straight to the endpoint: consecutive touchMove
        dispatches get coalesced by headless Chrome."""
        self._dispatch_touch('touchStart', [{'x': x0, 'y': y0}])
        time.sleep(step_ms / 1000)
        self._dispatch_touch('touchMove', [{'x': x1, 'y': y1}])
        time.sleep(step_ms / 1000)
        self._dispatch_touch('touchEnd', [])
        time.sleep(0.4)

    def click(self, expr):
        self.ev(f"document.querySelector({json.dumps(expr)}).click()")

    def mouse_click(self, x, y):
        self.send('Input.dispatchMouseEvent', {
            'type': 'mousePressed', 'x': x, 'y': y, 'button': 'left', 'clickCount': 1})
        self.send('Input.dispatchMouseEvent', {
            'type': 'mouseReleased', 'x': x, 'y': y, 'button': 'left', 'clickCount': 1})
