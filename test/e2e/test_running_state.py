#!/usr/bin/env python3
"""New Thread must stay idle: an in-flight resync from the auto-resumed thread
cannot flip running back on (which sent submits into the queue path)."""

import os
import sys
import time

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from lib import Browser


def main():
    browser = Browser()
    try:
        browser.login()
        # Let initialize's auto-resume land on the active thread, if any.
        deadline = time.time() + 6
        while time.time() < deadline and not browser.running():
            time.sleep(0.3)
        if not browser.running():
            print('1. running-leak regression: SKIP (no active thread to auto-resume)')
            print('ALL PASS')
            return 0
        title = browser.ev("document.getElementById('thread-title').textContent")
        browser.ev("document.getElementById('new-thread').click()")
        # The stale resync reply used to land here and re-arm running.
        deadline = time.time() + 5
        leaked = False
        while time.time() < deadline:
            if browser.running() or browser.ev("localStorage.getItem('codex-webui-active-thread')"):
                leaked = True
                break
            time.sleep(0.25)
        assert not leaked, 'New Thread state was re-armed: ' + str(browser.ev(
            "(() => ({running: !document.getElementById('interrupt').classList.contains('hidden'),"
            " banner: !document.getElementById('running-banner').classList.contains('hidden'),"
            " tid: localStorage.getItem('codex-webui-active-thread'),"
            " title: document.getElementById('thread-title').textContent,"
            " toast: document.querySelector('.toast:not(.hidden)')?.textContent || null}))()"))
        pill = browser.ev("""(() => ({
            green: document.getElementById('run-status').classList.contains('online'),
            text: document.getElementById('run-status').textContent.trim(),
            pulse: document.querySelector('.workspace').classList.contains('has-activity'),
            pulseColor: getComputedStyle(document.querySelector('.activity-toggle .activity-pulse')).backgroundColor,
        }))()""")
        assert not pill['green'], 'status pill is green while this chat is idle'
        assert 'background' in pill['text'], pill['text']
        assert not pill['pulse'], f'activity pulse still active: {pill["pulseColor"]}'
        print(f'1. New Thread stays idle after leaving "{title}"; pill gray, pulse gray ("{pill["text"]}"): PASS')
        print('ALL PASS')
        return 0
    finally:
        browser.close()


if __name__ == '__main__':
    sys.exit(main())
