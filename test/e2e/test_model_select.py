#!/usr/bin/env python3
"""Composer model picker: options load, selection reaches thread and turn creation."""

import json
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
        deadline = time.time() + 10
        while time.time() < deadline:
            if browser.ev("document.querySelectorAll('#composer-model option').length") >= 3:
                break
            time.sleep(0.2)
        options = browser.ev("""JSON.stringify([...document.querySelectorAll('#composer-model option')].map((o) => o.value))""")
        assert json.loads(options) == ['', 'mock-a', 'mock-b'], options
        assert not browser.ev("document.getElementById('composer-model').classList.contains('hidden')")
        print('1. model options load and render (default + 2 models): PASS')

        browser.ev("""(() => {
            const select = document.getElementById('composer-model');
            select.value = 'mock-b';
            select.dispatchEvent(new Event('change'));
        })()""")
        assert browser.ev("document.getElementById('composer-model').value") == 'mock-b'
        assert browser.ev("JSON.parse(localStorage.getItem('codex-webui-prefs-v1')).model") == 'mock-b'
        print('2. selection persists in prefs: PASS')

        browser.ev("""(() => {
            window.__posts = [];
            const real = window.fetch.bind(window);
            window.fetch = async (url, opts) => {
                const method = (opts && opts.method) || 'GET';
                if (method === 'POST' && (String(url).includes('/api/threads') || String(url).includes('/messages'))) {
                    window.__posts.push({url: String(url), body: JSON.parse(opts.body || '{}')});
                }
                return real(url, opts);
            };
        })()""")
        browser.send_msg('notify-done')
        deadline = time.time() + 15
        while time.time() < deadline:
            if browser.ev("(window.__posts || []).filter((p) => p.url.includes('/messages')).length"):
                break
            time.sleep(0.2)
        creates = [p for p in browser.ev('window.__posts') if p['url'].endswith('/api/threads')]
        sends = [p for p in browser.ev('window.__posts') if p['url'].endswith('/messages')]
        assert creates and creates[0]['body'].get('model') == 'mock-b', creates
        assert sends and sends[0]['body'].get('model') == 'mock-b', sends
        print('3. selected model is sent with thread creation and the message: PASS')
        print('ALL PASS')
        return 0
    finally:
        browser.close()


if __name__ == '__main__':
    sys.exit(main())
