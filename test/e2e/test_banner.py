#!/usr/bin/env python3
"""Running banner pinned to the bottom of the conversation, real turns."""

import os
import sys
import time

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from lib import Browser

PROMPT = 'Write the numbers from 1 to 500, one per line. No other text.'


def main():
    browser = Browser()
    try:
        browser.login()
        browser.open_main()

        def banner():
            return browser.ev("""(() => {
                const b = document.getElementById('running-banner');
                const r = b.getBoundingClientRect();
                const pulse = getComputedStyle(b.querySelector('.activity-pulse'));
                return {hidden: b.classList.contains('hidden'), text: b.textContent.trim(),
                        x: Math.round(r.x), w: Math.round(r.width), bottom: Math.round(r.bottom),
                        anim: pulse.animationName, pointer: getComputedStyle(b).pointerEvents,
                        isRunning: document.querySelector('.workspace').classList.contains('is-running')};
            })()""")

        st = banner()
        assert st['hidden'] and not st['isRunning'], st
        print('0. idle -> banner hidden: PASS')

        browser.send_msg(PROMPT)
        start = time.time()
        while time.time() - start < 40:
            if not banner()['hidden']:
                break
            time.sleep(0.25)
        time.sleep(0.8)
        st = banner()
        assert not st['hidden'] and st['isRunning'] and st['text'], st
        assert st['anim'] == 'pulse' and st['pointer'] == 'auto', st
        conv = browser.ev("""(() => {
            const c = document.getElementById('conversation').getBoundingClientRect();
            return {x: Math.round(c.x), w: Math.round(c.width), bottom: Math.round(c.bottom)};
        })()""")
        center = st['x'] + st['w'] / 2
        assert abs(center - (conv['x'] + conv['w'] / 2)) <= 2, (st, conv)
        assert conv['bottom'] - st['bottom'] <= 20, (st, conv)
        print(f"1. running -> banner visible, pulse, bottom-center (x={st['x']}): PASS")

        # The newest message must stay clear of the floating banner.
        newest = browser.ev("""(() => {
            const msgs = [...document.querySelectorAll('#conversation .message')];
            const last = msgs[msgs.length - 1];
            if (!last) return null;
            const b = document.getElementById('running-banner').getBoundingClientRect();
            const r = last.getBoundingClientRect();
            return {bug: Math.round(r.bottom - b.top), pad: getComputedStyle(document.getElementById('conversation')).paddingBottom};
        })()""")
        assert newest and newest['bug'] <= 1, newest

        colors = browser.ev("""(() => {
            const b = document.getElementById('running-banner');
            const grab = () => ({bg: getComputedStyle(b).backgroundColor, fg: getComputedStyle(b).color});
            const prev = document.body.dataset.theme;
            document.body.dataset.theme = 'dark';
            const dark = grab();
            document.body.dataset.theme = 'light';
            const light = grab();
            document.body.dataset.theme = prev;
            return {dark, light};
        })()""")
        assert colors['dark']['bg'] != colors['light']['bg'], colors
        print('2. theme-aware colors: PASS')

        time.sleep(2.5)
        browser.ev("""(() => {
            const c = document.getElementById('conversation');
            if (c.scrollHeight <= c.clientHeight) {
                const spacer = document.createElement('div');
                spacer.style.height = '2000px';
                c.append(spacer);
            }
            c.scrollTop = 0;
        })()""")
        time.sleep(0.3)
        # Streaming auto-follow fights the test scroll for a moment; retry until
        # the scroll-to-top sticks (followOutput flips false once it does).
        jump = {'hidden': True}
        for _ in range(6):
            browser.ev("document.getElementById('conversation').scrollTop = 0")
            time.sleep(0.25)
            jump = browser.ev("""(() => {
                const r = document.getElementById('jump-latest').getBoundingClientRect();
                return {hidden: document.getElementById('jump-latest').classList.contains('hidden'),
                        y: Math.round(r.y), h: Math.round(r.height)};
            })()""")
            if not jump['hidden']:
                break
        assert not jump['hidden'], 'jump-latest did not appear'
        banner_state = banner()
        assert jump['y'] + jump['h'] <= banner_state['bottom'] - 6, (jump, banner_state)
        print(f"3. jump-latest stacks above banner (y={jump['y']} < bottom={banner_state['bottom']}): PASS")

        browser.ev("""(() => {
            const msg = document.getElementById('message');
            msg.value = '/stop';
            msg.dispatchEvent(new Event('input', {bubbles: true}));
            msg.dispatchEvent(new KeyboardEvent('keydown', {key: 'Enter', bubbles: true, cancelable: true}));
        })()""")
        start = time.time()
        while time.time() - start < 15:
            if banner()['hidden']:
                break
            time.sleep(0.25)
        st = banner()
        assert st['hidden'] and not st['isRunning'], st
        print('4. turn stopped -> banner hidden: PASS')

        browser.new_thread()
        browser.send_msg('Run this exact shell command: echo webui-banner-e2e. Reply with its output.')
        start = time.time()
        while time.time() - start < 40:
            text = banner()['text']
            if 'webui-banner-e2e' in text:
                break
            time.sleep(0.3)
        assert 'webui-banner-e2e' in banner()['text'], banner()
        print('5. banner mirrors the running command (echo webui-banner-e2e): PASS')
        browser.wait_stopped(timeout=60)
        assert banner()['hidden']
        print('6. turn completes naturally -> banner hidden: PASS')
        print('ALL PASS')
        return 0
    finally:
        browser.close()


if __name__ == '__main__':
    sys.exit(main())
