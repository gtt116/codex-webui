#!/usr/bin/env python3
"""Background completion notice: in-app card plus sound/vibration hooks."""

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
        browser.open_main()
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

        browser.ev("document.querySelector('.thread-notice').click()")
        deadline = time.time() + 8
        while time.time() < deadline:
            if browser.ev("document.getElementById('thread-title').textContent") == 'Mock thread 2':
                break
            time.sleep(0.2)
        assert browser.ev("document.getElementById('thread-title').textContent") == 'Mock thread 2'
        assert browser.ev("document.querySelectorAll('.thread-notice').length") == 0
        print('2. notice opens the finished thread and dismisses: PASS')
        print('ALL PASS')
        return 0
    finally:
        browser.close()


if __name__ == '__main__':
    sys.exit(main())
