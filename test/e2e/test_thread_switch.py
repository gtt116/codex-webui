#!/usr/bin/env python3
"""Thread switching: instant drawer close/header, cache-backed reopen, stable reconcile."""

import os
import sys
import time

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from lib import Browser


def item_titles(browser):
    return browser.ev("""(() => [...document.querySelectorAll('#thread-list button.thread-item strong')]
        .map((n) => n.textContent))()""")


def topbar(browser):
    return browser.ev("document.getElementById('thread-title').textContent")


def conversation_ready(browser):
    return browser.ev("document.getElementById('conversation').children.length > 0")


def main():
    browser = Browser()
    try:
        browser.login()
        browser.open_main()
        titles = item_titles(browser)
        assert len(titles) >= 3, f'need threads to switch between, got {len(titles)}'
        first, second = titles[0], titles[1]
        print(f'0. {len(titles)} threads available: PASS')

        # 1) first open (uncached): drawer closes and the header switches
        #    immediately, before the thread payload arrives.
        browser.click('#open-sidebar')
        time.sleep(0.2)
        assert browser.ev("document.getElementById('sidebar').classList.contains('open')")
        browser.ev(f"""(() => {{
            const items = [...document.querySelectorAll('#thread-list button.thread-item')];
            items[0].click();
        }})()""")
        time.sleep(0.1)
        assert not browser.ev("document.getElementById('sidebar').classList.contains('open')"), 'drawer stayed open'
        assert topbar(browser) == first, (topbar(browser), first)
        deadline = time.time() + 5
        while time.time() < deadline and not conversation_ready(browser):
            time.sleep(0.1)
        assert conversation_ready(browser), 'first open never rendered'
        print('1. first open: drawer closed + header switched within 100ms: PASS')

        # 2) switch to a second thread (uncached)
        browser.ev("""(() => {
            const items = [...document.querySelectorAll('#thread-list button.thread-item')];
            items[1].click();
        })()""")
        deadline = time.time() + 5
        while time.time() < deadline and topbar(browser) != second:
            time.sleep(0.05)
        assert topbar(browser) == second
        print('2. second thread opened: PASS')

        # 3) reopen the first thread: cache hit renders synchronously —
        #    title AND conversation content within 100ms, no 1s fetch stall.
        t0 = time.time()
        browser.ev("""(() => {
            const items = [...document.querySelectorAll('#thread-list button.thread-item')];
            items[0].click();
        })()""")
        time.sleep(0.1)
        elapsed = (time.time() - t0) * 1000
        assert topbar(browser) == first, topbar(browser)
        assert conversation_ready(browser), 'cache hit did not render content'
        assert browser.ev("document.querySelectorAll('#thread-list button.thread-item.active').length") == 1
        print(f'3. reopen first thread (cache hit): rendered in {elapsed:.0f}ms: PASS')

        # 4) background reconcile settles without disturbing the view
        time.sleep(1.5)
        assert topbar(browser) == first
        assert conversation_ready(browser)
        print('4. background reconcile stable: PASS')
        print('ALL PASS')
        return 0
    finally:
        browser.close()


if __name__ == '__main__':
    sys.exit(main())
