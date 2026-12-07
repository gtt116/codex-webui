# Codex WebUI

Free, self-hosted browser UI for Codex on **your** machine. Uses the official `codex app-server` protocol. Designed for private access (Tailscale or localhost) - not the public internet.

**Free forever.** No paid tier, no feature unlocks. Optional one-time tips via [agentmediatools.com/tip](https://agentmediatools.com/tip) if it helps.

**Downloads & setup guide:** [agentmediatools.com/webui](https://agentmediatools.com/webui)

Independent community project from Agent Media Tools. Not affiliated with or endorsed by OpenAI.

## Features

- Browse, resume, and pin Codex threads; threads are grouped by Codex project or folder
- Start a thread for any folder under the allowed workspace roots
- Save a folder as a Codex project without leaving the composer
- Create a thread in a fresh Git worktree and branch (`codex/webui-*`), isolated from your main checkout; worktree threads keep a badge on their row
- Stream agent messages and live activity (reasoning, commands, file edits, MCP/web tools)
- Approval requests queue across threads; the fleet strip counts every thread that needs input
- Watch context compaction in the status pill and activity panel
- Theme: Auto (follows the OS), Dark, or Light, plus accent colors and compact/comfortable density
- Attach files and images with the picker, drag-and-drop, or clipboard paste (up to 10 files, 25 MB each)
- Browse recent uploads and generated workspace files in an authenticated file/image gallery
- Queue follow-up messages while Codex works, or interrupt and send one immediately
- Slash-command menu (`/`) for compact, review, rename, fork, archive, export, files, prefs, usage, and more, with terminal-only flows labeled
- Keep the active execution plan, timeline, and live updates across refreshes
- Locally rendered, sanitized Mermaid diagrams with zoom/pan
- Session token usage in the activity rail; `/usage` refreshes account rate limits and shows a status summary
- Responsive desktop and mobile layout with a PWA manifest
- Optional tip link (does not unlock features)

## Security model

- Binds to an explicit host (setup uses Tailscale IPv4, or `127.0.0.1`) - not `0.0.0.0` by default
- Codex App Server uses local `stdio` only; never exposed as a network port
- Scrypt-hashed password; raw password is not stored
- Sessions: random `HttpOnly`, `SameSite=Strict` cookies (default 24h)
- State-changing requests require the exact WebUI origin
- Login attempts are rate limited in memory
- Working directories are restricted to `WORKSPACE_ROOT` / `WORKSPACE_ROOTS`
- New worktrees are created inside `WEBUI_WORKTREE_ROOT` (which must stay inside an allowed root), with validated branch names
- Permission presets are validated on the server: Restrictive is read-only, Moderate confines writes to the workspace, and YOLO enables automatic full-machine access
- Browser never receives ChatGPT session or API credentials used by Codex

This is a **trusted personal tool**, not a multi-user or public SaaS. Do not bind it to `0.0.0.0`, expose it through router port forwarding, or place it behind a public tunnel.

## Setup

Prerequisites:

- Node.js 22+
- A working `codex` CLI / app-server
- Tailscale optional (recommended for phone / other devices)

### Automated (Linux, systemd user service)

```bash
cd /path/to/codex-webui
chmod +x ./scripts/setup.sh
./scripts/setup.sh
```

Optional before setup:

```bash
export WORKSPACE_ROOT="$HOME/projects"   # default: $HOME
```

Setup writes a mode-`600` `.env`, installs a systemd user service, and starts it. Open the printed URL (e.g. `http://100.x.x.x:4545`).

### Manual / Windows

The server itself is platform-neutral; only `scripts/setup.sh` is Linux-specific. Create `.env` in the repo root, then run `node server.js`.

Generate the password verifier with the same scrypt parameters as the setup script:

```bash
node -e "const c=require('node:crypto');const s=c.randomBytes(24).toString('hex');const h=c.scryptSync(process.argv[1],s,64).toString('hex');console.log('PASSWORD_SALT='+s);console.log('PASSWORD_HASH='+h)" "your-password"
```

```ini
HOST=127.0.0.1
PORT=4545
WORKSPACE_ROOT=C:\projects
PASSWORD_SALT=...
PASSWORD_HASH=...
```

Then start it:

```bash
npm start
```

### Configuration

| Variable | Default | Purpose |
| --- | --- | --- |
| `HOST` | `127.0.0.1` (setup uses the Tailscale IP) | Bind address |
| `PORT` | `4545` | HTTP port |
| `WORKSPACE_ROOT` | Home directory | Primary workspace root |
| `WORKSPACE_ROOTS` | `WORKSPACE_ROOT` | Comma-separated additional allowed roots |
| `SESSION_HOURS` | `24` | Login session lifetime (1-168) |
| `PASSWORD_SALT` | required | Scrypt salt |
| `PASSWORD_HASH` | required | Scrypt password hash |
| `CODEX_APP_SERVER_CMD` | `codex app-server` | stdio command used to launch the app server |
| `WEBUI_WORKTREE_ROOT` | `<WORKSPACE_ROOT>/.codex-webui-worktrees` | Where WebUI-created Git worktrees live |

Optional tool plumbing for spawned Codex sessions: `LOCAL_TOOL_BIN` (default `<WORKSPACE_ROOT>/.local-bin`), `GH_CONFIG_DIR` (default `<WORKSPACE_ROOT>/.gh-config`), and `GIT_CONFIG_GLOBAL` (default `<WORKSPACE_ROOT>/.gitconfig`).

## Service commands

Linux (systemd user service):

```bash
systemctl --user status codex-webui
systemctl --user restart codex-webui
journalctl --user -u codex-webui -f
```

Manual installs (including Windows): stop/start the `node server.js` process you launched. Frontend-only changes are picked up on refresh; `server.js` changes need a restart.

## Development

```bash
npm run check   # syntax check (server.js + public/app.js)
npm test        # unit/static tests (what CI runs)
npm run test:e2e  # browser e2e; needs a running WebUI + password file + Chrome + python3 websocket-client
```

E2E environment: `WEBUI_URL` (default `http://127.0.0.1:8899`), `WEBUI_PASSWORD_FILE`, `CHROME_BIN`. `E2E_UI_ONLY=1` skips the scenarios that start real daemon turns.

Mock runner (no password, no real turns): `python test/e2e/run_mock.py` starts a throwaway instance on port 8898 (`E2E_MOCK_PORT` to override) with its own `WEBUI_DATA_DIR`, backed by `test/e2e/mock_app_server.js`, and runs every scenario. The live 8899 service keeps running; the runner generates a test-only password and workspace automatically.

The `protocol/` directory can be regenerated for the installed Codex version and is intentionally ignored by Git:

```bash
rm -rf protocol
mkdir protocol
codex app-server generate-json-schema --out protocol
```

After upgrading the Codex CLI, regenerate the schema and test thread creation, history, streaming, interruption, worktrees, and workspace execution before relying on the WebUI.

## Usage

| Action | How |
| --- | --- |
| New thread | **New** in the top bar, pick a folder or project, type a message |
| Worktree thread | **New**, then the branch icon to create a Git worktree from a branch |
| Projects | Folder picker -> **+** to save the selected folder as a Codex project |
| Pin a thread | Star on the thread row (pinned threads stay on top) |
| Stop a run | **Stop** in the top bar |
| Activity | **Activity** rail (tools, timeline, plan); the "Codex is working" pill also opens it |
| Approvals | Approval drawer; pending requests queue across threads, fleet chip filters them |
| Compaction | `/compact`; progress shows in the status pill and activity panel |
| Files | `/files` opens the authenticated gallery; `/mention` attaches files |
| Theme | **Prefs -> Appearance**: Auto / Dark / Light, accent, density |
| Permissions | **Prefs -> Agent permissions** |
| Follow-up | Send while working, then choose **Queue** or **Interrupt & send** |
| Export | `/export` (Markdown), or `/copy` for the last reply |
| WebUI commands | Type `/` |

## Optional tip

If this saved you time: [agentmediatools.com/tip](https://agentmediatools.com/tip?from=codex-webui) - never required, never unlocks features.

## Relation to Grok WebUI

Grok WebUI (`:4546`, when installed) talks to `grok agent stdio`. Codex WebUI (`:4545`) talks to `codex app-server`. Separate services; can run side by side.
