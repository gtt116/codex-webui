#!/usr/bin/env python3
"""Markdown rendering: GFM tables (alignment, inline markdown, escaped pipes).
The thread list and payload are fetch-mocked; no real thread is touched."""

import os
import sys
import time

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from lib import Browser

MARKDOWN = """Intro paragraph before the table.

| 方法 | QPS | 延迟 |
| :--- | ---: | :---: |
| **A** | 100 | fast |
| B | 200 | slow |
| C \\| D | 300 | mid |

Trailing paragraph."""

MOCK = r"""(() => {
  window.__mdMock = { calls: [] };
  const realFetch = window.fetch.bind(window);
  const reply = (body, status = 200) => new Response(JSON.stringify(body), {status, headers: {'Content-Type': 'application/json'}});
  const thread = {
    id: 'e2e-md-thread', name: 'markdown table probe', cwd: '/disk1',
    updatedAt: Math.floor(Date.now() / 1000), status: {type: 'idle'},
    turns: [{
      id: 'e2e-md-turn', status: 'completed',
      items: [
        {type: 'userMessage', text: 'show a table'},
        {type: 'agentMessage', text: window.__MD_MARKDOWN__},
      ],
    }],
  };
  window.fetch = async (url, opts) => {
    const u = String(url);
    const method = (opts && opts.method) || 'GET';
    if (u === '/api/threads' && method === 'GET') {
      window.__mdMock.calls.push({method, url: u});
      return reply({data: [{id: thread.id, name: thread.name, cwd: thread.cwd, updatedAt: thread.updatedAt}], nextCursor: null});
    }
    if (u === '/api/threads/e2e-md-thread' && method === 'GET') {
      window.__mdMock.calls.push({method, url: u});
      return reply({thread});
    }
    if (u === '/api/threads/e2e-md-thread/queue' && method === 'GET') {
      return reply({data: [], nextCursor: null});
    }
    if (u === '/api/activity' && method === 'GET') {
      return reply({activeThreads: []});
    }
    return realFetch(url, opts);
  };
  return true;
})()"""


def main():
    browser = Browser()
    try:
        browser.login()
        browser.open_main()
        # The markdown must be installed before the mock reads it.
        browser.ev(f"window.__MD_MARKDOWN__ = {MARKDOWN!r};")
        browser.ev(MOCK)
        browser.ev("document.getElementById('refresh-threads').click()")
        deadline = time.time() + 5
        while time.time() < deadline and not browser.ev("!!document.querySelector('#thread-list button.thread-item[data-thread-id=\"e2e-md-thread\"]')"):
            time.sleep(0.1)
        assert browser.ev("!!document.querySelector('#thread-list button.thread-item[data-thread-id=\"e2e-md-thread\"]')"), 'synthetic thread not listed'
        browser.ev("document.querySelector('#thread-list button.thread-item[data-thread-id=\"e2e-md-thread\"]').click()")
        deadline = time.time() + 5
        while time.time() < deadline and not browser.ev("document.querySelector('.md-table')"):
            time.sleep(0.1)

        table = browser.ev("""(() => {
            const table = document.querySelector('.md-table');
            if (!table) return null;
            const align = (el) => el.style.textAlign;
            return {
                headers: [...table.querySelectorAll('thead th')].map((th) => th.textContent),
                headerAligns: [...table.querySelectorAll('thead th')].map(align),
                rows: [...table.querySelectorAll('tbody tr')].map((tr) => [...tr.children].map((td) => td.textContent)),
                cellAligns: [...table.querySelectorAll('tbody tr')][1] ? [...[...table.querySelectorAll('tbody tr')][1].children].map(align) : [],
                boldInCell: !!table.querySelector('tbody strong'),
                paragraphs: document.querySelectorAll('.message-body p').length,
                rawPipes: [...document.querySelectorAll('.message-body p')].some((p) => p.textContent.includes('|')),
            };
        })()""")
        assert table, 'markdown table did not render'
        assert table['headers'] == ['方法', 'QPS', '延迟'], table['headers']
        assert table['headerAligns'] == ['left', 'right', 'center'], table['headerAligns']
        assert table['rows'] == [['A', '100', 'fast'], ['B', '200', 'slow'], ['C | D', '300', 'mid']], table['rows']
        assert table['boldInCell'], 'inline bold was not rendered inside a cell'
        assert table['paragraphs'] >= 2, 'surrounding paragraphs missing'
        assert not table['rawPipes'], 'table lines leaked into a paragraph'
        print('1. GFM table renders: headers, alignment, inline markdown, escaped pipes: PASS')
        print('ALL PASS')
        return 0
    finally:
        browser.close()


if __name__ == '__main__':
    sys.exit(main())
