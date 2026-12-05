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
    'test_stop.py',
    'test_banner.py',
    'test_fleet_filter.py',
]


def main():
    failures = []
    for name in SCENARIOS:
        print(f'=== {name} ===', flush=True)
        started = time.time()
        code = subprocess.call([sys.executable, os.path.join(HERE, name)])
        print(f'--- {name}: {"PASS" if code == 0 else "FAIL"} in {time.time() - started:.1f}s\n', flush=True)
        if code != 0:
            failures.append(name)
    if failures:
        print(f'{len(failures)} scenario(s) failed: {", ".join(failures)}')
        return 1
    print(f'ALL {len(SCENARIOS)} SCENARIOS PASS')
    return 0


if __name__ == '__main__':
    sys.exit(main())
