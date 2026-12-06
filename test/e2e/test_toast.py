#!/usr/bin/env python3
"""Error toasts sit bottom-center above the composer and stand out."""

import json
import os
import sys
import time

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from lib import Browser


def main():
    browser = Browser(width=390, height=844)
    try:
        browser.login()
        browser.open_main()
        browser.ev("""(() => {
            const node = document.createElement('div');
            node.className = 'toast error';
            node.textContent = 'Workspace does not exist';
            document.getElementById('toasts').append(node);
            window.__toastError = node;
            const plain = document.createElement('div');
            plain.className = 'toast';
            plain.textContent = 'Preferences saved';
            document.getElementById('toasts').append(plain);
            window.__toastPlain = plain;
        })()""")
        time.sleep(0.4)
        state = json.loads(browser.ev("""JSON.stringify((() => {
            const region = document.getElementById('toasts').getBoundingClientRect();
            const error = window.__toastError.getBoundingClientRect();
            const plain = window.__toastPlain.getBoundingClientRect();
            const composer = document.querySelector('.composer').getBoundingClientRect();
            const styles = (el) => ({border: getComputedStyle(el).borderLeftColor, bg: getComputedStyle(el).backgroundColor});
            return {
                regionCenter: Math.round(region.x + region.width / 2),
                viewportCenter: Math.round(window.innerWidth / 2),
                errorBottom: Math.round(error.bottom),
                composerTop: Math.round(composer.top),
                error: styles(window.__toastError),
                plain: styles(window.__toastPlain),
                regionTop: Math.round(region.top),
            };
        })())"""))
        assert abs(state['regionCenter'] - state['viewportCenter']) <= 2, state
        assert state['errorBottom'] <= state['composerTop'] - 4, state
        assert state['error']['border'] != state['plain']['border'], state
        assert state['error']['bg'] != state['plain']['bg'], state
        assert state['regionTop'] > 400, state
        print('1. toast region is bottom-center above the composer; errors styled: PASS')

        # The real toast() path clears after 8s for errors.
        browser.ev("window.__toastError.remove(); window.__toastPlain.remove();")
        print('ALL PASS')
        return 0
    finally:
        browser.close()


if __name__ == '__main__':
    sys.exit(main())
