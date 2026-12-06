#!/usr/bin/env python3
"""A stalled thread read clears the loading state instead of hanging."""

import os
import sys
import time

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from lib import Browser


def main():
    browser = Browser(width=1200, height=900)
    try:
        browser.login()
        browser.open_main()
        browser.ev("""(() => {
            const row = document.querySelector('#thread-list .thread-item[data-thread-id="mock-timeout"]');
            row.click();
        })()""")
        assert not browser.ev("document.getElementById('thread-loading').classList.contains('hidden')"), 'loading pill missing'

        started = time.time()
        deadline = started + 3
        toast = ''
        while time.time() < deadline:
            toast = browser.ev("""(() => [...document.querySelectorAll('#toasts .toast.error')]
                .map((node) => node.textContent).join('\\n'))()""")
            if toast and browser.ev("document.getElementById('thread-loading').classList.contains('hidden')"):
                break
            time.sleep(0.05)
        elapsed = time.time() - started
        assert 'timed out' in toast, toast
        assert browser.ev("document.getElementById('thread-loading').classList.contains('hidden')"), 'loading pill stayed visible'
        assert elapsed < 1, elapsed
        assert browser.ev("document.querySelectorAll('#conversation .message').length") == 0
        print(f'1. stalled thread/read clears loading in {elapsed:.2f}s with an error toast: PASS')
        print('ALL PASS')
        return 0
    finally:
        browser.close()


if __name__ == '__main__':
    sys.exit(main())
