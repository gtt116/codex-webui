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
        assert browser.ev("getComputedStyle(document.getElementById('open-sidebar')).display") != 'none'
        print('viewport width:', browser.ev('window.innerWidth'), '| mobile layout: OK')

        def open_state():
            return browser.ev("document.getElementById('sidebar').classList.contains('open')")

        browser.click('#open-sidebar')
        assert open_state() is True
        print('1. tap hamburger -> sidebar open: PASS')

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
