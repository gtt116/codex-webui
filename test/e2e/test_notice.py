#!/usr/bin/env python3
"""Background completion notice: card, sound/vibration, and a jump to latest."""

import json
import os
import sys
import time

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from lib import Browser

INSTRUMENT = r"""
window.__vib = [];
window.__osc = 0;
try {
  Object.defineProperty(navigator, 'vibrate', {
    configurable: true,
    value: (pattern) => { window.__vib.push(pattern); return true; },
  });
} catch (error) {}
const patchAudio = (Ctor) => {
  if (!Ctor) return;
  const original = Ctor.prototype.createOscillator;
  Ctor.prototype.createOscillator = function patched() {
    window.__osc += 1;
    return original.call(this);
  };
};
patchAudio(window.AudioContext || window.webkitAudioContext);
"""


def main():
    browser = Browser(width=1200, height=900)
    try:
        browser.login()
        browser.send('Page.enable', {})
        browser.send('Page.addScriptToEvaluateOnNewDocument', {'source': INSTRUMENT})

        # Leave thread 2 with a saved reading position at the very top.
        browser.goto(browser_url() + '/', 3.0)
        deadline = time.time() + 15
        while time.time() < deadline:
            if browser.ev("document.querySelectorAll('#thread-list .thread-item').length > 2"):
                break
            time.sleep(0.3)
        browser.ev("document.querySelector('#thread-list .thread-item[data-thread-id=\"mock-t2\"]').click()")
        deadline = time.time() + 10
        while time.time() < deadline and browser.ev("document.getElementById('conversation').children.length") == 0:
            time.sleep(0.1)
        time.sleep(1.0)
        maxv = browser.ev("document.getElementById('conversation').scrollHeight - document.getElementById('conversation').clientHeight")
        assert maxv > 150, maxv
        browser.ev("document.getElementById('conversation').scrollTop = 0")
        browser.ev("document.getElementById('conversation').dispatchEvent(new Event('scroll'))")
        # Scrolling to the top pages in older turns; wait for that to settle,
        # then the saved reading position is somewhere upstream, not the end.
        deadline = time.time() + 8
        while time.time() < deadline:
            if browser.ev("document.querySelectorAll('#conversation .message').length") >= 80:
                break
            time.sleep(0.15)
        time.sleep(0.4)
        reading = browser.ev("""(() => {
            const c = document.getElementById('conversation');
            return { top: Math.round(c.scrollTop), max: Math.round(c.scrollHeight - c.clientHeight) };
        })()""")
        assert reading['max'] > reading['top'] > 0, reading

        # Move to a clean new thread, then complete a background turn on thread 2.
        browser.new_thread()
        time.sleep(0.4)
        browser.ev("document.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }))")
        sent = browser.ev("""(async () => {
            const cwd = document.getElementById('thread-path').textContent;
            const response = await fetch('/api/threads/mock-t2/messages', {
                method: 'POST',
                headers: {'Content-Type': 'application/json'},
                body: JSON.stringify({text: 'notify-done', cwd, permissionMode: ''}),
            });
            return response.status;
        })()""")
        assert sent == 202, sent

        deadline = time.time() + 15
        while time.time() < deadline:
            if browser.ev("document.querySelectorAll('.thread-notice').length > 0"):
                break
            time.sleep(0.3)
        time.sleep(0.6)
        state = json.loads(browser.ev("""JSON.stringify({
            notices: [...document.querySelectorAll('.thread-notice')].map((n) => ({
                head: n.querySelector('strong').textContent,
                name: n.querySelector('span').textContent,
            })),
            vib: window.__vib,
            osc: window.__osc,
        })"""))
        assert len(state['notices']) == 1, state
        assert state['notices'][0]['head'] == 'Task finished', state
        assert state['notices'][0]['name'] == 'Mock thread 2', state
        assert state['vib'] and state['vib'][0] == [90, 50, 90], state
        assert state['osc'] >= 2, state
        print('1. notice card + vibration + two-tone chime: PASS')

        # Clicking the notice must land on the latest message, not the saved top.
        browser.ev("document.querySelector('.thread-notice').click()")
        deadline = time.time() + 10
        while time.time() < deadline:
            if browser.ev("document.getElementById('thread-title').textContent") == 'Mock thread 2':
                break
            time.sleep(0.2)
        time.sleep(1.5)
        assert browser.ev("document.getElementById('thread-title').textContent") == 'Mock thread 2'
        assert browser.ev("document.querySelectorAll('.thread-notice').length") == 0
        view = json.loads(browser.ev("""JSON.stringify((() => {
            const c = document.getElementById('conversation');
            return {
                top: Math.round(c.scrollTop),
                atBottom: c.scrollHeight - c.scrollTop - c.clientHeight < 5,
                lastVisible: (() => {
                    const msgs = [...c.querySelectorAll('.message')];
                    const last = msgs[msgs.length - 1];
                    if (!last) return null;
                    const r = last.getBoundingClientRect();
                    const cr = c.getBoundingClientRect();
                    return r.top >= cr.top - 2 && r.top < cr.bottom;
                })(),
            };
        })())"""))
        assert view['top'] > 0 and view['atBottom'], view
        assert view['lastVisible'], view
        print('2. notice jumps to the latest message instead of the saved top: PASS')
        print('ALL PASS')
        return 0
    finally:
        browser.close()


def browser_url():
    return os.environ.get('WEBUI_URL', 'http://127.0.0.1:8899').rstrip('/')


if __name__ == '__main__':
    sys.exit(main())
