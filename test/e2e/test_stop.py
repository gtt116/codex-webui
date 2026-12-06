#!/usr/bin/env python3
"""Stop button two-step confirm against real daemon turns."""

import os
import sys
import time

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from lib import Browser

PROMPT = 'Write the numbers from 1 to 500, one per line. No other text.'


def arm_stop(browser, timeout=25):
    """Click Stop until it arms. thread/status/changed can show the button
    before turn/started sets state.turnId, so a single early click is a no-op."""
    start = time.time()
    while time.time() - start < timeout:
        if not browser.running():
            raise AssertionError('turn ended before Stop could be armed')
        browser.click('#interrupt')
        # Arming is synchronous in the click handler; return immediately so
        # the double-tap guard window (350ms) stays usable by later steps.
        if browser.ev("document.getElementById('interrupt').classList.contains('armed')"):
            return
        time.sleep(0.3)
    raise AssertionError('Stop button never armed: ' + browser.ev("JSON.stringify({title: document.getElementById('thread-title').textContent, msgs: document.querySelectorAll('#conversation .message').length, toast: document.querySelector('.toast:not(.hidden)') ? document.querySelector('.toast:not(.hidden)').textContent : null, banner: !document.getElementById('running-banner').classList.contains('hidden')})"))


def main():
    browser = Browser()
    try:
        browser.login()
        browser.open_main()

        def state():
            return browser.ev("""(() => {
                const b = document.getElementById('interrupt');
                return {hidden: b.classList.contains('hidden'), armed: b.classList.contains('armed'), text: b.textContent};
            })()""")

        browser.send_msg(PROMPT)
        browser.wait_running()

        arm_stop(browser)
        st = state()
        assert not st['hidden'] and st['armed'] and st['text'] == 'Confirm stop', st
        print('1. first tap -> armed "Confirm stop": PASS')

        time.sleep(0.1)
        browser.click('#interrupt')
        st = state()
        assert st['armed'] and browser.running(), st
        print('2. second tap 100ms later (double-tap) -> still armed: PASS')

        browser.click('.workspace')
        st = state()
        assert not st['armed'] and st['text'] == 'Stop' and browser.running(), st
        print('3. tap outside -> disarmed: PASS')

        arm_stop(browser)
        time.sleep(5.3)
        st = state()
        assert not st['armed'] and st['text'] == 'Stop' and browser.running(), st
        print('4. 5s timeout -> auto disarmed, turn still running: PASS')

        arm_stop(browser)
        time.sleep(0.7)
        rect = browser.ev("""(() => {
            const r = document.getElementById('interrupt').getBoundingClientRect();
            return {x: r.x + r.width / 2, y: r.y + r.height / 2};
        })()""")
        browser.mouse_click(rect['x'], rect['y'])
        browser.wait_stopped()
        st = state()
        assert not st['armed'] and st['text'] == 'Stop', st
        print('5. deliberate second tap (real mouse) -> turn interrupted: PASS')

        browser.send_msg(PROMPT)
        browser.wait_running()
        arm_stop(browser)
        colors = browser.ev("""(() => {
            const b = document.getElementById('interrupt');
            const prev = document.body.dataset.theme;
            document.body.dataset.theme = 'dark';
            const dark = getComputedStyle(b).backgroundColor;
            document.body.dataset.theme = 'light';
            const light = getComputedStyle(b).backgroundColor;
            document.body.dataset.theme = prev;
            return {dark, light};
        })()""")
        assert colors['dark'] != colors['light'], colors
        print('6. armed style theme-aware: PASS')
        browser.click('.workspace')

        browser.ev("""(() => {
            const msg = document.getElementById('message');
            msg.value = '/stop';
            msg.dispatchEvent(new Event('input', {bubbles: true}));
            msg.dispatchEvent(new KeyboardEvent('keydown', {key: 'Enter', bubbles: true, cancelable: true}));
        })()""")
        browser.wait_stopped()
        st = state()
        assert st['text'] == 'Stop' and not st['armed'], st
        print('7. /stop command -> immediate interrupt, never armed: PASS')
        print('ALL PASS')
        return 0
    finally:
        browser.close()


if __name__ == '__main__':
    sys.exit(main())
