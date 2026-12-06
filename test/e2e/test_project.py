#!/usr/bin/env python3
"""Projects: cwd/project grouping, create-from-folder, and projectId on new threads.
Project and thread-creation endpoints are fetch-mocked; no real threads are made."""

import json
import os
import sys
import time

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from lib import Browser, WEBUI_URL

WS_ROOT = os.environ.get('E2E_WORKSPACE_ROOT', '/disk1')
WEBUI_PROBE = os.path.join(WS_ROOT, 'webui-probe')

MOCK = r"""(() => {
  window.__projectMock = { calls: [], project: null };
  const realFetch = window.fetch.bind(window);
  const reply = (body, status = 200) => new Response(JSON.stringify(body), {status, headers: {'Content-Type': 'application/json'}});
  window.fetch = async (url, opts) => {
    const u = String(url);
    const method = (opts && opts.method) || 'GET';
    if (u === '/api/projects' && method === 'GET') {
      window.__projectMock.calls.push({method, url: u});
      return reply({data: window.__projectMock.project ? [window.__projectMock.project] : [], nextCursor: null});
    }
    if (u === '/api/projects' && method === 'POST') {
      const body = JSON.parse(opts.body || '{}');
      window.__projectMock.project = {
        id: 'e2e-project-id', name: body.name,
        roots: [{path: body.root}], metadata: {}, createdAt: 0, updatedAt: 0, recencyAt: null,
      };
      window.__projectMock.calls.push({method, url: u, body});
      return reply({project: window.__projectMock.project}, 201);
    }
    if (u === '/api/threads' && method === 'POST') {
      const body = JSON.parse(opts.body || '{}');
      window.__projectMock.calls.push({method, url: u, body});
      return reply({thread: {id: 'e2e-fake-thread', cwd: body.cwd, turns: [], status: {type: 'active'}, projectId: body.projectId}}, 201);
    }
    if (u.match(/\/api\/threads\/[^/]+\/queue$/) && method === 'POST') {
      // fail-safe: a late auto-resume could turn the submit into a queue call
      window.__projectMock.calls.push({method, url: u, body: JSON.parse(opts.body || '{}')});
      return reply({queuedSubmission: {id: 'e2e-fake-queued', input: []}}, 201);
    }
    if (u === '/api/threads/e2e-fake-thread/messages' && method === 'POST') {
      window.__projectMock.calls.push({method, url: u, body: JSON.parse(opts.body || '{}')});
      return reply({turn: {id: 'e2e-fake-turn'}}, 202);
    }
    if (u === '/api/threads/e2e-fake-thread' && method === 'GET') {
      return reply({thread: {id: 'e2e-fake-thread', turns: [], status: {type: 'idle'}, cwd: '/disk1'}});
    }
    return realFetch(url, opts);
  };
  return true;
})()"""


def calls(browser, url, method):
    return [c for c in browser.ev('window.__projectMock.calls') if c['url'] == url and c['method'] == method]


def main():
    browser = Browser()
    try:
        browser.login()
        browser.open_main()

        # 1) real threads group by cwd (projects list is empty on this daemon)
        browser.click('#open-sidebar')
        time.sleep(0.6)
        groups = browser.ev("""(() => ({
            labels: [...document.querySelectorAll('#thread-list .thread-group-label')].map((n) => n.textContent),
            rows: document.querySelectorAll('#thread-list button.thread-item').length,
        }))()""")
        assert groups['rows'] > 10, groups
        assert len(groups['labels']) >= 3, f'expected cwd groups, got {groups["labels"]}'
        assert 'Pinned' in groups['labels'], groups['labels']
        print(f"1. sidebar groups by cwd ({len(groups['labels'])} groups): PASS")

        # 2) the composer is the only workspace picker on a new thread
        assert not browser.ev("!!document.getElementById('workspace-search')"), 'empty-state workspace input still exists'
        assert not browser.ev("!!document.querySelector('.workspace-picker')"), 'empty-state workspace picker still exists'
        browser.ev(MOCK)
        browser.ev("document.getElementById('composer-workspace').click()")
        time.sleep(0.2)
        popover_box = browser.ev(r"""(() => {
            const box = document.getElementById('composer-workspace-popover').getBoundingClientRect();
            return { top: box.top, bottom: box.bottom, left: box.left, right: box.right };
        })()""")
        assert popover_box['top'] >= 0 and popover_box['bottom'] <= 844, popover_box
        assert popover_box['left'] >= 0 and popover_box['right'] <= 390, popover_box
        hit = browser.ev(r"""(() => {
            const box = document.getElementById('composer-workspace-search').getBoundingClientRect();
            const node = document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2);
            return node ? node.id || node.tagName : null;
        })()""")
        assert hit == 'composer-workspace-search', f'popover is covered by {hit}'
        browser.ev("""(() => {
            const input = document.getElementById('composer-workspace-search');
            input.value = 'wbui-prob';
            input.dispatchEvent(new Event('focus'));
            input.dispatchEvent(new Event('input', {bubbles: true}));
        })()""")
        deadline = time.time() + 3
        row = None
        while time.time() < deadline:
            row = browser.ev("document.querySelector('#composer-workspace-results .workspace-result span')?.textContent || null")
            if row: break
            time.sleep(0.1)
        assert row == 'webui-probe', f'fuzzy search should find webui-probe, got {row}'
        browser.ev("""(() => {
            const rows = [...document.querySelectorAll('#composer-workspace-results .workspace-result')];
            rows.find((r) => r.querySelector('span').textContent === 'webui-probe')?.click();
        })()""")
        time.sleep(0.4)
        assert browser.ev("document.querySelector('.composer-workspace-name').textContent") == 'webui-probe'
        assert browser.ev("document.getElementById('thread-path').textContent") == WEBUI_PROBE

        # 2a) the choice is remembered across a reload (not reset to the root)
        browser.goto(WEBUI_URL + '/', 3)
        deadline = time.time() + 6
        while time.time() < deadline and browser.ev("document.querySelector('.composer-workspace-name')?.textContent || ''") != 'webui-probe':
            time.sleep(0.2)
        assert browser.ev("document.querySelector('.composer-workspace-name').textContent") == 'webui-probe', 'choice not remembered'
        browser.ev("document.getElementById('new-thread').click()")
        time.sleep(0.4)
        assert browser.ev("document.getElementById('thread-path').textContent") == WEBUI_PROBE, 'new thread did not use the choice'
        print('2a. composer fuzzy search and remembered selection: PASS')
        browser.ev(MOCK)

        # 2b) create a project from the selected folder (mocked server)
        browser.ev("window.prompt = () => 'e2e-project';")
        browser.ev("document.getElementById('save-project').click()")
        deadline = time.time() + 4
        while time.time() < deadline and not calls(browser, '/api/projects', 'POST'):
            time.sleep(0.1)
        posts = calls(browser, '/api/projects', 'POST')
        assert posts, 'no POST to /api/projects'
        assert posts[0]['body'].get('name') == 'e2e-project', posts[0]['body']
        assert os.path.normcase(os.path.normpath(posts[0]['body'].get('root', ''))) == os.path.normcase(os.path.normpath(WEBUI_PROBE)), posts[0]['body']
        deadline = time.time() + 3
        while time.time() < deadline and browser.ev("document.querySelector('.composer-workspace-name').textContent") != 'e2e-project':
            time.sleep(0.1)
        assert browser.ev("document.querySelector('.composer-workspace-name').textContent") == 'e2e-project'
        print('2b. composer project-create button works: PASS')

        # 3) the composer picker selects folder or project for a new thread
        assert browser.ev("!!document.getElementById('composer-workspace')"), 'composer workspace button missing'
        assert not browser.ev("document.getElementById('composer-workspace').classList.contains('hidden')"), 'composer picker hidden on a new thread'
        metrics = browser.ev(r"""(() => {
            const settings = document.querySelector('.composer-settings');
            const create = document.getElementById('save-project');
            const button = document.getElementById('composer-workspace');
            const model = document.getElementById('composer-model');
            const available = settings.clientWidth - create.offsetWidth - (model ? model.offsetWidth : 0) - 24;
            return { button: button.offsetWidth, available };
        })()""")
        assert metrics['button'] / metrics['available'] >= 0.85, metrics
        browser.ev("document.getElementById('composer-workspace').click()")
        time.sleep(0.3)
        assert not browser.ev("document.getElementById('composer-workspace-popover').classList.contains('hidden')"), 'popover did not open'
        browser.ev("""(() => {
            const input = document.getElementById('composer-workspace-search');
            input.value = 'e2e';
            input.dispatchEvent(new Event('focus'));
            input.dispatchEvent(new Event('input', {bubbles: true}));
        })()""")
        deadline = time.time() + 3
        while time.time() < deadline and not browser.ev("!!document.querySelector('#composer-workspace-results .workspace-result span')"):
            time.sleep(0.1)
        roots = browser.ev(f"""(() => [...document.querySelectorAll('#composer-workspace-results .workspace-result')]
            .map((row) => ({{
                name: row.querySelector('span').textContent,
                kind: row.querySelector('small').textContent,
                path: row.querySelector('small').title,
            }}))
            .filter((row) => row.path === {json.dumps(WEBUI_PROBE)}))()""")
        assert len(roots) == 1, f'project root duplicated: {roots}'
        assert roots[0]['kind'] == 'project', roots
        browser.ev(f"""(() => {{
            const rows = [...document.querySelectorAll('#composer-workspace-results .workspace-result')];
            rows.find((r) => r.querySelector('small').title === {json.dumps(WEBUI_PROBE)})?.click();
        }})()""")
        time.sleep(0.3)
        assert browser.ev("document.getElementById('composer-workspace-popover').classList.contains('hidden')"), 'popover stayed open'
        assert browser.ev("document.querySelector('.composer-workspace-name').textContent") == 'e2e-project'
        print('3a. composer picker selects the deduped project: PASS')

        # 3b) a new thread joins the project: projectId on thread creation.
        #    A late auto-resume can re-open an active thread; force the clean
        #    state right before submitting.
        deadline = time.time() + 8
        while time.time() < deadline:
            browser.ev("document.getElementById('new-thread').click()")
            time.sleep(0.35)
            if not browser.running() and browser.ev("document.getElementById('thread-title').textContent") == 'New thread':
                time.sleep(0.35)
                if not browser.running():
                    break
        assert not browser.running(), 'could not reach a clean new-thread state'
        browser.ev("""(() => {
            const msg = document.getElementById('message');
            msg.value = 'hello project';
            msg.dispatchEvent(new Event('input', {bubbles: true}));
            document.getElementById('composer-form').requestSubmit();
        })()""")
        deadline = time.time() + 4
        while time.time() < deadline and not calls(browser, '/api/threads', 'POST'):
            time.sleep(0.1)
        creates = calls(browser, '/api/threads', 'POST')
        assert creates, 'no thread was created'
        assert creates[0]['body'].get('projectId') == 'e2e-project-id', creates[0]['body']
        assert os.path.normcase(os.path.normpath(creates[0]['body'].get('cwd', ''))) == os.path.normcase(os.path.normpath(WEBUI_PROBE)), creates[0]['body']
        sends = calls(browser, '/api/threads/e2e-fake-thread/messages', 'POST')
        assert sends, 'message was not sent to the created thread'
        queued = [c for c in browser.ev('window.__projectMock.calls') if c['method'] == 'POST' and '/queue' in c['url']]
        assert not queued, f'submit went to the queue path instead: {queued}'
        print('3. new thread carries projectId: PASS')

        print('ALL PASS')
        return 0
    finally:
        browser.close()


if __name__ == '__main__':
    sys.exit(main())
