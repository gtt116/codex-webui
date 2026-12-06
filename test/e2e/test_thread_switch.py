#!/usr/bin/env python3
"""Thread switching: instant drawer close/header, cache-backed reopen, stable reconcile."""

import os
import sys
import time

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from lib import Browser


def item_titles(browser):
    return browser.ev("""(() => [...document.querySelectorAll('#thread-list button.thread-item strong')]
        .map((n) => n.textContent))()""")


def topbar(browser):
    return browser.ev("document.getElementById('thread-title').textContent")


def conversation_ready(browser):
    return browser.ev("document.getElementById('conversation').children.length > 0")


def wait_at_bottom(browser, timeout=2.5):
    """Images settle after the first scroll; poll while the app re-anchors."""
    deadline = time.time() + timeout
    while time.time() < deadline:
        if browser.ev("""(() => {
            const c = document.getElementById('conversation');
            return c.scrollHeight - c.scrollTop - c.clientHeight < 50;
        })()"""):
            return True
        time.sleep(0.1)
    return False


def set_scroll_top(browser, top):
    """Wait for the offset to settle; a queued latest-output scroll must not
    overwrite the reading position that the next switch is about to save."""
    browser.ev("document.getElementById('conversation').scrollTop = %d;"
               "document.getElementById('conversation').dispatchEvent(new Event('scroll'));" % top)
    deadline = time.time() + 1
    while time.time() < deadline:
        current = browser.ev("document.getElementById('conversation').scrollTop")
        if abs(current - top) <= 2:
            time.sleep(0.1)
            if abs(browser.ev("document.getElementById('conversation').scrollTop") - top) <= 2:
                return
        time.sleep(0.05)
    current = browser.ev("document.getElementById('conversation').scrollTop")
    raise AssertionError(f'scroll position did not settle at {top}: {current}')


def click_row(browser, idx):
    browser.ev(f'window.__row = {idx}')
    browser.ev("""(() => {
        const items = [...document.querySelectorAll('#thread-list button.thread-item')];
        items[window.__row].click();
    })()""")


def main():
    browser = Browser()
    try:
        browser.login()
        browser.open_main()
        titles = item_titles(browser)
        assert len(titles) >= 3, f'need threads to switch between, got {len(titles)}'
        # The auto-resumed (active) thread is cached wherever it sits in the
        # list; idle rows are guaranteed uncached so the loading state shows.
        idle = [i for i, is_idle in enumerate(browser.ev(
            "(() => [...document.querySelectorAll('#thread-list button.thread-item')]"
            ".map((n) => !n.querySelector('.thread-activity')))()")) if is_idle]
        assert len(idle) >= 2, 'need two idle threads'
        first_idx, second_idx = idle[0], idle[1]
        first, second = titles[first_idx], titles[second_idx]
        print(f'0. {len(titles)} threads available: PASS')

        # 1) first open (uncached): drawer closes and the header switches
        #    immediately, before the thread payload arrives; a loading pill
        #    shows and the stale conversation dims while fetching.
        browser.click('#open-sidebar')
        time.sleep(0.2)
        assert browser.ev("document.getElementById('sidebar').classList.contains('open')")
        browser.ev(f'window.__row = {first_idx}')
        browser.ev(r"""(() => {
            // deterministic: delay every thread/read so the loading state is observable
            const realFetch = window.fetch.bind(window);
            window.fetch = (url, opts) => {
                if (String(url).match(/\/api\/threads\/[^/]+$/)) {
                    return new Promise((res) => setTimeout(() => res(realFetch(url, opts)), 700));
                }
                return realFetch(url, opts);
            };
            const items = [...document.querySelectorAll('#thread-list button.thread-item')];
            items[window.__row].click();
        })()""")
        time.sleep(0.1)
        assert not browser.ev("document.getElementById('sidebar').classList.contains('open')"), 'drawer stayed open'
        assert topbar(browser) == first, (topbar(browser), first)
        assert not browser.ev("document.getElementById('thread-loading').classList.contains('hidden')"), 'loading pill missing'
        assert browser.ev("document.getElementById('main-pane').classList.contains('is-loading')"), 'conversation not dimmed'
        position = browser.ev("""(() => {
            const pill = document.getElementById('thread-loading').getBoundingClientRect();
            const pane = document.getElementById('main-pane').getBoundingClientRect();
            return { bottom: pill.bottom, paneMid: pane.top + pane.height / 2 };
        })()""")
        assert position['bottom'] > position['paneMid'], f'loading pill should sit at the banner slot: {position}'
        deadline = time.time() + 5
        while time.time() < deadline and not conversation_ready(browser):
            time.sleep(0.1)
        assert conversation_ready(browser), 'first open never rendered'
        assert browser.ev("document.getElementById('thread-loading').classList.contains('hidden')"), 'loading pill never cleared'
        assert wait_at_bottom(browser), 'first open did not land at latest output'
        print('1. first open: header instant, loading pill + dim while fetching, then cleared: PASS')

        # 2) switch to a second thread (uncached), while reading this thread's
        #    history upstream (followOutput=false) — the switch must still land
        #    at the latest output instead of inheriting the old scroll offset.
        set_scroll_top(browser, 1000)
        click_row(browser, second_idx)
        deadline = time.time() + 5
        while time.time() < deadline and topbar(browser) != second:
            time.sleep(0.05)
        assert topbar(browser) == second
        deadline = time.time() + 5
        while time.time() < deadline and browser.ev("document.getElementById('thread-loading').classList.contains('hidden')") is False:
            time.sleep(0.05)
        assert wait_at_bottom(browser), 'switched thread did not land at the latest output'
        print('2. second thread opened, lands at latest output: PASS')

        # 2b) same check on the cached reopen path
        set_scroll_top(browser, 1000)

        # 3) reopen the first thread: cache hit renders synchronously —
        #    title AND conversation content within 100ms, no 1s fetch stall.
        t0 = time.time()
        click_row(browser, first_idx)
        time.sleep(0.1)
        elapsed = (time.time() - t0) * 1000
        assert topbar(browser) == first, topbar(browser)
        assert conversation_ready(browser), 'cache hit did not render content'
        assert browser.ev("document.getElementById('thread-loading').classList.contains('hidden')"), 'loading pill shown on cache hit'
        assert not browser.ev("document.getElementById('main-pane').classList.contains('is-loading')"), 'dimmed on cache hit'
        assert browser.ev("document.querySelectorAll('#thread-list button.thread-item.active').length") == 1
        restored = browser.ev("document.getElementById('conversation').scrollTop")
        assert 997 <= restored <= 1003, f'cached reopen lost the reading position: {restored}'
        assert not browser.ev("document.getElementById('jump-latest').classList.contains('hidden')")
        print(f'3. reopen first thread (cache hit): rendered in {elapsed:.0f}ms, restored reading position: PASS')

        # 4) background reconcile settles without disturbing the view
        time.sleep(1.5)
        assert topbar(browser) == first
        assert conversation_ready(browser)
        print('4. background reconcile stable: PASS')

        # 5) a long-title running thread keeps its spinner inside the row
        spinners = browser.ev("""(() => {
            const rows = [];
            for (const item of document.querySelectorAll('#thread-list button.thread-item')) {
                const dot = item.querySelector('.thread-activity');
                if (!dot) continue;
                const ir = item.getBoundingClientRect();
                const dr = dot.getBoundingClientRect();
                const text = item.querySelector('.thread-title-text');
                const tr = text.getBoundingClientRect();
                rows.push({titleLen: text.textContent.length,
                           dotVisible: dr.width > 0 && dr.x >= ir.x && dr.x + dr.width <= ir.x + ir.width,
                           dotLeadsText: dr.x < tr.x,
                           truncated: text.scrollWidth > text.clientWidth});
            }
            return rows;
        })()""")
        assert spinners, 'no running threads found to check'
        assert all(r['dotVisible'] and r['dotLeadsText'] for r in spinners), spinners
        longest = max(r['titleLen'] for r in spinners)
        print(f'5. all {len(spinners)} running spinners visible and leading (longest title {longest} chars, truncated={any(r["truncated"] for r in spinners)}): PASS')

        # 6) avatars removed: message content starts flush and spans full width
        layout = browser.ev("""(() => {
            const conv = document.getElementById('conversation');
            const cr = conv.getBoundingClientRect();
            const cs = getComputedStyle(conv);
            const main = document.querySelector('#conversation .message-main');
            const mr = main ? main.getBoundingClientRect() : null;
            return {avatars: document.querySelectorAll('#conversation .avatar').length,
                    mainX: mr ? Math.round(mr.x) : null,
                    convX: Math.round(cr.x + parseFloat(cs.paddingLeft)),
                    mainW: mr ? Math.round(mr.width) : null,
                    convW: Math.round(cr.width - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight))};
        })()""")
        assert layout['avatars'] == 0, layout
        assert layout['mainX'] is not None and abs(layout['mainX'] - layout['convX']) <= 1, layout
        assert abs(layout['mainW'] - layout['convW']) <= 2, layout
        print(f"6. no avatars, content flush (x={layout['mainX']}, width={layout['mainW']}): PASS")
        print('ALL PASS')
        return 0
    finally:
        browser.close()


if __name__ == '__main__':
    sys.exit(main())
