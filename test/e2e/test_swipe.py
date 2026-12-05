#!/usr/bin/env python3
"""Left-edge swipe opens the drawer; scrolls, diagonals and taps do not."""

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

        def open_state():
            return browser.ev("document.getElementById('sidebar').classList.contains('open')")

        browser.swipe(10, 400, 200, 400)
        assert open_state() is True
        time.sleep(0.8)
        assert open_state() is True, 'drawer closed by phantom click after swipe'
        print('1. edge swipe (10,400)->(200,400) -> open, stays open: PASS')

        browser.tap(365, 500)
        assert open_state() is False
        print('2. tap outside after swipe-open -> closed: PASS')

        browser.swipe(100, 400, 300, 400)
        assert open_state() is False
        print('3. swipe starting at x=100 (not edge) -> no open: PASS')

        browser.swipe(10, 300, 14, 550)
        assert open_state() is False
        print('4. vertical drag from edge (dy=250) -> no open: PASS')

        browser.swipe(10, 400, 200, 700)
        assert open_state() is False
        print('5. diagonal swipe (dx=190, dy=300) -> no open: PASS')

        browser.swipe(10, 400, 45, 400)
        assert open_state() is False
        print('6. short swipe dx=35 (<48) -> no open: PASS')

        browser.swipe(20, 70, 200, 70)
        assert open_state() is True
        time.sleep(0.8)
        assert open_state() is True, 'hamburger toggle-closed after swipe (click leaked)'
        print('7. swipe starting on hamburger (20,70) -> open, stays open: PASS')

        browser.click('#close-sidebar')
        browser.tap(10, 400)
        assert open_state() is False
        print('8. plain tap at edge -> no open: PASS')

        # x >= 10: Chrome treats a touch beginning at the far-left edge as
        # history-back, which navigates the harness target to about:blank.
        browser.swipe(10, 380, 260, 405)
        assert open_state() is True
        print('9. realistic swipe with drift (dx=250, dy=25) -> open: PASS')
        print('ALL PASS')
        return 0
    finally:
        browser.close()


if __name__ == '__main__':
    sys.exit(main())
