#!/usr/bin/env python3
"""Network changes: SSE drops are detected and the stream reconnects."""

import os
import sys
import time

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from lib import Browser

ONLINE = {
    'offline': False,
    'latency': 0,
    'downloadThroughput': -1,
    'uploadThroughput': -1,
}
OFFLINE = {
    'offline': True,
    'latency': 0,
    'downloadThroughput': 0,
    'uploadThroughput': 0,
}


def label(browser):
    return browser.ev("document.getElementById('connection-label').textContent")


def wait_label(browser, wanted, timeout=25):
    deadline = time.time() + timeout
    while time.time() < deadline:
        if browser.ev("document.getElementById('connection-label').textContent") == wanted:
            return True
        time.sleep(0.25)
    return False


def main():
    browser = Browser(width=1200, height=900)
    try:
        browser.login()
        browser.send('Network.enable', {})
        browser.open_main()
        assert wait_label(browser, 'Codex connected'), label(browser)
        assert browser.ev("document.querySelectorAll('#thread-list .thread-item').length") > 0
        print('1. initial SSE connection is live: PASS')

        browser.send('Network.emulateNetworkConditions', OFFLINE)
        deadline = time.time() + 20
        dropped = False
        while time.time() < deadline:
            if label(browser) != 'Codex connected':
                dropped = True
                break
            time.sleep(0.25)
        assert dropped, 'disconnect was not detected'
        print(f'2. offline detected (label "{label(browser)}"): PASS')

        browser.send('Network.emulateNetworkConditions', ONLINE)
        assert wait_label(browser, 'Codex connected', 30), label(browser)
        assert browser.ev("document.querySelectorAll('#thread-list .thread-item').length") > 0
        print('3. reconnect after network returns: PASS')
        print('ALL PASS')
        return 0
    finally:
        try:
            browser.send('Network.emulateNetworkConditions', ONLINE)
        except Exception:
            pass
        browser.close()


if __name__ == '__main__':
    sys.exit(main())
