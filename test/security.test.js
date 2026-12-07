'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '..');
const server = fs.readFileSync(path.join(root, 'server.js'), 'utf8');
const html = fs.readFileSync(path.join(root, 'public/index.html'), 'utf8');
const app = fs.readFileSync(path.join(root, 'public/app.js'), 'utf8');
const themeInit = fs.readFileSync(path.join(root, 'public/theme-init.js'), 'utf8');
const runMock = fs.readFileSync(path.join(root, 'test/e2e/run_mock.py'), 'utf8');

test('server binds to an explicitly configured host and never exposes App Server directly', () => {
  assert.match(server, /server\.listen\(PORT, HOST/);
  // The App Server transport is a stdio command from the environment (default
  // `codex app-server`, overridden with the ws bridge); it never listens.
  assert.match(server, /CODEX_APP_SERVER_CMD/);
  assert.match(server, /spawn\(APP_SERVER_CMD\[0\], APP_SERVER_CMD\.slice\(1\)/);
  assert.doesNotMatch(server, /app-server', '--listen'/);
});

test('workspace-local tools and GitHub CLI auth propagate to Codex sessions', () => {
  assert.match(server, /LOCAL_TOOL_BIN/);
  assert.match(server, /LOCAL_GH_CONFIG/);
  assert.match(server, /LOCAL_GIT_CONFIG/);
  assert.match(server, /bridgeEnv\.PATH/);
  assert.match(server, /bridgeEnv\.GH_CONFIG_DIR/);
  assert.match(server, /bridgeEnv\.GIT_CONFIG_GLOBAL/);
  assert.match(server, /env: bridgeEnv/);
});

test('authentication uses a timing-safe password hash and HttpOnly strict cookies', () => {
  assert.match(server, /crypto\.scryptSync/);
  assert.match(server, /crypto\.timingSafeEqual/);
  assert.match(server, /HttpOnly; SameSite=Strict/);
});

test('hashed login sessions persist across service restarts', () => {
  assert.match(server, /auth-sessions\.json/);
  assert.match(server, /createHash\('sha256'\)/);
  assert.match(server, /function loadSessions\(\)/);
  assert.match(server, /function saveSessions\(\)/);
});

test('state-changing requests enforce same-origin checks', () => {
  assert.match(server, /function sameOrigin/);
  assert.match(server, /Origin rejected/);
});

test('thread reads use a bounded RPC timeout', () => {
  assert.match(server, /const REQUEST_TIMEOUT_MS = 120000/);
  assert.match(server, /const THREAD_RPC_TIMEOUT_MS = Math\.min\(REQUEST_TIMEOUT_MS, Math\.max\(50, Number\(process\.env\.THREAD_RPC_TIMEOUT_MS\) \|\| 20000\)\)/);
  assert.match(server, /rawRequest\(method, params = \{\}, timeoutMs = REQUEST_TIMEOUT_MS\)/);
  assert.match(server, /status: 504/);
  assert.match(server, /request\(method, params = \{\}, timeoutMs = REQUEST_TIMEOUT_MS\)/);
  assert.match(server, /bridge\.request\('thread\/read', \{ threadId \}, THREAD_RPC_TIMEOUT_MS\)/);
  assert.match(server, /thread\/turns\/list', \{[\s\S]*?\}, THREAD_RPC_TIMEOUT_MS\)/);
  assert.match(server, /thread\/read', \{ threadId, includeTurns: true \}, THREAD_RPC_TIMEOUT_MS\)/);
});

test('workspaces are constrained to the configured workspace roots', () => {
  assert.match(server, /const WORKSPACE_ROOTS/);
  assert.match(server, /WORKSPACE_ROOTS\.some\(/);
  assert.match(server, /resolved === root \|\| resolved\.startsWith\(`\$\{root\}\$\{path\.sep\}`\)/);
  assert.match(server, /if \(!withinRoots\(resolved\)\)/);
  assert.match(server, /Workspace is outside the allowed root/);
});

test('validated permission presets map to native Codex approval and sandbox policies', () => {
  assert.match(server, /function permissionPreset/);
  assert.match(server, /approvalPolicy: 'untrusted'/);
  assert.match(server, /approvalPolicy: 'on-request'/);
  assert.match(server, /approvalPolicy: 'never'/);
  assert.match(server, /type: 'readOnly'/);
  assert.match(server, /type: 'workspaceWrite'/);
  assert.match(server, /type: 'dangerFullAccess'/);
});

test('mock e2e is fully isolated from the live service', () => {
  assert.match(server, /WEBUI_DATA_DIR \|\| path\.join\(PROJECT_ROOT, 'data'\)/);
  assert.match(server, /UPLOAD_ROOT = path\.join\(DATA_ROOT, 'uploads'\)/);
  assert.match(server, /SESSION_STORE = path\.join\(DATA_ROOT, 'auth-sessions\.json'\)/);
  assert.match(server, /AMT_STORE = path\.join\(DATA_ROOT, 'amt\.json'\)/);
  assert.match(runMock, /E2E_MOCK_PORT'\) or 8898/);
  assert.match(runMock, /'WEBUI_DATA_DIR': os\.path\.join\(temp, 'data'\)/);
});

test('user-message quick navigation is wired with index-based anchors', () => {
  assert.match(html, /id="jump-user-group"/);
  assert.match(html, /id="jump-user-prev"[^>]*aria-label="Jump to previous user message"/);
  assert.match(html, /id="jump-user-next"[^>]*aria-label="Jump to next user message"/);
  assert.match(app, /function jumpUserMessage\(direction\)/);
  assert.match(app, /article\.message\.user/);
  assert.match(app, /block: 'center', behavior: 'smooth'/);
  assert.match(app, /loadOlderTurns\(\)\.catch\(\(\) => false\)/);
  assert.match(app, /event\.altKey/);
});

test('optimistic user messages survive history resync until disk catches up', () => {
  assert.match(app, /optimisticUsers/);
  assert.match(app, /function pruneOptimisticUsers/);
  assert.match(app, /function reapplyOptimisticUsers/);
  assert.match(app, /Never rebuild conversation mid-turn/);
  assert.match(app, /const turnInFlight = state\.running \|\| state\.awaitingTurn/);
});

test('completed streamed replies survive delayed thread-history persistence', () => {
  assert.match(app, /pendingAssistantText/);
  assert.match(app, /turn\/completed can arrive before thread\/read exposes the final assistant item/);
  assert.match(app, /const preserveLive = pendingText && !diskHasPendingAssistant/);
  assert.match(app, /30000/);
  assert.match(app, /scheduleCatchupResync\(\);/);
});

test('refresh reconnects SSE immediately and restores active plan events', () => {
  assert.match(server, /this\.recentEvents = \[\]/);
  assert.match(server, /recentEvents: bridge\.recentEvents/);
  assert.match(app, /reconnectEvents/);
  assert.match(app, /connectEvents\(\);\s*request\('\/api\/status'\)/);
  assert.match(app, /for \(const entry of replay\) handleCodexEvent\(entry\.event\)/);
  assert.match(app, /Fresh thread history is authoritative/);
  assert.doesNotMatch(app, /Boolean\(activeTurn\) \|\| state\.activeThreadIds\.has/);
  assert.match(app, /window\.addEventListener\('pageshow'/);
});

test('chat messages render lightweight markdown into safe DOM', () => {
  assert.match(app, /function renderMessageContent/);
  assert.match(app, /function appendInlineMarkdown/);
  assert.match(app, /function renderMarkdownBlocks/);
  assert.match(app, /md-code-block/);
  assert.match(app, /safeHref/);
  assert.doesNotMatch(app, /body\.innerHTML\s*=/);
  const css = fs.readFileSync(path.join(root, 'public/app.css'), 'utf8');
  assert.match(css, /\.message-body\.streaming/);
  assert.match(css, /\.md-code-block/);
});

test('ship-quality thread board, export, draft, and mobile approvals exist', () => {
  const css = fs.readFileSync(path.join(root, 'public/app.css'), 'utf8');
  assert.match(html, /id="fleet-strip"/);
  assert.match(html, /id="session-search"/);
  assert.doesNotMatch(html, /id="export-thread"/);
  assert.doesNotMatch(html, /id="copy-last"/);
  assert.match(app, /function updateFleetStrip/);
  assert.match(app, /function exportThreadMarkdown/);
  assert.match(css, /\.approval-actions button/);
  assert.match(css, /min-height: 48px/);
});

test('preferences, usage state, and AMT bridge surfaces exist', () => {
  assert.match(html, /id="prefs-modal"/);
  // The topbar usage chips were removed; /status renders from state.
  assert.doesNotMatch(html, /id="session-tokens"/);
  assert.doesNotMatch(html, /id="provider-usage"/);
  assert.doesNotMatch(html, /id="amt-usage"/);
  assert.match(html, /id="pref-system-prompt"/);
  assert.match(html, /id="pref-theme"/);
  assert.match(app, /function loadPrefs/);
  assert.match(app, /function noteTokenUsage/);
  assert.match(app, /function showSessionStatus/);
  assert.match(app, /function workspaceSystemPrompt/);
  assert.match(app, /\/api\/amt\/status/);
  assert.match(server, /pathname === '\/api\/amt\/status'/);
  assert.match(server, /pathname === '\/api\/amt\/connect'/);
  assert.match(server, /systemPrompt/);
  assert.match(server, /amtToolsEnabled/);
});

test('theme setting can follow the system color scheme', () => {
  // Auto is the default: it must be first and stored defaults resolve to it.
  assert.match(html, /<option value="auto">Auto \(system\)<\/option>\s*<option value="dark">Dark<\/option>/);
  assert.match(app, /theme: 'auto',/);
  // Pre-paint script resolves the preference before CSS paints.
  assert.match(html, /theme-init\.js/);
  assert.doesNotMatch(html, /<body data-theme=/);
  assert.match(app, /prefers-color-scheme: light/);
  assert.match(app, /function systemTheme\(\)/);
  assert.match(app, /function applyTheme\(theme\)/);
  assert.match(app, /theme === 'auto' \? systemTheme\(\) : /);
  assert.match(app, /SYSTEM_THEME_QUERY\?\.addEventListener/);
  assert.match(app, /document\.documentElement\.dataset\.theme = resolved/);
  assert.match(themeInit, /var fixed = prefs\.theme === 'light' \|\| prefs\.theme === 'dark'/);
  assert.match(themeInit, /prefers-color-scheme: light/);
  assert.match(themeInit, /addEventListener\('change', apply\)/);
});

test('Codex account weekly/rolling rate limits are exposed and rendered', () => {
  assert.match(server, /account\/rateLimits\/read/);
  assert.match(server, /pathname === '\/api\/account\/rate-limits'/);
  assert.match(app, /function refreshAccountRateLimits/);
  assert.match(app, /function applyAccountRateLimits/);
  assert.match(app, /account\/rateLimits\/updated/);
  assert.match(app, /% .* left/);
});

test('the optional tip upsell is removed', () => {
  const css = fs.readFileSync(path.join(root, 'public/app.css'), 'utf8');
  assert.doesNotMatch(html, /id="open-tip"/);
  assert.doesNotMatch(html, /id="tip-modal"/);
  assert.doesNotMatch(html, /data-tip-amount/);
  assert.doesNotMatch(app, /agentmediatools\.com\/tip/);
  assert.doesNotMatch(css, /\.tip-/);
});

test('UI keeps approval controls visible and does not load third-party scripts', () => {
  assert.match(html, /id="approval-drawer"/);
  assert.match(html, /data-decision="decline"/);
  assert.doesNotMatch(html, /<script[^>]+https?:/);
});

test('background turn completion raises an in-app notice', () => {
  const css = fs.readFileSync(path.join(root, 'public/app.css'), 'utf8');
  assert.match(app, /function notifyThreadFinished/);
  assert.match(app, /if \(eventThreadId !== state\.threadId\) notifyThreadFinished/);
  assert.match(app, /const notifiedTurns = new Set\(\)/);
  assert.match(app, /openThread\(threadId, \{ forceLatest: true \}\)/);
  assert.match(html, /id="toasts"/);
  assert.match(css, /\.thread-notice/);
  // Errors are unmissable: bottom-center above the composer, styled, audible.
  assert.match(css, /\.toast-region \{[^}]*bottom: 96px/s);
  assert.match(css, /@keyframes toast-in/);
  assert.match(css, /\.toast\.error \{[^}]*var\(--red\)/s);
  assert.match(app, /function playErrorSound/);
  assert.match(app, /8000\);/);
  // Completion notices also chime and vibrate where supported.
  assert.match(app, /function playNotifySound/);
  assert.match(app, /function pulseNotify/);
  assert.match(app, /navigator\.vibrate\?\.\(\[90, 50, 90\]\)/);
  assert.match(app, /unlockNotifyAudio/);
  assert.match(app, /const notices = \$\$\('#toasts \.thread-notice'\)/);
});

test('each thread remembers its last reading position', () => {
  assert.match(app, /threadScrollPositions: new Map\(\)/);
  assert.match(app, /function rememberThreadScroll/);
  assert.match(app, /function atConversationBottom\(tolerance = 2\)/);
  assert.match(app, /atBottom: atConversationBottom\(\)/);
  assert.match(app, /const restoreTop = saved && !saved\.atBottom/);
  assert.match(app, /state\.threadScrollPositions\.set\(threadId/);
  assert.match(app, /rememberThreadScroll\(\);/);
});

test('pending approvals queue across threads', () => {
  const css = fs.readFileSync(path.join(root, 'public/app.css'), 'utf8');
  // Every pending request is tracked so a background approval is never lost.
  assert.match(app, /pendingApprovals: new Map\(\)/);
  assert.match(app, /function needsInputThreadIds/);
  assert.match(app, /function renderApprovalDrawer/);
  assert.match(app, /function updateApprovalQueueLabel/);
  assert.match(app, /state\.pendingApprovals\.values\(\)/);
  assert.match(html, /id="approval-queue"/);
  assert.match(css, /\.approval-queue/);
  assert.match(css, /\.thread-needs/);
  assert.match(server, /pendingRequests: \[\.\.\.bridge\.serverRequests\.values\(\)\]/);
});

test('UI restores the selected thread and derives activity from durable thread status', () => {
  assert.match(app, /localStorage\.setItem\('codex-webui-active-thread'/);
  assert.match(app, /thread\/status\/changed/);
  assert.match(app, /status\?\.type === 'active'/);
  assert.match(app, /running in background/);
  assert.match(app, /\/api\/activity/);
  assert.match(server, /activeThreads = new Map/);
  assert.match(server, /rollout\.\*empty/);
});

test('history renderer recursively extracts structured user-message content', () => {
  assert.match(app, /return extractText\(value\.content\)/);
  assert.doesNotMatch(app, /value\.text \|\| value\.content/);
});

test('generated images render through an authenticated workspace-confined endpoint', () => {
  assert.match(server, /function allowedImage/);
  assert.match(server, /Image is outside the allowed workspace/);
  assert.match(server, /pathname === '\/api\/image'/);
  assert.match(app, /function extractImages/);
  assert.match(app, /function renderMessageContent/);
  assert.match(app, /\/api\/image\?path=/);
  assert.doesNotMatch(app, /innerHTML\s*=/);
});

test('authenticated uploads are bounded, confined, and passed to Codex safely', () => {
  assert.match(server, /pathname === '\/api\/upload'/);
  assert.match(server, /const MAX_UPLOAD_BYTES = 25 \* 1024 \* 1024/);
  assert.match(server, /const MAX_ATTACHMENTS = 10/);
  assert.match(server, /function allowedUpload/);
  assert.match(server, /Attachment is outside the upload area/);
  assert.match(server, /type: 'localImage', path: resolved/);
  assert.doesNotMatch(html, /id="attach-button"/);
  assert.doesNotMatch(html, /id="file-input"/);
  assert.match(app, /async function queueFiles/);
  assert.match(app, /dataTransfer\?\.files/);
  assert.match(app, /clipboardData\?\.items/);
});

test('authenticated gallery lists only allowlisted safe files from confined roots', () => {
  assert.match(server, /const GALLERY_TYPES/);
  assert.match(server, /function allowedGalleryFile/);
  assert.match(server, /function galleryFiles/);
  assert.match(server, /pathname === '\/api\/gallery'/);
  assert.match(server, /pathname === '\/api\/file'/);
  assert.match(html, /id="gallery-modal"/);
  assert.doesNotMatch(html, /id="open-gallery"/);
  assert.match(html, /id="pref-permission-mode"/);
  assert.match(app, /function renderGallery/);
});

test('long conversations remain scrollable and provide a jump-to-latest control', () => {
  assert.match(html, /id="jump-latest"/);
  assert.match(app, /function scrollToLatest/);
  assert.match(app, /nearConversationBottom/);
  assert.match(app, /followOutput/);
});

test('sending while running queues silently via the Codex server queue', () => {
  assert.match(html, /id="message-queue"/);
  assert.doesNotMatch(html, /queue-choice|interrupt-send/);
  assert.match(app, /function queueSubmission/);
  assert.match(app, /function refreshThreadQueue/);
  assert.match(app, /function migrateLegacyQueue/);
  assert.match(app, /\/api\/threads\/\$\{encodeURIComponent\(state\.threadId\)\}\/queue/);
  assert.doesNotMatch(app, /stagedMessage/);
  assert.doesNotMatch(app, /QUEUE_KEY/);
  assert.doesNotMatch(app, /function flushMessageQueue/);
  assert.match(server, /thread\/queue\/list/);
  assert.match(server, /thread\/queue\/add/);
  assert.match(server, /thread\/queue\/delete/);
  assert.match(server, /turn\/steer/);
  assert.match(app, /queued-steer/);
  // A thread switch must supersede an in-flight queue fetch.
  assert.match(app, /a thread switch superseded this fetch/);
  // And an in-flight resync: a stale reply re-armed running on New Thread.
  assert.match(app, /state\.threadId !== threadId\) return;/);
  // Queued items carry user content only, so steering stays clean.
  // (Direct sends keep system prompts; scope the check to queueSubmission.)
  const queueFn = app.slice(app.indexOf('async function queueSubmission'), app.indexOf('async function migrateLegacyQueue'));
  assert.ok(queueFn.includes('queue'), 'queueSubmission source not found');
  assert.doesNotMatch(queueFn, /systemPrompt|amtToolsEnabled/);
  // The app-server drains the queue itself when a turn completes.
  assert.doesNotMatch(app, /setTimeout\(\(\) => sendMessage\(next/);
});

test('threads group by Codex project and new threads can join one', () => {
  assert.match(server, /project\/list/);
  assert.match(server, /project\/create/);
  assert.match(server, /projectId: String\(body\.projectId\)/);
  assert.match(app, /function loadProjects/);
  assert.match(app, /function threadGroupOf/);
  assert.match(app, /function renderWorkspaceResultsInto/);
  assert.match(app, /function setWorkspaceChoice/);
  assert.match(app, /function fuzzyScore/);
  assert.doesNotMatch(html, /id="workspace-search"/);
  assert.doesNotMatch(html, /class="workspace-picker"/);
  assert.match(html, /id="composer-workspace"/);
  assert.match(html, /id="composer-workspace-popover"/);
  assert.match(app, /function updateComposerWorkspace/);
  assert.match(app, /const projectRoots = new Set\(\)/);
  assert.match(app, /if \(projectRoots\.has\(workspace\.path\)\) continue;/);
  assert.match(app, /a\.kind === 'project' \? 0 : 1/);
  // Threads open paginated and page older turns in on scroll.
  assert.match(server, /const THREAD_PAGE_SIZE = 30/);
  assert.match(server, /thread\/turns\/list/);
  assert.match(server, /itemsView: 'full'/);
  assert.match(server, /threadTurnsMatch/);
  assert.match(app, /olderByThread: new Map\(\)/);
  assert.match(app, /function loadOlderTurns/);
  assert.match(app, /function maybeLoadOlder/);
  assert.match(app, /function prependTurns/);
  assert.match(app, /function rememberThreadPage/);
  // First paint: cached static assets, prefetched saved thread, deferred git probe.
  assert.match(server, /max-age=31536000, immutable/);
  assert.match(app, /state\.threadPrefetch/);
  assert.match(app, /function scheduleGitWorktreeInfo/);
  // The composer offers a model picker that reaches thread/start and turn/start.
  assert.match(server, /pathname === '\/api\/models'/);
  assert.match(server, /model\/list/);
  assert.match(app, /function renderComposerModels/);
  assert.match(app, /function syncComposerModel/);
  assert.match(html, /id="composer-model"/);
  assert.match(fs.readFileSync(path.join(root, 'public/app.css'), 'utf8'), /\.composer-model/);
  assert.match(app, /WORKSPACE_CHOICE_KEY/);
  assert.match(app, /function restoreWorkspaceChoice/);
  assert.match(html, /id="save-project"/);
  // The fallback grouping key uses cwd when a thread has no project.
  assert.match(app, /`c:\$\{cwd\}`/);
  const css = fs.readFileSync(path.join(root, 'public/app.css'), 'utf8');
  // Worktree threads badge the row instead of rendering a detached heading.
  assert.match(app, /function pathBaseName/);
  assert.match(app, /const repositoryName = pathBaseName/);
  assert.match(app, /function threadWorktreeInfo/);
  assert.match(app, /\.codex-webui-worktrees/);
  assert.match(app, /if \(!group\.worktree\) appendThreadGroupLabel/);
  assert.match(app, /badge\.className = 'thread-worktree'/);
  assert.match(css, /\.thread-worktree/);
});

test('context compaction shows a bounded running state', () => {
  assert.match(app, /compactingThreads/);
  assert.match(app, /compactionTimers/);
  assert.match(app, /COMPACTION_FALLBACK_MS/);
  assert.match(app, /function setCompacting/);
  assert.match(app, /item\.type === 'contextCompaction'/);
  assert.match(app, /Compacting context/);
  assert.match(app, /method === 'thread\/compacted'/);
});

test('README documents the current feature surface', () => {
  const readme = fs.readFileSync(path.join(root, 'README.md'), 'utf8');
  // Drift guards for claims that no longer exist in the UI.
  assert.doesNotMatch(readme, /Reasoning effort picker/i);
  assert.doesNotMatch(readme, /Sidebar[^\n]*Files/i);
  assert.match(readme, /Git worktree/i);
  assert.match(readme, /Auto \(follows the OS\)/);
  assert.match(readme, /WORKSPACE_ROOTS/);
});

test('README prerequisites match package engines', () => {
  const readme = fs.readFileSync(path.join(root, 'README.md'), 'utf8');
  const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
  const required = String(pkg.engines.node).match(/\d+/)[0];
  assert.match(readme, new RegExp('Node\\.js ' + required + '\\+'));
});

test('markdown renders GFM tables with alignment and escaped pipes', () => {
  const css = fs.readFileSync(path.join(root, 'public/app.css'), 'utf8');
  assert.match(app, /function buildMarkdownTable/);
  assert.match(app, /function isTableDelimiter/);
  assert.match(app, /function splitTableRow/);
  assert.match(app, /\(\?<\!\\\\\)\\\|/); // cells split on unescaped pipes only
  assert.match(app, /md-table-wrap/);
  assert.match(css, /\.md-table-wrap/);
});

test('Mermaid diagrams render locally and are sanitized', () => {
  const css = fs.readFileSync(path.join(root, 'public/app.css'), 'utf8');
  const mermaid = fs.readFileSync(path.join(root, 'public/vendor/mermaid/mermaid.esm.min.mjs'), 'utf8');
  assert.match(app, /MERMAID_MODULE = '\/vendor\/mermaid\/mermaid\.esm\.min\.mjs'/);
  assert.match(app, /securityLevel: 'strict'/);
  assert.match(app, /suppressErrorRendering: true/);
  assert.match(app, /function sanitizeMermaidSvg/);
  assert.match(app, /function appendMermaidDiagram/);
  assert.match(app, /const mermaidSources = new WeakMap\(\)/);
  assert.match(app, /function refreshMermaidTheme/);
  assert.match(app, /mermaidTheme = theme/);
  assert.match(app, /refreshMermaidTheme\(\);/);
  assert.match(app, /function cloneMermaidSvg/);
  assert.match(app, /function openMermaidModal/);
  assert.match(app, /function closeMermaidModal/);
  assert.match(app, /function applyMermaidZoom/);
  assert.match(app, /function zoomMermaid/);
  assert.match(app, /mermaidViewer\?\.addEventListener\('pointerdown'/);
  assert.match(app, /mermaidViewer\?\.addEventListener\('wheel'/);
  assert.doesNotMatch(app, /innerHTML\s*=/);
  assert.match(html, /id="mermaid-modal"/);
  assert.match(html, /id="mermaid-zoom-in"/);
  assert.match(html, /id="mermaid-zoom-out"/);
  assert.match(html, /id="mermaid-zoom-reset"/);
  assert.match(css, /\.md-mermaid/);
  assert.match(css, /\.mermaid-modal/);
  assert.match(css, /\.mermaid-viewer > svg/);
  assert.match(server, /'\.mjs': 'text\/javascript; charset=utf-8'/);
  assert.match(server, /style-src 'self' 'unsafe-inline'/);
  assert.match(mermaid, /mermaid/i);
  assert.ok(fs.existsSync(path.join(root, 'public/vendor/mermaid/LICENSE')));
});

test('startup auto-resume yields to user navigation', () => {
  assert.match(app, /navigationChosen: false/);
  assert.match(app, /state\.navigationChosen = true/);
  assert.match(app, /if \(resumable && !state\.navigationChosen\)/);
  // Restoring a saved thread must not flash the home suggestions first.
  assert.match(app, /const wantsResume = localStorage\.getItem\('codex-webui-active-thread'\)/);
  assert.match(app, /if \(wantsResume\) \$\('#empty-state'\)\.classList\.add\('hidden'\)/);
  // Network changes: server pings feed a reconnect watchdog, plus offline UI.
  assert.match(server, /type: 'ping'/);
  // Thread-writer conflicts surface a clear cause instead of a generic 500.
  assert.match(server, /thread not found/i);
  assert.match(server, /open in another Codex client or no longer exists/);
  assert.match(app, /function startConnectionWatchdog/);
  assert.match(app, /state\.lastPingAt/);
  assert.match(app, /addEventListener\('offline'/);
  assert.match(app, /Date\.now\(\) - state\.lastPingAt > 45000/);
});

test('Git worktrees are bounded, local, and drive new-thread cwd', () => {
  const css = fs.readFileSync(path.join(root, 'public/app.css'), 'utf8');
  assert.match(html, /id="composer-worktree"/);
  assert.match(html, /id="composer-worktree-popover"/);
  assert.match(html, /id="composer-worktree-search"/);
  assert.match(css, /\.composer-worktree-popover/);
  assert.match(server, /function runGit/);
  assert.match(server, /spawn\(GIT_BIN, args/);
  assert.doesNotMatch(server, /shell:\s*true/);
  assert.match(server, /function gitRepository/);
  assert.match(server, /function gitWorktreeInfo/);
  assert.match(server, /function createWebWorktree/);
  assert.match(server, /pathname === '\/api\/worktrees'/);
  assert.match(server, /WEBUI_WORKTREE_ROOT/);
  assert.match(server, /'worktree', 'add', '-b'/);
  assert.match(app, /function refreshGitWorktreeInfo/);
  assert.match(app, /function loadComposerWorktreeBranches/);
  assert.match(app, /function createComposerWorktree/);
  assert.match(app, /saved\.kind === 'worktree'/);
});

test('the status pill tracks this chat, not the whole fleet', () => {
  // Background threads keep text but must not keep the dot green.
  assert.match(app, /The dot tracks THIS chat/);
  assert.match(app, /classList\.toggle\('online', Boolean\(currentRunning \|\| compacting\)\)/);
  // The activity pulse (rail + topbar toggle) follows the same rule.
  assert.match(app, /classList\.toggle\('has-activity', Boolean\(currentRunning\)\)/);
  assert.match(app, /classList\.toggle\('has-activity', running\)/);
  // Foreign item events must not arm a New Thread's running state.
  assert.match(app, /if \(eventThreadId && eventThreadId !== state\.threadId\) return;/);
});

test('slash command menu covers the CLI catalog and supports keyboard selection', () => {
  const css = fs.readFileSync(path.join(root, 'public/app.css'), 'utf8');
  assert.match(html, /id="command-menu"/);
  assert.match(html, /\/ for commands/);
  assert.match(app, /const WEBUI_COMMANDS/);
  assert.match(app, /name: 'compact'/);
  assert.match(app, /name: 'review'/);
  assert.match(app, /name: 'model'/);
  assert.match(app, /name: 'plugins'/);
  assert.match(app, /CLI_ONLY/);
  assert.match(app, /function showCommands/);
  assert.match(app, /function runCommand/);
  assert.match(server, /thread\/compact\/start/);
  assert.match(server, /review\/start/);
  assert.match(server, /thread\/name\/set/);
  assert.match(server, /thread\/fork/);
  assert.match(server, /thread\/archive/);
  assert.match(app, /ArrowDown/);
  assert.match(app, /command\.action\(\)/);
  assert.match(css, /\.command-menu/);
});

test('live activity panel renders supported progress without private reasoning text', () => {
  assert.match(html, /id="activity-rail"/);
  assert.match(app, /item\/reasoning\/summaryTextDelta/);
  assert.match(app, /turn\/plan\/updated/);
  assert.match(app, /item\/commandExecution\/outputDelta/);
  assert.match(app, /item\/fileChange\/patchUpdated/);
  assert.doesNotMatch(app, /method === 'item\/reasoning\/textDelta'/);
});

test('routine command, reasoning, and file activity never spam the chat transcript', () => {
  assert.match(app, /renderActivityItem\(item, false\)/);
  assert.match(app, /renderActivityItem\(item, true\)/);
  assert.doesNotMatch(app, /addEvent\(`Started \$\{type\}`\)/);
  assert.doesNotMatch(app, /addEvent\('Command completed'/);
  assert.match(app, /item\/agentMessage\/delta/);
  assert.match(app, /addMessage\('assistant'/);
});

test('live assistant items keep the same message boundaries as refreshed history', () => {
  assert.match(app, /streamingItemId/);
  assert.match(app, /itemId !== state\.streamingItemId/);
  assert.match(app, /finalizeStreamingMessage\(\)/);
  assert.match(app, /item\.id === state\.streamingItemId/);
});

test('commentary is grouped into one progress card instead of normal chat bubbles', () => {
  const css = fs.readFileSync(path.join(root, 'public/app.css'), 'utf8');
  assert.match(app, /phase === 'commentary'/);
  assert.match(app, /function addProgressUpdate/);
  assert.match(app, /Progress · \$\{state\.progressCount\}/);
  assert.match(app, /state\.streamingPhase !== 'commentary'/);
  assert.match(css, /\.progress-card/);
});

test('execution plans remain legible and survive history resyncs for the full turn', () => {
  const css = fs.readFileSync(path.join(root, 'public/app.css'), 'utf8');
  assert.match(html, /Execution plan/);
  assert.match(app, /currentPlan/);
  assert.match(app, /normalizePlanStatus/);
  assert.match(app, /resetActivity\(\{ preservePlan: true \}\)/);
  assert.match(app, /aria-current/);
  assert.match(css, /\.plan-step\.in-progress/);
  assert.match(css, /\.plan-step\.completed/);
  assert.doesNotMatch(css, /\.plan-step\.completed[^}]*text-decoration:\s*line-through/s);
});

test('the running banner opens the activity panel', () => {
  const css = fs.readFileSync(path.join(root, 'public/app.css'), 'utf8');
  assert.match(html, /<button class="running-banner hidden" id="running-banner"/);
  assert.match(html, /aria-controls="activity-rail"/);
  assert.match(app, /#running-banner'\)\?\.addEventListener\('click'/);
  assert.match(app, /banner\.setAttribute\('aria-expanded'/);
  assert.match(css, /\.running-banner \{[^}]*cursor: pointer/);
  assert.match(css, /\.running-chevron/);
  assert.match(css, /\.main-pane\.is-loading \.running-banner \{ display: none; \}/);
  assert.match(css, /\.workspace\.is-running \.conversation \{ padding-bottom: 84px; \}/);
});

test('mobile layout supports iPhone safe areas, dynamic viewport, and keyboard-safe controls', () => {
  const login = fs.readFileSync(path.join(root, 'public/login.html'), 'utf8');
  const css = fs.readFileSync(path.join(root, 'public/app.css'), 'utf8');
  const viewport = fs.readFileSync(path.join(root, 'public/viewport.js'), 'utf8');
  assert.match(html, /viewport-fit=cover/);
  assert.match(login, /viewport-fit=cover/);
  assert.match(css, /100dvh/);
  assert.match(css, /safe-area-inset-bottom/);
  assert.match(css, /-webkit-overflow-scrolling: touch/);
  assert.match(css, /\.composer textarea \{[^}]*font-size: 16px/);
  assert.match(css, /top: var\(--app-top, 0px\)/);
  assert.match(css, /overflow-anchor: none/);
  assert.match(viewport, /visualViewport/);
  assert.match(viewport, /offsetTop/);
  assert.match(viewport, /textEntryFocused \? Math\.round/);
  assert.match(viewport, /if \(textEntryFocused\) scheduleSync\(\)/);
  assert.doesNotMatch(app, /setProperty\('--app-top'/);
  assert.match(app, /function keepLatestVisibleWhileTyping/);
  assert.match(app, /visualViewport\?\.addEventListener\('resize', restoreLatest\)/);
});
