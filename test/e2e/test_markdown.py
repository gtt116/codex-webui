#!/usr/bin/env python3
"""Markdown rendering: GFM tables (alignment, inline markdown, escaped pipes).
The thread list and payload are fetch-mocked; no real thread is touched."""

import os
import sys
import time

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from lib import Browser

MARKDOWN = """Intro paragraph before the Mermaid diagram.

```mermaid
flowchart TD
    Start --> Mermaid
    Mermaid --> Rendered
```

Then a table.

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

        deadline = time.time() + 10
        while time.time() < deadline and not browser.ev("!!document.querySelector('.md-mermaid > svg')"):
            time.sleep(0.1)
        diagram = browser.ev(r"""(() => {
            const wrap = document.querySelector('.md-mermaid');
            const svg = wrap?.querySelector('svg');
            if (!svg) return null;
            const style = svg.querySelector('style');
            return {
                role: svg.getAttribute('aria-roledescription'),
                nodes: svg.querySelectorAll('.node').length,
                styleRules: style?.sheet?.cssRules?.length || 0,
                inlineMaxWidth: svg.style.maxWidth,
                scripts: svg.querySelectorAll('script').length,
                eventAttributes: [...svg.querySelectorAll('*')].some((node) => [...node.attributes].some((attr) => attr.name.toLowerCase().startsWith('on'))),
                unsafeLinks: [...svg.querySelectorAll('*')].some((node) => ['javascript:', 'javascript'].includes(String(node.getAttribute('href') || node.getAttribute('xlink:href') || '').trim().toLowerCase())),
                failed: Boolean(wrap.querySelector('.md-mermaid-error, .md-code-block')),
            };
        })()""")
        assert diagram, 'Mermaid diagram did not render'
        assert diagram['role'] == 'flowchart-v2', diagram
        assert diagram['nodes'] >= 2, diagram
        assert diagram['styleRules'] > 0, diagram
        assert diagram['inlineMaxWidth'], diagram
        assert not diagram['scripts'], diagram
        assert not diagram['eventAttributes'], diagram
        assert not diagram['unsafeLinks'], diagram
        assert not diagram['failed'], diagram
        print('2. Mermaid fenced code renders as a styled, sanitized SVG: PASS')

        inline = browser.ev(r"""(() => {
            const svg = document.querySelector('.md-mermaid > svg');
            const box = svg.getBoundingClientRect();
            return { id: svg.id, width: box.width, modalHidden: document.getElementById('mermaid-modal').classList.contains('hidden') };
        })()""")
        assert inline['modalHidden'], inline
        browser.ev("document.querySelector('.md-mermaid').click()")
        deadline = time.time() + 3
        while time.time() < deadline and browser.ev("document.getElementById('mermaid-modal').classList.contains('hidden')"):
            time.sleep(0.1)
        enlarged = browser.ev(r"""(() => {
            const modal = document.getElementById('mermaid-modal');
            const svg = document.querySelector('#mermaid-viewer > svg');
            const box = svg.getBoundingClientRect();
            const style = svg.querySelector('style');
            return {
                hidden: modal.classList.contains('hidden'),
                id: svg.id,
                width: box.width,
                styleUsesCloneId: Boolean(style && style.textContent.includes(`#${svg.id}`)),
                viewerChildren: document.getElementById('mermaid-viewer').children.length,
            };
        })()""")
        assert not enlarged['hidden'], enlarged
        assert enlarged['id'] != inline['id'], enlarged
        assert enlarged['width'] > inline['width'], {inline: inline, enlarged: enlarged}
        assert enlarged['styleUsesCloneId'], enlarged
        assert enlarged['viewerChildren'] == 1, enlarged
        zoom = browser.ev(r"""(() => ({
            width: document.querySelector('#mermaid-viewer > svg').getBoundingClientRect().width,
            level: document.getElementById('mermaid-zoom-level').textContent,
        }))()""")
        browser.ev("document.getElementById('mermaid-zoom-in').click()")
        zoomed_in = browser.ev(r"""(() => ({
            width: document.querySelector('#mermaid-viewer > svg').getBoundingClientRect().width,
            level: document.getElementById('mermaid-zoom-level').textContent,
        }))()""")
        assert zoomed_in['width'] > zoom['width'], {zoom: zoom, zoomed_in: zoomed_in}
        assert zoomed_in['level'] == '115%', zoomed_in
        browser.ev("document.getElementById('mermaid-zoom-out').click()")
        zoomed_out = browser.ev(r"""(() => ({
            width: document.querySelector('#mermaid-viewer > svg').getBoundingClientRect().width,
            level: document.getElementById('mermaid-zoom-level').textContent,
        }))()""")
        assert zoomed_out['width'] < zoomed_in['width'], {zoomed_in: zoomed_in, zoomed_out: zoomed_out}
        assert zoomed_out['level'] == '100%', zoomed_out

        browser.ev(r"""(() => {
            const viewer = document.getElementById('mermaid-viewer');
            const box = viewer.getBoundingClientRect();
            const event = new WheelEvent('wheel', {
                deltaY: -100,
                clientX: box.x + box.width / 2,
                clientY: box.y + box.height / 2,
                bubbles: true,
                cancelable: true,
            });
            viewer.dispatchEvent(event);
        })()""")
        wheeled = browser.ev(r"""(() => ({
            width: document.querySelector('#mermaid-viewer > svg').getBoundingClientRect().width,
            level: document.getElementById('mermaid-zoom-level').textContent,
        }))()""")
        assert wheeled['width'] > zoomed_out['width'], {zoomed_out: zoomed_out, wheeled: wheeled}
        assert wheeled['level'] == '110%', wheeled

        browser.ev(r"""(() => {
            const viewer = document.getElementById('mermaid-viewer');
            const options = {bubbles: true, cancelable: true, pointerType: 'touch'};
            viewer.dispatchEvent(new PointerEvent('pointerdown', {...options, pointerId: 11, clientX: 100, clientY: 300, isPrimary: true}));
            viewer.dispatchEvent(new PointerEvent('pointerdown', {...options, pointerId: 12, clientX: 180, clientY: 300, isPrimary: false}));
            viewer.dispatchEvent(new PointerEvent('pointermove', {...options, pointerId: 12, clientX: 280, clientY: 300}));
            viewer.dispatchEvent(new PointerEvent('pointerup', {...options, pointerId: 11}));
            viewer.dispatchEvent(new PointerEvent('pointerup', {...options, pointerId: 12}));
        })()""")
        pinched = browser.ev(r"""(() => ({
            width: document.querySelector('#mermaid-viewer > svg').getBoundingClientRect().width,
            level: document.getElementById('mermaid-zoom-level').textContent,
            dragging: document.getElementById('mermaid-viewer').classList.contains('dragging'),
        }))()""")
        assert pinched['level'] != '110%', pinched
        assert pinched['width'] > wheeled['width'], {wheeled: wheeled, pinched: pinched}
        assert not pinched['dragging'], pinched

        browser.ev("document.getElementById('mermaid-zoom-reset').click()")
        reset = browser.ev(r"""(() => ({
            width: document.querySelector('#mermaid-viewer > svg').getBoundingClientRect().width,
            level: document.getElementById('mermaid-zoom-level').textContent,
        }))()""")
        assert reset['level'] == '100%', reset
        assert abs(reset['width'] - zoom['width']) < 1, {zoom: zoom, reset: reset}

        browser.ev("document.dispatchEvent(new KeyboardEvent('keydown', {key: '+'}))")
        keyboard_zoom = browser.ev(r"""(() => ({
            width: document.querySelector('#mermaid-viewer > svg').getBoundingClientRect().width,
            level: document.getElementById('mermaid-zoom-level').textContent,
        }))()""")
        assert keyboard_zoom['level'] == '115%', keyboard_zoom
        assert keyboard_zoom['width'] > reset['width'], {reset: reset, keyboard_zoom: keyboard_zoom}
        browser.ev("document.dispatchEvent(new KeyboardEvent('keydown', {key: '0'}))")
        assert browser.ev("document.getElementById('mermaid-zoom-level').textContent") == '100%'

        browser.ev("document.dispatchEvent(new KeyboardEvent('keydown', {key: 'Escape'}))")
        deadline = time.time() + 3
        while time.time() < deadline and not browser.ev("document.getElementById('mermaid-modal').classList.contains('hidden')"):
            time.sleep(0.1)
        closed = browser.ev(r"""(() => ({
            hidden: document.getElementById('mermaid-modal').classList.contains('hidden'),
            viewerChildren: document.getElementById('mermaid-viewer').children.length,
        }))()""")
        assert closed['hidden'], closed
        assert closed['viewerChildren'] == 0, closed
        print('3. Mermaid diagram zooms with buttons, wheel, pinch, and keyboard, then closes: PASS')
        print('ALL PASS')
        return 0
    finally:
        browser.close()


if __name__ == '__main__':
    sys.exit(main())
