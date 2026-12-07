#!/usr/bin/env python3
"""Run browser e2e scenarios against a mock app-server.

Starts this checkout's server.js on its own loopback port (default 8898, not
the production 8899) with an isolated WEBUI_DATA_DIR and a throwaway workspace,
generates a test-only password, and points CODEX_APP_SERVER_CMD at
test/e2e/mock_app_server.js. The live WebUI service keeps running; no real
Codex turns or tokens are used.
"""

import os
import random
import shutil
import string
import subprocess
import sys
import tempfile
import time
import urllib.request

HERE = os.path.dirname(os.path.abspath(__file__))
REPO = os.path.dirname(os.path.dirname(HERE))
HOST = '127.0.0.1'
PORT = int(os.environ.get('E2E_MOCK_PORT') or 8898)
BASE = f'http://{HOST}:{PORT}'
WIN = os.name == 'nt'

SCENARIOS = [
    'test_mobile.py',
    'test_swipe.py',
    'test_thread_switch.py',
    'test_thread_pagination.py',
    'test_user_jump.py',
    'test_thread_timeout.py',
    'test_scroll_memory.py',
    'test_queue.py',
    'test_project.py',
    'test_worktree.py',
    'test_markdown.py',
    'test_notice.py',
    'test_toast.py',
    'test_model_select.py',
    'test_reconnect.py',
    'test_running_state.py',
    'test_stop.py',
    'test_banner.py',
    'test_fleet_filter.py',
]
DAEMON_SCENARIOS = {'test_stop.py', 'test_banner.py', 'test_fleet_filter.py'}


def node_bin():
    return (os.environ.get('NODE_BIN')
            or shutil.which('node')
            or r'C:\Program Files\nodejs\node.exe')


def chrome_bin():
    if os.environ.get('CHROME_BIN'):
        return os.environ['CHROME_BIN']
    candidates = [
        r'C:\Program Files (x86)\Google\Chrome\Application\chrome.exe',
        r'C:\Program Files\Google\Chrome\Application\chrome.exe',
        r'C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe',
        r'C:\Program Files\Microsoft\Edge\Application\msedge.exe',
    ]
    for candidate in candidates:
        if os.path.exists(candidate):
            return candidate
    return shutil.which('google-chrome') or shutil.which('chromium') or shutil.which('msedge')


def make_password(node):
    password = ''.join(random.choice(string.ascii_letters + string.digits) for _ in range(20))
    script = (
        'const c=require("node:crypto");'
        'const s=c.randomBytes(24).toString("hex");'
        'console.log(s);'
        'console.log(c.scryptSync(process.argv[1],s,64).toString("hex"));'
    )
    out = subprocess.check_output([node, '-e', script, password], text=True).split()
    return password, out[0], out[1]


def wait_http(url, timeout=25):
    deadline = time.time() + timeout
    while time.time() < deadline:
        try:
            with urllib.request.urlopen(url, timeout=2) as response:
                if response.status == 200:
                    return True
        except Exception:
            pass
        time.sleep(0.4)
    return False


def main():
    ui_only = bool(os.environ.get('E2E_UI_ONLY'))
    requested = sys.argv[1:]
    selected = requested or [n for n in SCENARIOS if not (ui_only and n in DAEMON_SCENARIOS)]
    if ui_only:
        skipped = sorted(DAEMON_SCENARIOS)
        print(f'E2E_UI_ONLY=1: skipping real-turn scenarios: {", ".join(skipped)}\n', flush=True)

    chrome = chrome_bin()
    node = node_bin()
    if not chrome:
        print('No Chrome/Edge binary found; set CHROME_BIN.', file=sys.stderr)
        return 2

    # Refuse to reuse an unrelated server on this port (it would break login).
    import socket
    probe = socket.socket()
    probe.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
    try:
        probe.bind((HOST, PORT))
    except OSError:
        print(f'Port {PORT} is already in use; set E2E_MOCK_PORT or stop the other process.', file=sys.stderr)
        return 2
    finally:
        probe.close()

    temp = tempfile.mkdtemp(prefix='codex-webui-mock-e2e-')
    workspace = os.path.join(temp, 'workspace')
    os.makedirs(os.path.join(workspace, 'webui-probe'), exist_ok=True)
    password_file = os.path.join(temp, 'password.txt')
    log_path = os.path.join(temp, 'server.log')

    password, salt, pwhash = make_password(node)
    with open(password_file, 'w', encoding='utf-8') as handle:
        handle.write(password)

    env = os.environ.copy()
    env.update({
        'HOST': HOST,
        'PORT': str(PORT),
        'WORKSPACE_ROOT': workspace,
        'WORKSPACE_ROOTS': workspace,
        'PASSWORD_SALT': salt,
        'PASSWORD_HASH': pwhash,
        'SESSION_HOURS': '24',
        # server.js splits CODEX_APP_SERVER_CMD on spaces, so keep 'node' on PATH here.
        'CODEX_APP_SERVER_CMD': f'node {os.path.join(HERE, "mock_app_server.js")}',
        'MOCK_CWD': workspace,
        'MOCK_HISTORY': '40',
        'WEBUI_DATA_DIR': os.path.join(temp, 'data'),
        # Mock responses are immediate; only mock-timeout intentionally stalls.
        'THREAD_RPC_TIMEOUT_MS': '100',
    })

    log = open(log_path, 'wb')
    popen_kwargs = {'cwd': REPO, 'env': env, 'stdout': log, 'stderr': subprocess.STDOUT}
    if WIN:
        popen_kwargs['creationflags'] = subprocess.CREATE_NO_WINDOW
    proc = subprocess.Popen([node, 'server.js'], **popen_kwargs)

    failures = []
    try:
        if not wait_http(BASE + '/login.html'):
            print('mock WebUI did not start; log:', log_path, file=sys.stderr)
            try:
                with open(log_path, 'r', encoding='utf-8', errors='replace') as handle:
                    print(handle.read()[-4000:], file=sys.stderr)
            except Exception:
                pass
            return 2

        child_env = os.environ.copy()
        child_env.update({
            'WEBUI_URL': BASE,
            'WEBUI_PASSWORD_FILE': password_file,
            'CHROME_BIN': chrome,
            'E2E_WORKSPACE_ROOT': workspace,
        })

        for name in selected:
            print(f'=== {name} (mock) ===', flush=True)
            started = time.time()
            code = subprocess.call([sys.executable, os.path.join(HERE, name)], env=child_env)
            status = 'PASS' if code == 0 else 'FAIL'
            print(f'--- {name}: {status} in {time.time() - started:.1f}s\n', flush=True)
            if code != 0:
                failures.append(name)
    finally:
        log.close()
        try:
            if WIN:
                subprocess.call(['taskkill', '/PID', str(proc.pid), '/T', '/F'],
                                stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
            else:
                proc.terminate()
                proc.wait(timeout=10)
        except Exception:
            pass
        shutil.rmtree(temp, ignore_errors=True)

    if failures:
        print(f'{len(failures)} scenario(s) failed: {", ".join(failures)}')
        return 1
    print(f'ALL {len(selected)} MOCK SCENARIOS PASS')
    return 0


if __name__ == '__main__':
    sys.exit(main())
