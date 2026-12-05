#!/usr/bin/env python3
"""Fleet chips filter the thread list; need-input tracks the pending approval."""

import os
import sys
import time

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from lib import Browser


def snapshot(browser):
    return browser.ev("""(() => {
        const items = [...document.querySelectorAll('#thread-list button.thread-item')];
        const chips = Object.fromEntries(['working', 'needs', 'idle'].map((k) => {
            const el = document.getElementById('fleet-' + k);
            return [k, {text: el.textContent, pressed: el.getAttribute('aria-pressed'), tag: el.tagName}];
        }));
        const empty = document.querySelector('#thread-list p.thread-item');
        return {count: items.length,
                metas: items.map((i) => i.querySelector(':scope > span').textContent.split(' · ')[0]),
                chips, empty: empty ? empty.textContent : null};
    })()""")


def main():
    browser = Browser()
    try:
        # restrictive prefs must exist before the main page loads (loadPrefs caches)
        browser.login(prefs={'permissionMode': 'restrictive'})
        browser.open_main()
        base = snapshot(browser)
        assert base['count'] > 10, base
        assert (base['chips']['working']['tag'] == 'BUTTON'
                and base['chips']['needs']['tag'] == 'BUTTON'
                and base['chips']['idle']['tag'] == 'SPAN'), base
        print(f"0. loaded {base['count']} threads; working/needs buttons, idle span: PASS")

        browser.click('#fleet-working')
        time.sleep(0.3)
        st = snapshot(browser)
        working = int(st['chips']['working']['text'].split()[0])
        assert st['chips']['working']['pressed'] == 'true', st
        assert st['count'] == working and all(m == 'working' for m in st['metas']), (st, working)
        print(f"1. working filter -> {st['count']}/{working} items, all 'working': PASS")

        browser.ev("document.getElementById('session-search').value = 'zzz-no-match-xyz'")
        browser.ev("document.getElementById('session-search').dispatchEvent(new Event('input', {bubbles: true}))")
        time.sleep(0.3)
        st = snapshot(browser)
        assert st['count'] == 0 and st['empty'] == 'No matching threads', st
        browser.ev("document.getElementById('session-search').value = ''")
        browser.ev("document.getElementById('session-search').dispatchEvent(new Event('input', {bubbles: true}))")
        print('2. working filter + search miss -> "No matching threads": PASS')

        browser.click('#fleet-working')
        time.sleep(0.3)
        st = snapshot(browser)
        assert st['chips']['working']['pressed'] == 'false' and st['count'] == base['count'], st
        print(f"3. toggle off -> full list restored ({st['count']}): PASS")

        browser.click('#fleet-needs')
        time.sleep(0.3)
        st = snapshot(browser)
        assert st['chips']['needs']['pressed'] == 'true' and st['count'] == 0, st
        assert st['empty'] == 'No matching threads', st
        browser.click('#fleet-needs')
        print('4. needs filter with nothing pending -> empty + message: PASS')

        browser.new_thread()
        browser.send_msg('Create a file named e2e-filter.txt in the current directory containing the text hello.')
        start = time.time()
        while time.time() - start < 60:
            if not browser.ev("document.getElementById('approval-drawer').classList.contains('hidden')"):
                break
            time.sleep(0.5)
        assert not browser.ev("document.getElementById('approval-drawer').classList.contains('hidden')"), 'approval never arrived'
        browser.click('#fleet-needs')
        time.sleep(0.5)
        st = snapshot(browser)
        assert st['chips']['needs']['pressed'] == 'true' and st['count'] == 1, st
        print(f"5. real approval -> needs filter shows exactly 1 thread: PASS")

        browser.click('.approval-actions [data-decision="decline"]')
        start = time.time()
        while time.time() - start < 10:
            if browser.ev("document.getElementById('approval-drawer').classList.contains('hidden')"):
                break
            time.sleep(0.25)
        time.sleep(0.8)
        st = snapshot(browser)
        assert browser.ev("document.getElementById('approval-drawer').classList.contains('hidden')"), 'drawer still open'
        assert st['chips']['needs']['pressed'] == 'false' and st['count'] > 10, st
        print(f"6. deny -> drawer closed, needs filter auto-cleared ({st['count']} threads): PASS")
        print('ALL PASS')
        return 0
    finally:
        browser.close()


if __name__ == '__main__':
    sys.exit(main())
