#!/usr/bin/env python3
"""Each thread restores its reading position across switches, even near the end."""

import json
import os
import sys
import time

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from lib import Browser


def snap(browser):
    return json.loads(browser.ev("""JSON.stringify((() => {
        const c = document.getElementById('conversation');
        return {
            top: Math.round(c.scrollTop),
            max: Math.round(c.scrollHeight - c.clientHeight),
            jump: !document.getElementById('jump-latest').classList.contains('hidden'),
            active: document.querySelector('#thread-list .thread-item.active')?.dataset.threadId || null,
        };
    })())"""))


def wait_thread(browser, thread_id, timeout=10):
    deadline = time.time() + timeout
    while time.time() < deadline:
        if browser.ev("document.querySelector('#thread-list .thread-item.active')?.dataset.threadId") == thread_id:
            return True
        time.sleep(0.1)
    return False


def main():
    browser = Browser(width=390, height=844)
    try:
        browser.login()
        browser.open_main()
        browser.ev("""(() => {
            const rows = [...document.querySelectorAll('#thread-list .thread-item')];
            (rows.find((row) => !row.querySelector('.thread-activity')) || rows[0]).click();
        })()""")
        deadline = time.time() + 10
        while time.time() < deadline and browser.ev("document.getElementById('conversation').children.length") == 0:
            time.sleep(0.1)
        first = snap(browser)
        assert first['max'] > 150, first
        target = first['max'] - 60
        browser.ev("document.getElementById('conversation').scrollTop = %d" % target)
        browser.ev("document.getElementById('conversation').dispatchEvent(new Event('scroll'))")
        time.sleep(0.5)
        before = snap(browser)
        assert abs(before['top'] - target) <= 2, before

        other = browser.ev("(() => { const rows = [...document.querySelectorAll('#thread-list .thread-item')]; return rows.find((row) => row.dataset.threadId !== %s && !row.querySelector('.thread-activity'))?.dataset.threadId || null; })()" % json.dumps(first['active']))
        assert other, 'need a second thread'
        browser.ev("document.querySelector('#thread-list .thread-item[data-thread-id=\"%s\"]').click()" % other)
        wait_thread(browser, other)
        time.sleep(1.2)
        browser.ev("document.querySelector('#thread-list .thread-item[data-thread-id=\"%s\"]').click()" % first['active'])
        wait_thread(browser, first['active'])
        time.sleep(1.2)
        after = snap(browser)
        assert abs(after['top'] - target) <= 3, (target, after)
        print(f"1. near-bottom reading position survives a switch ({target}px restored): PASS")
        print('ALL PASS')
        return 0
    finally:
        browser.close()


if __name__ == '__main__':
    sys.exit(main())
