#!/usr/bin/env python3
"""Quick navigation between user messages (buttons + Alt+arrows)."""

import json
import os
import sys
import time

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from lib import Browser


def snap(browser):
    return json.loads(browser.ev("""JSON.stringify((() => {
        const c = document.getElementById('conversation');
        const anchors = [...c.querySelectorAll('article.message.user')];
        const viewTop = c.getBoundingClientRect().top;
        const flash = document.querySelector('.message.jump-flash');
        const current = (flash && anchors.includes(flash))
            ? flash
            : (anchors.find((a) => a.getBoundingClientRect().bottom > viewTop + 1)
                || anchors[anchors.length - 1]);
        return {
            count: anchors.length,
            index: anchors.indexOf(current),
            text: current ? current.textContent.trim() : null,
            group: !document.getElementById('jump-user-group').classList.contains('hidden'),
            prev: !document.getElementById('jump-user-prev').classList.contains('hidden'),
            next: !document.getElementById('jump-user-next').classList.contains('hidden'),
            prevDisabled: document.getElementById('jump-user-prev').disabled,
            nextDisabled: document.getElementById('jump-user-next').disabled,
            prevRect: (() => { const r = document.getElementById('jump-user-prev').getBoundingClientRect(); return [Math.round(r.x), Math.round(r.y)]; })(),
            nextRect: (() => { const r = document.getElementById('jump-user-next').getBoundingClientRect(); return [Math.round(r.x), Math.round(r.y)]; })(),
            flash: Boolean(flash),
            flashText: flash ? flash.textContent.trim() : null,
        };
    })())"""))


def wait_user_count(browser, count, timeout=10):
    deadline = time.time() + timeout
    while time.time() < deadline:
        if browser.ev("document.querySelectorAll('#conversation .message.user').length") >= count:
            return True
        time.sleep(0.15)
    return False


def alt_arrow(browser, key):
    browser.ev(f"""(() => {{
        document.getElementById('message').focus();
        document.dispatchEvent(new KeyboardEvent('keydown', {{
            key: {json.dumps(key)}, altKey: true, bubbles: true, cancelable: true,
        }}));
    }})()""")


def main():
    browser = Browser(width=1200, height=900)
    try:
        browser.login()
        browser.open_main()
        browser.ev("""(() => {
            const rows = [...document.querySelectorAll('#thread-list .thread-item')];
            (rows.find((row) => !row.querySelector('.thread-activity')) || rows[0]).click();
        })()""")
        assert wait_user_count(browser, 30), 'thread did not render the first page'
        time.sleep(1.0)
        state = snap(browser)
        assert state['count'] == 30, state
        assert state['group'] and state['prev'] and state['next'], state
        assert not state['prevDisabled'] and not state['nextDisabled'], state
        start = state['index']
        prevRect = state['prevRect']
        nextRect = state['nextRect']
        assert f'history user line {10 + start}' in state['text'], state
        print(f'1. group and both directions visible at the newest page (index {start}): PASS')

        browser.ev("document.getElementById('jump-user-prev').click()")
        time.sleep(0.9)
        state = snap(browser)
        assert state['index'] == start - 1, state
        assert state['flash'] and f'history user line {10 + state["index"]}' in state['flashText'], state
        print('2. prev click centers and flashes the previous user message: PASS')

        alt_arrow(browser, 'ArrowUp')
        time.sleep(0.9)
        state = snap(browser)
        assert state['index'] == start - 2, state
        print('3. Alt+ArrowUp jumps while the composer is focused: PASS')

        browser.ev("""(() => {
            const c = document.getElementById('conversation');
            c.scrollTop = 0;
            c.dispatchEvent(new Event('scroll'));
        })()""")
        assert wait_user_count(browser, 40), 'older turns never loaded'
        time.sleep(1.2)
        browser.ev("""(() => {
            const c = document.getElementById('conversation');
            c.scrollTop = 0;
            c.dispatchEvent(new Event('scroll'));
        })()""")
        time.sleep(0.5)
        state = snap(browser)
        assert state['count'] == 40 and state['index'] == 0, state
        assert state['prev'] and state['prevDisabled'], state
        assert state['prevRect'] == prevRect and state['nextRect'] == nextRect, state
        alt_arrow(browser, 'ArrowDown')
        time.sleep(0.9)
        state = snap(browser)
        assert state['index'] == 1, state
        print('4. oldest boundary: prev disabled in place after full pagination, Alt+ArrowDown steps down: PASS')

        browser.ev("""(() => {
            const c = document.getElementById('conversation');
            c.scrollTop = c.scrollHeight;
            c.dispatchEvent(new Event('scroll'));
        })()""")
        time.sleep(1.0)
        last = None
        for _ in range(10):
            state = snap(browser)
            if state['index'] == state['count'] - 1:
                last = state
                break
            alt_arrow(browser, 'ArrowDown')
            time.sleep(0.8)
        assert last, snap(browser)
        assert last['next'] and last['nextDisabled'], last
        assert last['prevRect'] == prevRect and last['nextRect'] == nextRect, last
        print('5. newest boundary: repeated jumps reach the last user message, next disabled in place: PASS')

        browser.new_thread()
        time.sleep(0.5)
        browser.send_msg('single user message')
        assert wait_user_count(browser, 1), 'sent message did not render'
        time.sleep(1.0)
        state = snap(browser)
        assert state['count'] == 1 and not state['group'], state
        print('6. a single user message keeps the group hidden: PASS')

        # Leave the mock clean: a leaked running turn changes which thread the
        # next scenario opens and breaks its scroll-restore assertions.
        browser.wait_running()
        browser.ev("document.getElementById('interrupt').click()")
        time.sleep(0.5)
        browser.ev("document.getElementById('interrupt').click()")
        browser.wait_stopped()
        print('7. turn interrupted so no running thread leaks to later scenarios: PASS')

        print('ALL PASS')
        return 0
    finally:
        browser.close()


if __name__ == '__main__':
    sys.exit(main())
