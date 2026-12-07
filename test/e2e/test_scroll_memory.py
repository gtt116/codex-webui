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

        # iOS PWA repro: the composer stays focused with the typing pin armed,
        # then visualViewport resize/scroll fire while the thread settles.
        # Those events must not yank the restored position to the bottom.
        deep = first['max'] - 200
        browser.ev("document.getElementById('conversation').scrollTop = %d" % deep)
        browser.ev("document.getElementById('conversation').dispatchEvent(new Event('scroll'))")
        time.sleep(0.5)
        browser.ev("document.querySelector('#thread-list .thread-item[data-thread-id=\"%s\"]').click()" % other)
        wait_thread(browser, other)
        time.sleep(1.2)
        browser.ev("""(() => {
            const c = document.getElementById('conversation');
            c.scrollTop = c.scrollHeight;
            c.dispatchEvent(new Event('scroll'));
            // Headless pages are not document-focused, so .focus() never
            // fires the event; dispatch it to arm the typing pin like iOS.
            document.activeElement?.blur?.();
            document.getElementById('message').focus();
            document.getElementById('message').dispatchEvent(new Event('focus'));
        })()""")
        time.sleep(0.4)
        browser.ev("document.querySelector('#thread-list .thread-item[data-thread-id=\"%s\"]').click()" % first['active'])
        for _ in range(2):
            browser.ev("""(() => {
                window.visualViewport?.dispatchEvent(new Event('scroll'));
                window.visualViewport?.dispatchEvent(new Event('resize'));
            })()""")
            time.sleep(0.12)
        # iOS also adjusts scrollTop itself while the keyboard/layout settles;
        # that must be corrected back, not treated as the user taking over.
        browser.ev("""(() => {
            const c = document.getElementById('conversation');
            c.scrollTop = %d - 80;
            c.dispatchEvent(new Event('scroll'));
            window.visualViewport?.dispatchEvent(new Event('resize'));
        })()""" % deep)
        time.sleep(0.5)
        corrected = snap(browser)
        assert abs(corrected['top'] - deep) <= 3, (deep, corrected)
        print(f"2. visualViewport events and browser drift cannot yank the restore ({deep}px kept): PASS")

        # After the settle window the pin must respect the reader: visualViewport
        # events while scrolled up are keyboard noise, not "jump to latest".
        time.sleep(1.0)
        browser.ev("""(() => {
            window.visualViewport?.dispatchEvent(new Event('scroll'));
            window.visualViewport?.dispatchEvent(new Event('resize'));
        })()""")
        time.sleep(0.4)
        kept = snap(browser)
        assert abs(kept['top'] - deep) <= 3, (deep, kept)
        print(f"3. keyboard events after settle leave the reading position alone ({deep}px kept): PASS")

        # A real user touch ends the restore; it must never fight the reader.
        browser.ev("""(() => {
            const c = document.getElementById('conversation');
            c.dispatchEvent(new PointerEvent('pointerdown', {bubbles: true}));
            c.scrollTop = %d - 120;
            c.dispatchEvent(new Event('scroll'));
        })()""" % deep)
        time.sleep(0.4)
        taken = snap(browser)
        assert abs(taken['top'] - (deep - 120)) <= 3, (deep, taken)
        print(f"4. user scroll takes over and stops the restore ({deep - 120}px kept): PASS")

        print('ALL PASS')
        return 0
    finally:
        browser.close()


if __name__ == '__main__':
    sys.exit(main())
