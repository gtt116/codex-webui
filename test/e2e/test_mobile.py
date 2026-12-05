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

        # 0) ordinary visual-viewport scrolling must not reposition the app;
        #    only keyboard/text focus may pin the shell to the visible viewport.
        viewport_pin = browser.ev(r"""(() => {
            document.activeElement?.blur();
            Object.defineProperty(window.visualViewport, 'offsetTop', {
                configurable: true,
                get: () => 123,
            });
            window.visualViewport.dispatchEvent(new Event('scroll'));
            return new Promise((resolve) => requestAnimationFrame(() => resolve({
                unfocused: getComputedStyle(document.documentElement).getPropertyValue('--app-top'),
                shellTop: document.querySelector('.shell').getBoundingClientRect().top,
            })));
        })()""")
        assert viewport_pin['unfocused'] == '0px', viewport_pin
        assert viewport_pin['shellTop'] == 0, viewport_pin

        viewport_pin = browser.ev(r"""(() => {
            const message = document.getElementById('message');
            message.focus();
            message.dispatchEvent(new FocusEvent('focusin', {bubbles: true}));
            window.visualViewport.dispatchEvent(new Event('scroll'));
            return new Promise((resolve) => requestAnimationFrame(() => resolve({
                focused: getComputedStyle(document.documentElement).getPropertyValue('--app-top'),
                shellTop: document.querySelector('.shell').getBoundingClientRect().top,
            })));
        })()""")
        assert viewport_pin['focused'] == '123px', viewport_pin
        assert viewport_pin['shellTop'] == 123, viewport_pin

        viewport_pin = browser.ev(r"""(() => {
            const message = document.getElementById('message');
            message.blur();
            message.dispatchEvent(new FocusEvent('focusout', {bubbles: true}));
            window.visualViewport.dispatchEvent(new Event('scroll'));
            return new Promise((resolve) => requestAnimationFrame(() => resolve({
                blurred: getComputedStyle(document.documentElement).getPropertyValue('--app-top'),
                shellTop: document.querySelector('.shell').getBoundingClientRect().top,
            })));
        })()""")
        assert viewport_pin['blurred'] == '0px', viewport_pin
        assert viewport_pin['shellTop'] == 0, viewport_pin
        print('0. visual-viewport scroll only pins during text focus: PASS')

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
