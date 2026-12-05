# AGENTS.md

## Running the tests

Three layers; run them after any change:

Every new feature must add or extend a test in the same change. Choose the
lowest layer that can prove the behavior; a feature is not complete until its
test is included.

```bash
# 1. Syntax check (server.js + public/app.js) — no side effects
npm run check

# 2. Unit tests (test/security.test.js) — static source assertions,
#    no processes, no network, no codex. This is what CI runs.
npm test

# 3. Browser e2e (local dev box only) — needs the live WebUI on
#    WEBUI_URL (default http://127.0.0.1:8899), the password file
#    (default /root/.codex-webui-password), Chrome, python3 + websocket-client.
npm run test:e2e
```

If `npm` is not on PATH, the equivalents are
`node --check server.js && node --check public/app.js` and `node --test test/*.test.js`.

### e2e variants

- `E2E_UI_ONLY=1 npm run test:e2e` — skips the three scenarios that start real
  daemon turns (`test_stop.py`, `test_banner.py`, `test_fleet_filter.py`).
  The remaining UI scenarios send no messages and burn no tokens.
- `python3 test/e2e/test_swipe.py` — run a single scenario.
- Env overrides: `WEBUI_URL`, `WEBUI_PASSWORD_FILE`, `CHROME_BIN`.

Full e2e runs real turns through the shared Codex daemon: it starts three
short turns, interrupts them, triggers one approval request, and leaves test
threads in the daemon's thread list.
