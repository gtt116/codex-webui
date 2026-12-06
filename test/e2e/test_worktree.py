#!/usr/bin/env python3
"""Composer worktrees: inspect a real Git repo, create a real worktree, and
use that checkout as a new thread's cwd. Thread/message calls are mocked."""

import json
import os
import pathlib
import shutil
import subprocess
import sys
import tempfile
import time

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from lib import Browser

THREAD_ID = 'e2e-worktree-thread'
WS_ROOT = os.environ.get('E2E_WORKSPACE_ROOT', '/disk1')
WORKTREE_ROOT = os.path.join(WS_ROOT, '.codex-webui-worktrees')


def wait_for(browser, expression, timeout=8, interval=0.1):
    deadline = time.time() + timeout
    while time.time() < deadline:
        value = browser.ev(expression)
        if value:
            return value
        time.sleep(interval)
    return None


def make_repository():
    root = pathlib.Path(tempfile.mkdtemp(prefix='codex-webui-git-', dir=WS_ROOT))
    subprocess.run(['git', '-C', str(root), 'init', '-q', '-b', 'main'], check=True)
    subprocess.run(['git', '-C', str(root), 'config', 'user.email', 'e2e@example.com'], check=True)
    subprocess.run(['git', '-C', str(root), 'config', 'user.name', 'Codex WebUI e2e'], check=True)
    (root / 'README.md').write_text('# worktree e2e\n')
    subprocess.run(['git', '-C', str(root), 'add', 'README.md'], check=True)
    subprocess.run(['git', '-C', str(root), 'commit', '-qm', 'initial'], check=True)
    return root


MOCK = r"""(() => {
  window.__worktreeMock = { calls: [] };
  const realFetch = window.fetch.bind(window);
  const reply = (body, status = 200) => new Response(JSON.stringify(body), {
    status,
    headers: {'Content-Type': 'application/json'},
  });
  window.fetch = async (url, opts) => {
    const target = String(url);
    const method = (opts && opts.method) || 'GET';
    if (target === '/api/workspaces' && method === 'GET') {
      return reply({workspaces: [{name: window.__WORKTREE_ROOT_NAME, path: window.__WORKTREE_ROOT}]});
    }
    if (target === '/api/projects' && method === 'GET') return reply({data: []});
    if (target === '/api/threads' && method === 'GET') return reply({data: []});
    if (target === '/api/activity' && method === 'GET') return reply({activeThreads: []});
    if (target === '/api/threads' && method === 'POST') {
      const body = JSON.parse(opts.body || '{}');
      window.__worktreeMock.calls.push({method, url: target, body});
      return reply({thread: {id: 'e2e-worktree-thread', cwd: body.cwd, turns: [], status: {type: 'active'}}}, 201);
    }
    if (target === `/api/threads/${'e2e-worktree-thread'}/messages` && method === 'POST') {
      const body = JSON.parse(opts.body || '{}');
      window.__worktreeMock.calls.push({method, url: target, body});
      return reply({turn: {id: 'e2e-worktree-turn'}}, 202);
    }
    if (target === `/api/threads/${'e2e-worktree-thread'}` && method === 'GET') {
      return reply({thread: {id: 'e2e-worktree-thread', turns: [], status: {type: 'idle'}, cwd: window.__WORKTREE_RESULT}});
    }
    if (/\/api\/threads\/[^/]+\/queue$/.test(target) && method === 'POST') {
      window.__worktreeMock.calls.push({method, url: target, body: JSON.parse(opts.body || '{}')});
      return reply({queuedSubmission: {id: 'e2e-worktree-queued'}}, 201);
    }
    if (target.startsWith('/api/worktrees')) {
      window.__worktreeMock.calls.push({method, url: target, body: opts && opts.body ? JSON.parse(opts.body) : null});
    }
    return realFetch(url, opts);
  };
  return true;
})()"""


def calls(browser, method, suffix):
    return [call for call in browser.ev('window.__worktreeMock.calls')
            if call['method'] == method and call['url'].endswith(suffix)]


def main():
    repository = make_repository()
    browser = Browser()
    try:
        browser.login()
        browser.open_main()
        browser.ev(f"window.__WORKTREE_ROOT = {json.dumps(str(repository))};")
        browser.ev(f"window.__WORKTREE_ROOT_NAME = {json.dumps(repository.name)};")
        browser.ev("window.__WORKTREE_RESULT = '';")
        browser.ev(MOCK)

        browser.ev("document.getElementById('composer-workspace').click()")
        browser.ev("""(() => {
            const input = document.getElementById('composer-workspace-search');
            input.value = window.__WORKTREE_ROOT_NAME;
            input.dispatchEvent(new Event('focus'));
            input.dispatchEvent(new Event('input', {bubbles: true}));
        })()""")
        wait_for(browser, """!![...document.querySelectorAll('#composer-workspace-results .workspace-result')]
            .find((row) => row.querySelector('small').title === window.__WORKTREE_ROOT)""")
        browser.ev("""(() => {
            const row = [...document.querySelectorAll('#composer-workspace-results .workspace-result')]
              .find((row) => row.querySelector('small').title === window.__WORKTREE_ROOT);
            row?.click();
        })()""")
        wait_for(browser, "document.querySelector('.composer-workspace-name')?.textContent === window.__WORKTREE_ROOT_NAME")
        assert browser.ev("document.querySelector('.composer-workspace-name').textContent") == repository.name

        wait_for(browser, "!document.getElementById('composer-worktree').classList.contains('hidden')"), 'Git worktree button did not appear'
        browser.ev("document.getElementById('composer-worktree').click()")
        wait_for(browser, "!!document.querySelector('#composer-worktree-results .workspace-result span')")
        branches = browser.ev("[...document.querySelectorAll('#composer-worktree-results .workspace-result')].map((row) => row.querySelector('span').textContent)")
        assert branches == ['main'], branches

        browser.ev("""(() => {
            const input = document.getElementById('composer-worktree-search');
            input.value = 'ma';
            input.dispatchEvent(new Event('input', {bubbles: true}));
        })()""")
        wait_for(browser, "document.querySelectorAll('#composer-worktree-results .workspace-result').length === 1")
        browser.ev("document.querySelector('#composer-worktree-results .workspace-result').click()")

        deadline = time.time() + 8
        while time.time() < deadline and not calls(browser, 'POST', '/api/worktrees'):
            time.sleep(0.1)
        posts = calls(browser, 'POST', '/api/worktrees')
        assert posts, 'worktree creation was not posted'
        assert posts[-1]['body']['cwd'] == str(repository), posts
        assert posts[-1]['body']['branch'] == 'main', posts

        wait_for(browser, "document.getElementById('thread-path').textContent.startsWith(" + json.dumps(WORKTREE_ROOT) + ")")
        label = browser.ev("document.querySelector('.composer-workspace-name').textContent")
        worktree_path = browser.ev("document.getElementById('thread-path').textContent")
        assert worktree_path.startswith(WORKTREE_ROOT), worktree_path
        assert '/.git' not in worktree_path
        assert pathlib.Path(worktree_path).exists(), worktree_path
        assert (pathlib.Path(worktree_path) / 'README.md').exists(), worktree_path
        assert label.startswith(f'{repository.name}/codex/webui-main-'), label
        browser.ev(f"window.__WORKTREE_RESULT = {json.dumps(worktree_path)};")

        browser.ev("""(() => {
            const message = document.getElementById('message');
            message.value = 'work in the checkout';
            message.dispatchEvent(new Event('input', {bubbles: true}));
            document.getElementById('composer-form').requestSubmit();
        })()""")
        deadline = time.time() + 5
        while time.time() < deadline and not calls(browser, 'POST', '/api/threads'):
            time.sleep(0.1)
        creates = calls(browser, 'POST', '/api/threads')
        assert creates, 'thread was not created'
        assert creates[-1]['body']['cwd'] == worktree_path, creates
        assert not creates[-1]['body'].get('projectId'), creates
        print('1. composer creates a Git worktree and uses it as thread cwd: PASS')
        print('ALL PASS')
        return 0
    finally:
        browser.close()
        worktree = None
        try:
            # The browser is closed, so read the last worktree from git itself.
            output = subprocess.check_output(
                ['git', '-C', str(repository), 'worktree', 'list', '--porcelain'],
                text=True,
            )
            for block in output.strip().split('\n\n'):
                lines = block.splitlines()
                if lines and lines[0].startswith('worktree '):
                    candidate = pathlib.Path(lines[0].split(' ', 1)[1])
                    if candidate != repository:
                        worktree = candidate
        except Exception:
            pass
        if worktree and worktree.exists():
            subprocess.run(['git', '-C', str(repository), 'worktree', 'remove', '--force', str(worktree)], check=False)
        shutil.rmtree(repository, ignore_errors=True)


if __name__ == '__main__':
    sys.exit(main())
