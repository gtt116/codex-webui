#!/usr/bin/env python3
"""Run every browser e2e scenario; exit non-zero if any fails."""

import os
import subprocess
import sys
import time

HERE = os.path.dirname(os.path.abspath(__file__))
SCENARIOS = [
    'test_mobile.py',
    'test_swipe.py',
    'test_thread_switch.py',
    'test_queue.py',
    'test_project.py',
    'test_worktree.py',
    'test_markdown.py',
    'test_running_state.py',
    'test_stop.py',
    'test_banner.py',
    'test_fleet_filter.py',
]
# Scenarios that send real messages through the live daemon.
DAEMON_SCENARIOS = {'test_stop.py', 'test_banner.py', 'test_fleet_filter.py'}


def main():
    ui_only = bool(os.environ.get('E2E_UI_ONLY'))
    selected = [n for n in SCENARIOS if not (ui_only and n in DAEMON_SCENARIOS)]
    if ui_only:
        skipped = sorted(DAEMON_SCENARIOS)
        print(f'E2E_UI_ONLY=1: skipping real-turn scenarios: {", ".join(skipped)}\n', flush=True)
    failures = []
    for name in selected:
        print(f'=== {name} ===', flush=True)
        started = time.time()
        code = subprocess.call([sys.executable, os.path.join(HERE, name)])
        print(f'--- {name}: {"PASS" if code == 0 else "FAIL"} in {time.time() - started:.1f}s\n', flush=True)
        if code != 0:
            failures.append(name)
    if failures:
        print(f'{len(failures)} scenario(s) failed: {", ".join(failures)}')
        return 1
    suffix = ' (UI only)' if ui_only else ''
    print(f'ALL {len(selected)} SCENARIOS PASS{suffix}')
    return 0


if __name__ == '__main__':
    sys.exit(main())
