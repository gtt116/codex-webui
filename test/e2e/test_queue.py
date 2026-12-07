#!/usr/bin/env python3
"""Server-side message queue: renders Codex's queue, cancels items, queues
silently while a turn runs, and steers into the running turn. Queue endpoints
are fetch-mocked; no real messages are sent."""

import json
import os
import sys
import time

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from lib import Browser

MOCK = r"""(() => {
  window.__queueMock = {
    calls: [],
    items: [{id: 'e2e-queued-1', input: [{type: 'text', text: 'queued from another device'}], clientUserMessageId: 'e2e'}],
  };
  const realFetch = window.fetch.bind(window);
  const reply = (body, status = 200) => new Response(JSON.stringify(body), {status, headers: {'Content-Type': 'application/json'}});
  window.fetch = async (url, opts) => {
    const u = String(url);
    const method = (opts && opts.method) || 'GET';
    if (u.match(/\/api\/threads\/[^/]+\/queue\/[^/]+\/steer$/) && method === 'POST') {
      const id = decodeURIComponent(u.split('/').at(-2));
      const body = JSON.parse(opts.body || '{}');
      window.__queueMock.items = window.__queueMock.items.filter((item) => item.id !== id);
      window.__queueMock.calls.push({method, url: u, body});
      return reply({steered: true});
    }
    if (u.match(/\/api\/threads\/[^/]+\/queue\/[^/]+$/) && method === 'DELETE') {
      const id = decodeURIComponent(u.split('/').pop());
      window.__queueMock.items = window.__queueMock.items.filter((item) => item.id !== id);
      window.__queueMock.calls.push({method, url: u});
      return reply({deleted: true});
    }
    if (u.match(/\/api\/threads\/[^/]+\/queue$/) && method === 'GET') {
      window.__queueMock.calls.push({method, url: u});
      return reply({data: window.__queueMock.items, nextCursor: null});
    }
    if (u.match(/\/api\/threads\/[^/]+\/queue$/) && method === 'POST') {
      const body = JSON.parse(opts.body || '{}');
      const item = {id: 'e2e-queued-' + (window.__queueMock.calls.length + 100), input: [{type: 'text', text: body.text || ''}], clientUserMessageId: 'e2e'};
      window.__queueMock.items.push(item);
      window.__queueMock.calls.push({method, url: u, body});
      return reply({queuedSubmission: item}, 201);
    }
    if (u.match(/\/api\/threads\/[^/]+\/messages$/) && method === 'POST') {
      window.__queueMock.calls.push({method, url: u, body: JSON.parse(opts.body || '{}')});
      return reply({turn: {id: 'never-used'}}, 202); // fail-safe: never send a real message
    }
    return realFetch(url, opts);
  };
  return true;
})()"""


def calls(browser, method, suffix):
    return [c for c in browser.ev('window.__queueMock.calls')
            if c['method'] == method and c['url'].endswith(suffix)]


def wait_hidden(browser, timeout=3):
    deadline = time.time() + timeout
    while time.time() < deadline:
        if browser.ev("document.getElementById('message-queue').classList.contains('hidden')"):
            return True
        time.sleep(0.1)
    return False


def main():
    browser = Browser()
    try:
        browser.login()
        browser.open_main()
        browser.ev(MOCK)

        # 1) the Codex queue renders for the opened thread; steer is idle-only
        browser.click('#open-sidebar')
        time.sleep(0.25)
        browser.ev("""(() => {
            // an idle row: steer must be hidden until a turn runs
            const items = [...document.querySelectorAll('#thread-list button.thread-item')];
            (items.find((n) => !n.querySelector('.thread-activity')) || items[1]).click();
        })()""")
        deadline = time.time() + 8
        while time.time() < deadline and browser.ev("document.getElementById('conversation').children.length") == 0:
            time.sleep(0.1)
        deadline = time.time() + 3
        while time.time() < deadline and browser.ev("document.getElementById('message-queue').classList.contains('hidden')"):
            time.sleep(0.1)
        assert not browser.ev("document.getElementById('message-queue').classList.contains('hidden')"), 'server queue did not render'
        label = browser.ev("document.querySelector('#message-queue .queued-message span')?.textContent")
        assert label == 'queued from another device', label
        assert not browser.ev("!!document.querySelector('#message-queue .queued-steer:not([hidden])')"), 'steer offered while idle'
        print('1. Codex queue renders; steer hidden while idle: PASS')

        # 2) the remove button deletes server-side
        browser.ev("document.querySelector('#message-queue .queued-remove')?.click()")
        assert wait_hidden(browser), 'queue row not removed'
        assert calls(browser, 'DELETE', '/queue/e2e-queued-1'), 'no DELETE to the queue API'
        print('2. remove button calls thread/queue/delete: PASS')

        # 3) submit-while-running queues silently (needs one active thread)
        activity = browser.ev("""(async () => {
            const r = await fetch('/api/activity');
            return (await r.json()).activeThreads || [];
        })()""")
        active_id = next((a['threadId'] for a in activity if a.get('threadId')), None)
        if not active_id:
            print('3. submit-while-running + steer: SKIP (no active thread)')
        else:
            browser.ev(f"""(() => {{
                const row = document.querySelector('#thread-list button.thread-item[data-thread-id="{active_id}"]');
                if (row) row.click();
            }})()""")
            deadline = time.time() + 6
            while time.time() < deadline and not browser.running():
                time.sleep(0.2)
            assert browser.running(), 'active thread did not set running state'
            browser.ev("""(() => {
                const msg = document.getElementById('message');
                msg.value = 'please queue this';
                msg.dispatchEvent(new Event('input', {bubbles: true}));
                document.getElementById('composer-form').requestSubmit();
            })()""")
            deadline = time.time() + 3
            while time.time() < deadline and browser.ev("document.getElementById('message-queue').classList.contains('hidden')"):
                time.sleep(0.1)
            assert browser.ev("document.getElementById('queue-choice')") is None, 'queue choice modal still exists'
            posts = calls(browser, 'POST', '/queue')
            assert posts, 'no POST to the queue API'
            assert posts[0]['body'].get('text') == 'please queue this', posts[0]['body']
            assert browser.ev("document.getElementById('message').value") == '', 'composer not cleared'
            label = browser.ev("document.querySelector('#message-queue .queued-message span')?.textContent")
            assert label == 'please queue this', label
            assert browser.ev("!!document.querySelector('#message-queue .queued-steer:not([hidden])')"), 'steer button missing while running'
            print('3. submit-while-running queues silently, steer offered: PASS')

            # 3a) queueing consumes the draft; a thread round-trip must not restore it
            other = browser.ev(f"""(() => {{
                const rows = [...document.querySelectorAll('#thread-list button.thread-item')];
                return rows.find((row) => row.dataset.threadId !== {json.dumps(active_id)})?.dataset.threadId || null;
            }})()""")
            if other:
                browser.ev(f"""(() => {{
                    document.querySelector('#thread-list button.thread-item[data-thread-id="{other}"]').click();
                }})()""")
                time.sleep(1)
                browser.ev(f"""(() => {{
                    document.querySelector('#thread-list button.thread-item[data-thread-id="{active_id}"]').click();
                }})()""")
                deadline = time.time() + 4
                while time.time() < deadline and browser.ev("document.getElementById('message').value") != '':
                    time.sleep(0.1)
                assert browser.ev("document.getElementById('message').value") == '', 'queued draft returned to the composer'
                assert browser.ev("document.querySelector('#message-queue .queued-message span')?.textContent") == 'please queue this', 'queue row vanished'
                print('3a. queued message survives a thread round-trip without restoring the draft: PASS')

            # 3b) steer the queued message into the running turn
            browser.ev("document.querySelector('#message-queue .queued-steer')?.click()")
            assert wait_hidden(browser), 'steer did not remove the row'
            steers = calls(browser, 'POST', '/steer')
            assert steers, 'no POST to the steer API'
            assert steers[0]['body'].get('turnId'), steers[0]
            shown = """(() => [...document.querySelectorAll('#conversation .message.user')]
                .some((m) => m.textContent.includes('please queue this')))()"""
            deadline = time.time() + 3
            while time.time() < deadline and not browser.ev(shown):
                time.sleep(0.1)
            assert browser.ev(shown), 'steered message missing from the conversation'
            print('3b. steer removes the row, calls turn/steer, and shows the message: PASS')

        # 4) no real message was ever sent
        sends = [c for c in browser.ev('window.__queueMock.calls') if c['method'] == 'POST' and c['url'].endswith('/messages')]
        assert not sends, f'real message endpoint was called: {sends}'
        print('4. no real message sent: PASS')
        print('ALL PASS')
        return 0
    finally:
        browser.close()


if __name__ == '__main__':
    sys.exit(main())
