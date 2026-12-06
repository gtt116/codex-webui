#!/usr/bin/env python3
"""Threads open with the latest turn page and load older turns on scroll."""

import json
import os
import sys
import time

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from lib import Browser


def snapshot(browser):
    return json.loads(browser.ev("""JSON.stringify((() => {
        const c = document.getElementById('conversation');
        const msgs = [...c.querySelectorAll('.message')];
        return {
            count: msgs.length,
            first: msgs[0] ? msgs[0].textContent.trim() : null,
            last: msgs[msgs.length - 1] ? msgs[msgs.length - 1].textContent.trim() : null,
            top: Math.round(c.scrollTop),
            max: Math.round(c.scrollHeight - c.clientHeight),
        };
    })())"""))


def wait_messages(browser, count, timeout=10):
    deadline = time.time() + timeout
    while time.time() < deadline:
        if browser.ev("document.querySelectorAll('#conversation .message').length") >= count:
            return True
        time.sleep(0.15)
    return False


def main():
    browser = Browser(width=1200, height=900)
    try:
        browser.login()
        browser.open_main()
        browser.ev("""(() => {
            const rows = [...document.querySelectorAll('#thread-list .thread-item')];
            (rows.find((row) => !row.querySelector('.thread-activity')) || rows[0]).click();
        })()""")
        assert wait_messages(browser, 1), 'thread did not render'
        initial = snapshot(browser)
        # 40 history turns: the first page carries the newest 30 (60 messages).
        assert initial['count'] == 60, initial
        assert 'history user line 10' in (initial['first'] or ''), initial
        assert 'reply 39' in (initial['last'] or ''), initial
        print('1. initial open renders the latest 30 turns only: PASS')

        browser.ev("""(() => {
            const c = document.getElementById('conversation');
            c.scrollTop = 0;
            c.dispatchEvent(new Event('scroll'));
        })()""")
        assert wait_messages(browser, 80), 'older turns never loaded'
        time.sleep(0.5)
        after = snapshot(browser)
        assert after['count'] == 80, after
        assert 'history user line 0' in (after['first'] or ''), after
        assert after['top'] > 500, after
        print(f"2. scrolling to the top pages in the remaining 10 turns (top={after['top']}): PASS")

        browser.ev("""(() => {
            const c = document.getElementById('conversation');
            c.scrollTop = 0;
            c.dispatchEvent(new Event('scroll'));
        })()""")
        time.sleep(1.0)
        final = snapshot(browser)
        assert final['count'] == 80, final
        print('3. no cursor left -> no extra request or duplicate rows: PASS')
        print('ALL PASS')
        return 0
    finally:
        browser.close()


if __name__ == '__main__':
    sys.exit(main())
