# Browser e2e tests

Headless-Chrome (CDP, mobile-emulated, real touch input) tests for the WebUI
front end. They run against a **live** WebUI and its **shared** Codex daemon:

- they log in with the real password file,
- `test_stop.py`, `test_banner.py` and `test_fleet_filter.py` start real turns
  and interrupt them, creating (and leaving) test threads on the daemon,
- `test_fleet_filter.py` needs a workspace where the `restrictive` permission
  preset makes command execution require approval.

## Prerequisites

- running service (default `http://127.0.0.1:8899`)
- `google-chrome` / `chromium` on PATH (or `CHROME_BIN`)
- `python3` + `websocket-client`
- WebUI password file (default `/root/.codex-webui-password`)

## Run

```bash
npm run test:e2e            # all scenarios
python3 test/e2e/run.py     # same
python3 test/e2e/test_swipe.py   # one scenario
```

Environment overrides: `WEBUI_URL`, `WEBUI_PASSWORD_FILE`, `CHROME_BIN`,
`E2E_UI_ONLY=1` (skip the three scenarios that start real daemon turns and
burn tokens; keeps the pure UI scenarios).

CI only runs the unit tests (`npm test`); these e2e tests are for the dev box
because they need the live daemon and credentials.
