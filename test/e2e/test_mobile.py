#!/usr/bin/env python3
"""Sidebar drawer: hamburger toggle, tap-outside closes, in-drawer taps do not."""

import os
import sys
import time

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from lib import Browser


def main():
    browser = Browser()
    try:
        browser.login()
        browser.open_main()
        # Opening now refreshes the thread board; allow the slower CDP round-trip.
        browser.ws.settimeout(30)
        assert browser.ev("getComputedStyle(document.getElementById('open-sidebar')).display") != 'none'
        assert browser.ev("getComputedStyle(document.querySelector('.composer')).boxShadow") == 'none'
        assert browser.ev("!!document.getElementById('new-thread').closest('.topbar')"), 'new-thread button is not in the chat topbar'
        assert not browser.ev("document.getElementById('new-thread').closest('#sidebar')"), 'new-thread button is still in the sidebar'
        print('viewport width:', browser.ev('window.innerWidth'), '| mobile layout: OK')

        def open_state():
            return browser.ev("document.getElementById('sidebar').classList.contains('open')")

        browser.ev("""(() => {
            window.__sidebarRefresh = [];
            const realFetch = window.fetch.bind(window);
            window.fetch = async (url, opts) => {
                const target = String(url);
                if (target === '/api/threads' || target === '/api/activity') {
                    window.__sidebarRefresh.push(target);
                }
                return realFetch(url, opts);
            };
        })()""")
        browser.click('#open-sidebar')
        assert open_state() is True
        deadline = time.time() + 4
        while time.time() < deadline and browser.ev('window.__sidebarRefresh.length') < 2:
            time.sleep(0.1)
        refreshed = browser.ev('window.__sidebarRefresh')
        assert '/api/threads' in refreshed and '/api/activity' in refreshed, refreshed
        print('1. tap hamburger opens and refreshes threads: PASS')

        browser.click('.workspace .empty-state, .workspace')
        assert open_state() is False
        print('2. click main content -> sidebar closed: PASS')

        browser.click('#open-sidebar')
        browser.click('#session-search')
        assert open_state() is True
        print('3. click inside (search input) -> still open: PASS')

        browser.tap(365, 500)  # real touch outside the 340px drawer
        assert open_state() is False
        print('4. real touch tap outside -> sidebar closed: PASS')

        browser.click('#open-sidebar')
        browser.click('#open-sidebar')
        assert open_state() is False
        print('5. hamburger toggle while open -> closed: PASS')

        width = browser.ev("document.getElementById('sidebar').getBoundingClientRect().width")
        assert width < 365
        print(f'6. sidebar width {width} < tap x 365: PASS')
        print('ALL PASS')
        return 0
    finally:
        browser.close()


if __name__ == '__main__':
    sys.exit(main())
