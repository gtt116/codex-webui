'use strict';

const $ = (selector) => document.querySelector(selector);
const $$ = (selector) => [...document.querySelectorAll(selector)];

async function request(url, options = {}) {
  const response = await fetch(url, {
    ...options,
    headers: { 'Content-Type': 'application/json', ...(options.headers || {}) },
  });
  const body = await response.json().catch(() => ({}));
  if (response.status === 401 && location.pathname !== '/login.html') location.href = '/login.html';
  if (!response.ok) throw new Error(body.error || `Request failed (${response.status})`);
  return body;
}

const loginForm = $('#login-form');
if (loginForm) {
  loginForm.addEventListener('submit', async (event) => {
    event.preventDefault();
    const button = loginForm.querySelector('button');
    const error = $('#login-error');
    button.disabled = true;
    error.textContent = '';
    try {
      await request('/api/login', { method: 'POST', body: JSON.stringify({ password: $('#password').value }) });
      location.href = '/';
    } catch (cause) {
      error.textContent = cause.message;
      $('#password').select();
    } finally {
      button.disabled = false;
    }
  });
}

if ($('#composer-form')) {
  const state = {
    threadId: null,
    navigationChosen: false,
    turnId: null,
    cwd: null,
    running: false,
    streamingNode: null,
    streamingItemId: null,
    streamingPhase: null,
    progressGroup: null,
    progressCount: 0,
    itemPhases: new Map(),
    pendingAssistantText: '',
    pendingApproval: null,
    pendingApprovals: new Map(),
    threads: [],
    activeThreadIds: new Set(),
    compactingThreads: new Set(),
    compactionTimers: new Map(),
    attachments: [],
    followOutput: true,
    scrollRestore: null,
    lastUserScrollAt: 0,
    jumpFocusNode: null,
    jumpFlashTimer: null,
    jumpScrollUntil: 0,
    threadScrollPositions: new Map(),
    activityEntries: new Map(),
    currentPlan: [],
    currentPlanExplanation: '',
    eventSource: null,
    historyFingerprint: '',
    resyncTimer: null,
    resyncInFlight: false,
    resyncPending: null,
    catchupTimers: [],
    lastEventAt: 0,
    lastPingAt: 0,
    olderByThread: new Map(),
    threadPrefetch: null,
    loadingOlder: false,
    sseConnectingSince: 0,
    awaitingTurn: false,
    stopArmTimer: null,
    fleetFilter: null,
    threadCache: new Map(),
    openToken: 0,
    stopArmedAt: 0,
    optimisticUsers: [],
    sessionTokens: 0,
    lastTurnTokens: 0,
    providerUsageLabel: '',
    accountRateLimits: null,
    prefs: null,
    amtStatus: null,
    reconnectEvents: [],
    threadQueue: [],
    projects: [],
    workspaces: [],
    workspaceChoice: null,
    gitWorktreeInfo: null,
    worktreeBranches: [],
    worktreeLoading: false,
    worktreeCreating: false,
    models: [],
    commandIndex: 0,
  };

  const PREFS_KEY = 'codex-webui-prefs-v1';
  const WORKSPACE_CHOICE_KEY = 'codex-webui-workspace-choice-v1';
  const DEFAULT_PREFS = {
    systemPrompt: '',
    systemPromptByWorkspace: {},
    autoScroll: true,
    autoActivity: true,
    density: 'comfortable',
    theme: 'auto',
    accent: 'green',
    amtToolsEnabled: false,
    model: '',
    permissionMode: '',
  };
  // Resolved once so the preference can follow live OS theme changes.
  const SYSTEM_THEME_QUERY = typeof window.matchMedia === 'function'
    ? window.matchMedia('(prefers-color-scheme: light)')
    : null;
  const THEME_COLORS = { dark: '#0b0c0e', light: '#f4f5f8' };
  // Manual /compact marks optimistically; drop the badge if the daemon never reports it.
  const COMPACTION_FALLBACK_MS = 10 * 60 * 1000;
  const CLI_ONLY = 'Available in the terminal CLI; its TUI flow is not exposed by app-server.';
  const WEBUI_COMMANDS = [
    { name: 'new', description: 'Start a new thread', action: () => newThread() },
    { name: 'clear', description: 'Start a fresh thread (WebUI equivalent)', action: () => newThread() },
    { name: 'compact', description: 'Compact this thread to free context', threadAction: 'compact' },
    { name: 'review', description: 'Review uncommitted working-tree changes', threadAction: 'review' },
    { name: 'rename', description: 'Rename the current thread', action: renameCurrentThread },
    { name: 'fork', description: 'Fork the current thread', action: forkCurrentThread },
    { name: 'archive', description: 'Archive the current thread', action: archiveCurrentThread },
    { name: 'copy', description: 'Copy the latest Codex reply', action: () => copyLastAssistant() },
    { name: 'mention', description: 'Open files and images to attach', action: () => openGallery() },
    { name: 'permissions', description: 'Change approval and sandbox permissions', action: () => openPrefsModal() },
    { name: 'status', description: 'Show session status and usage', action: showSessionStatus },
    { name: 'usage', description: 'Refresh and show account usage', action: showAccountUsage },
    { name: 'stop', description: 'Stop the active WebUI turn', action: () => interruptTurn() },
    { name: 'clean', description: 'Alias for /stop in the terminal CLI', action: () => interruptTurn() },
    { name: 'files', description: 'Open WebUI files and images', action: () => openGallery(), webui: true },
    { name: 'prefs', description: 'Open WebUI preferences', action: () => openPrefsModal(), webui: true },
    { name: 'export', description: 'Export this chat as Markdown', action: () => exportThreadMarkdown(), webui: true },
    { name: 'model', description: 'Choose the model for this thread', action: () => { const select = $('#composer-model'); select?.classList.remove('hidden'); select?.focus(); } },
    { name: 'fast', description: 'Toggle the Fast service tier', unavailable: CLI_ONLY },
    { name: 'personality', description: 'Choose a response personality', unavailable: CLI_ONLY },
    { name: 'plan', description: 'Switch the composer to plan mode', unavailable: CLI_ONLY },
    { name: 'goal', description: 'Set or manage a persistent task goal', unavailable: CLI_ONLY },
    { name: 'diff', description: 'Open the interactive Git diff viewer', unavailable: CLI_ONLY },
    { name: 'init', description: 'Generate an AGENTS.md scaffold', unavailable: CLI_ONLY },
    { name: 'mcp', description: 'Inspect configured MCP tools', unavailable: CLI_ONLY },
    { name: 'apps', description: 'Browse apps and insert an app mention', unavailable: CLI_ONLY },
    { name: 'plugins', description: 'Browse and manage plugins', unavailable: CLI_ONLY },
    { name: 'skills', description: 'Browse and select skills', unavailable: CLI_ONLY },
    { name: 'hooks', description: 'Inspect and manage lifecycle hooks', unavailable: CLI_ONLY },
    { name: 'memories', description: 'Configure memory behavior', unavailable: CLI_ONLY },
    { name: 'approve', description: 'Retry an auto-review denial', unavailable: CLI_ONLY },
    { name: 'agent', description: 'Switch active agent threads', unavailable: CLI_ONLY },
    { name: 'subagents', description: 'Alias for /agent', unavailable: CLI_ONLY },
    { name: 'side', description: 'Start an ephemeral side chat', unavailable: CLI_ONLY },
    { name: 'btw', description: 'Alias for /side', unavailable: CLI_ONLY },
    { name: 'resume', description: 'Resume a saved chat', unavailable: 'Use the WebUI thread list instead.' },
    { name: 'ide', description: 'Include current IDE context', unavailable: CLI_ONLY },
    { name: 'ps', description: 'Inspect background terminals', unavailable: CLI_ONLY },
    { name: 'experimental', description: 'Toggle experimental features', unavailable: CLI_ONLY },
    { name: 'import', description: 'Import Claude Code configuration', unavailable: CLI_ONLY },
    { name: 'feedback', description: 'Send diagnostics and feedback', unavailable: CLI_ONLY },
    { name: 'debug-config', description: 'Inspect effective configuration layers', unavailable: CLI_ONLY },
    { name: 'logout', description: 'Sign out of Codex credentials', unavailable: 'Use the terminal CLI; WebUI Sign out only closes this browser session.' },
    { name: 'delete', description: 'Permanently delete the current session', unavailable: 'Not exposed in WebUI because deletion is permanent.' },
    { name: 'quit', description: 'Exit the terminal CLI', unavailable: 'Not applicable to a browser tab.' },
    { name: 'exit', description: 'Alias for /quit', unavailable: 'Not applicable to a browser tab.' },
    { name: 'app', description: 'Continue in the desktop app', unavailable: CLI_ONLY },
    { name: 'raw', description: 'Toggle raw terminal scrollback', unavailable: CLI_ONLY },
    { name: 'vim', description: 'Toggle terminal composer Vim mode', unavailable: CLI_ONLY },
    { name: 'keymap', description: 'Remap terminal shortcuts', unavailable: CLI_ONLY },
    { name: 'statusline', description: 'Configure terminal status-line fields', unavailable: CLI_ONLY },
    { name: 'title', description: 'Configure the terminal title', unavailable: CLI_ONLY },
    { name: 'theme', description: 'Choose a terminal syntax theme', unavailable: CLI_ONLY },
    { name: 'pets', description: 'Choose a terminal pet', unavailable: CLI_ONLY },
    { name: 'pet', description: 'Alias for /pets', unavailable: CLI_ONLY },
    { name: 'setup-default-sandbox', description: 'Set up the Windows elevated sandbox', unavailable: CLI_ONLY },
    { name: 'sandbox-add-read-dir', description: 'Grant Windows sandbox read access', unavailable: CLI_ONLY },
  ];

  async function runThreadAction(action, body = {}) {
    if (!state.threadId) throw new Error('Open or start a thread first');
    return request(`/api/threads/${encodeURIComponent(state.threadId)}/commands/${action}`, {
      method: 'POST',
      body: JSON.stringify(body),
    });
  }

  async function renameCurrentThread() {
    if (!state.threadId) throw new Error('Open or start a thread first');
    const current = $('#thread-title').textContent === 'New thread' ? '' : $('#thread-title').textContent;
    const name = window.prompt('Rename this thread', current);
    if (name == null) return;
    await runThreadAction('rename', { name });
    $('#thread-title').textContent = name.trim();
    await loadThreads();
  }

  async function forkCurrentThread() {
    const result = await runThreadAction('fork');
    const id = result.thread?.id || result.threadId;
    await loadThreads();
    if (id) await openThread(id);
    toast('Thread forked');
  }

  async function archiveCurrentThread() {
    if (!window.confirm('Archive this thread? You can restore it with the Codex CLI.')) return;
    await runThreadAction('archive');
    newThread();
    await loadThreads();
    toast('Thread archived');
  }

  function showSessionStatus() {
    const mode = $('#permission-pill')?.textContent || '—';
    const tokens = state.sessionTokens ? `Chat · ${formatTokens(state.sessionTokens)} tokens` : 'Chat · —';
    const provider = state.providerUsageLabel ? `Model · ${state.providerUsageLabel}` : 'Model · session only';
    toast(`${state.running ? 'Working' : 'Ready'} · ${mode} · ${tokens} · ${provider}`);
  }

  async function showAccountUsage() {
    await refreshAccountRateLimits();
    showSessionStatus();
  }

  function hideCommands() {
    $('#command-menu').classList.add('hidden');
    $('#command-menu').replaceChildren();
    state.commandIndex = 0;
  }

  async function runCommand(command) {
    const input = $('#message');
    input.value = '';
    input.style.height = '';
    saveDraft();
    hideCommands();
    if (command.unavailable) {
      toast(command.unavailable, 'error');
      return;
    }
    try {
      if (command.threadAction) {
        await runThreadAction(command.threadAction);
        if (command.threadAction === 'compact') setCompacting(state.threadId, true);
        toast(command.threadAction === 'compact' ? 'Compaction started' : 'Review started');
      } else {
        await command.action();
      }
    } catch (error) {
      toast(error.message, 'error');
    }
  }

  function showCommands(filter = '') {
    const needle = filter.replace(/^\//, '').toLowerCase();
    const matches = WEBUI_COMMANDS
      .filter((command) => (!command.available || command.available())
        && (!needle || command.name.includes(needle) || command.description.toLowerCase().includes(needle)));
    const menu = $('#command-menu');
    menu.replaceChildren();
    if (!matches.length) return menu.classList.add('hidden');
    menu.classList.remove('hidden');
    state.commandIndex = 0;
    matches.forEach((command, index) => {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = `command-item${index === 0 ? ' active' : ''}${command.unavailable ? ' unavailable' : ''}`;
      button.dataset.name = command.name;
      const name = document.createElement('strong');
      name.textContent = `/${command.name}`;
      const description = document.createElement('span');
      description.textContent = `${command.description}${command.unavailable ? ' · CLI only' : ''}`;
      button.append(name, description);
      button.addEventListener('mousedown', (event) => {
        event.preventDefault();
        runCommand(command);
      });
      menu.append(button);
    });
  }

  function loadPrefs() {
    let stored = {};
    try { stored = JSON.parse(localStorage.getItem(PREFS_KEY) || '{}') || {}; }
    catch { stored = {}; }
    // v1 defaulted to 'moderate', which silently overrode codex configs that run
    // with full access. Reset that legacy default once to "follow config".
    let migrated = false;
    if (stored.permissionMode === 'moderate' && stored.permissionMigrated !== true) {
      stored.permissionMode = '';
      stored.permissionMigrated = true;
      migrated = true;
    }
    state.prefs = {
      ...DEFAULT_PREFS,
      ...stored,
      systemPromptByWorkspace: {
        ...DEFAULT_PREFS.systemPromptByWorkspace,
        ...(stored.systemPromptByWorkspace || {}),
      },
    };
    if (migrated) localStorage.setItem(PREFS_KEY, JSON.stringify(state.prefs));
    return state.prefs;
  }

  function savePrefs(partial = {}) {
    state.prefs = { ...loadPrefs(), ...partial };
    localStorage.setItem(PREFS_KEY, JSON.stringify(state.prefs));
    applyPrefsToUi();
    return state.prefs;
  }

  function queuedLabel(submission) {
    const items = Array.isArray(submission?.input) ? submission.input : [];
    const text = items
      .filter((item) => typeof item?.text === 'string' && item.text.trim())
      .map((item) => item.text.trim())
      .join(' ')
      .slice(0, 160);
    const files = items.filter((item) => item?.type === 'localImage').length;
    if (text && files) return `${text} (+${files} attachment${files > 1 ? 's' : ''})`;
    if (text) return text;
    if (files) return `${files} attachment${files > 1 ? 's' : ''}`;
    return 'Queued message';
  }

  async function refreshThreadQueue() {
    const threadId = state.threadId;
    if (!threadId) {
      state.threadQueue = [];
      renderMessageQueue();
      return;
    }
    try {
      const result = await request(`/api/threads/${encodeURIComponent(threadId)}/queue`);
      if (state.threadId !== threadId) return; // a thread switch superseded this fetch
      state.threadQueue = Array.isArray(result?.data) ? result.data : [];
    } catch {
      if (state.threadId !== threadId) return;
      state.threadQueue = [];
    }
    renderMessageQueue();
  }

  function renderMessageQueue() {
    const wrap = $('#message-queue');
    if (!wrap) return;
    wrap.replaceChildren();
    wrap.classList.toggle('hidden', !state.threadQueue.length);
    for (const item of state.threadQueue) {
      const row = document.createElement('div'); row.className = 'queued-message';
      const label = document.createElement('span'); label.textContent = queuedLabel(item);
      const steer = document.createElement('button');
      steer.type = 'button'; steer.className = 'queued-steer'; steer.textContent = '↥ Steer';
      steer.title = 'Send into the running turn instead of waiting';
      steer.hidden = !state.running;
      steer.addEventListener('click', async () => {
        if (!state.turnId) return toast('No active turn to steer', 'error');
        try {
          await request(`/api/threads/${encodeURIComponent(state.threadId)}/queue/${encodeURIComponent(item.id)}/steer`, {
            method: 'POST',
            body: JSON.stringify({ turnId: state.turnId }),
          });
          // The queue row is about to vanish and the running turn may not
          // resync for a while: show the steered input immediately. The
          // optimistic-user machinery dedupes it once disk history catches up.
          const text = extractText(item.input).trim();
          const images = extractImages(item.input);
          if (text || images.length) {
            state.optimisticUsers.push({ id: item.id, text, attachments: [] });
            addMessage('user', text, false, images);
            state.followOutput = (state.prefs || loadPrefs()).autoScroll !== false;
            scrollToLatest();
          }
        } catch (error) {
          toast(error.message, 'error');
        }
        await refreshThreadQueue();
      });
      const remove = document.createElement('button'); remove.type = 'button'; remove.className = 'queued-remove'; remove.textContent = '×'; remove.title = 'Remove queued message';
      remove.addEventListener('click', async () => {
        try {
          await request(`/api/threads/${encodeURIComponent(state.threadId)}/queue/${encodeURIComponent(item.id)}`, { method: 'DELETE' });
        } catch (error) {
          toast(error.message, 'error');
        }
        await refreshThreadQueue();
      });
      row.append(label, steer, remove); wrap.append(row);
    }
  }

  async function queueSubmission({ text, attachments }) {
    const threadId = state.threadId;
    const restore = () => {
      $('#message').value = text || '';
      $('#message').dispatchEvent(new Event('input'));
      if (attachments?.length) {
        state.attachments = attachments;
        renderAttachments();
      }
      saveDraft();
    };
    if (!threadId) {
      toast('Open a thread before queueing', 'error');
      restore();
      return;
    }
    // A queued submission is no longer a draft. Clear it before the request so
    // switching threads cannot race the response and resurrect the text.
    clearDraft();
    try {
      await request(`/api/threads/${encodeURIComponent(threadId)}/queue`, {
        method: 'POST',
        body: JSON.stringify({
          text: text || '',
          attachments: (attachments || []).map(({ name, path, mimeType }) => ({ name, path, mimeType })),
        }),
      });
      if (state.threadId !== threadId) return;
      clearAttachments();
      await refreshThreadQueue();
    } catch (error) {
      toast(error.message, 'error');
      if (state.threadId === threadId) restore();
      else {
        try { localStorage.setItem(draftKey(threadId), text || ''); } catch { /* ignore */ }
      }
    }
  }

  async function migrateLegacyQueue() {
    // One-time move of the old browser-side queue into the Codex queue.
    let legacy;
    try { legacy = JSON.parse(localStorage.getItem('codex-webui-message-queue-v1') || '[]') || []; }
    catch { legacy = []; }
    if (!legacy.length) return;
    localStorage.removeItem('codex-webui-message-queue-v1');
    let migrated = 0;
    for (const item of legacy) {
      if (!item?.threadId) continue;
      try {
        await request(`/api/threads/${encodeURIComponent(item.threadId)}/queue`, {
          method: 'POST',
          body: JSON.stringify({
            text: item.text || '',
            attachments: (item.attachments || []).map(({ name, path, mimeType }) => ({ name, path, mimeType })),
          }),
        });
        migrated += 1;
      } catch { /* the thread is gone or rejected the item: drop it */ }
    }
    if (migrated) {
      toast(`Moved ${migrated} queued message${migrated > 1 ? 's' : ''} to the Codex queue`);
      if (legacy.some((item) => item.threadId === state.threadId)) await refreshThreadQueue();
    }
  }

  function workspaceSystemPrompt() {
    const prefs = state.prefs || loadPrefs();
    const cwd = state.cwd || '';
    if (cwd && prefs.systemPromptByWorkspace && prefs.systemPromptByWorkspace[cwd] != null) {
      return prefs.systemPromptByWorkspace[cwd];
    }
    return prefs.systemPrompt || '';
  }

  function setWorkspaceSystemPrompt(text) {
    const prefs = loadPrefs();
    const cwd = state.cwd || '';
    const map = { ...(prefs.systemPromptByWorkspace || {}) };
    if (cwd) map[cwd] = text;
    savePrefs({ systemPrompt: text, systemPromptByWorkspace: map });
  }

  function systemTheme() {
    return SYSTEM_THEME_QUERY?.matches ? 'light' : 'dark';
  }

  function resolvedTheme(theme) {
    return theme === 'auto' ? systemTheme() : (theme === 'light' ? 'light' : 'dark');
  }

  // Stored preference may be 'auto'; the body always carries a concrete theme
  // so the CSS/accent rules and Mermaid keep working unchanged.
  function applyTheme(theme) {
    const resolved = resolvedTheme(theme);
    document.body.dataset.theme = resolved;
    document.documentElement.dataset.theme = resolved;
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute('content', THEME_COLORS[resolved]);
    refreshMermaidTheme();
  }

  SYSTEM_THEME_QUERY?.addEventListener?.('change', () => {
    if ((state.prefs || loadPrefs()).theme === 'auto') applyTheme('auto');
  });

  function applyPrefsToUi() {
    const prefs = state.prefs || loadPrefs();
    applyTheme(prefs.theme);
    document.body.dataset.accent = ['green', 'blue', 'purple', 'gold'].includes(prefs.accent) ? prefs.accent : 'green';
    document.body.dataset.density = prefs.density === 'compact' ? 'compact' : 'comfortable';
    state.followOutput = prefs.autoScroll !== false;
    if ($('#pref-system-prompt')) $('#pref-system-prompt').value = workspaceSystemPrompt();
    if ($('#pref-auto-scroll')) $('#pref-auto-scroll').checked = prefs.autoScroll !== false;
    if ($('#pref-auto-activity')) $('#pref-auto-activity').checked = prefs.autoActivity !== false;
    if ($('#pref-density')) $('#pref-density').value = prefs.density || 'comfortable';
    if ($('#pref-theme')) $('#pref-theme').value = prefs.theme || 'auto';
    if ($('#pref-accent')) $('#pref-accent').value = prefs.accent || 'green';
    if ($('#pref-amt-tools-enabled')) $('#pref-amt-tools-enabled').checked = Boolean(prefs.amtToolsEnabled);
    if ($('#pref-permission-mode')) $('#pref-permission-mode').value = prefs.permissionMode || '';
    const labels = { '': 'Default', restrictive: 'Restrictive', moderate: 'Moderate', yolo: 'YOLO' };
    if ($('#permission-pill')) $('#permission-pill').textContent = labels[prefs.permissionMode] || labels[''];
    if ($('#permission-note')) $('#permission-note').textContent = `${labels[prefs.permissionMode] || labels['']} permissions`;
  }

  function formatTokens(n) {
    const num = Number(n) || 0;
    if (num >= 1_000_000) return `${(num / 1_000_000).toFixed(2)}M`;
    if (num >= 10_000) return `${Math.round(num / 1000)}k`;
    if (num >= 1000) return `${(num / 1000).toFixed(1)}k`;
    return String(num);
  }

  function windowLabel(window) {
    const mins = Number(window?.windowDurationMins);
    if (!Number.isFinite(mins) || mins <= 0) return 'limit';
    if (mins >= 10080 - 120) return 'week';
    if (mins >= 1440 - 30) return 'day';
    if (mins >= 300 - 15) return '5h';
    if (mins >= 60) return `${Math.round(mins / 60)}h`;
    return `${mins}m`;
  }

  function formatResetAt(resetsAt) {
    if (resetsAt == null) return '';
    let ms = Number(resetsAt);
    if (!Number.isFinite(ms)) return '';
    // Unix seconds vs milliseconds
    if (ms < 1e12) ms *= 1000;
    const d = new Date(ms);
    if (Number.isNaN(d.getTime())) return '';
    return d.toLocaleString(undefined, {
      weekday: 'short',
      month: 'short',
      day: 'numeric',
      hour: 'numeric',
      minute: '2-digit',
    });
  }

  function formatRateWindow(window) {
    if (!window || window.usedPercent == null) return null;
    const used = Math.max(0, Math.min(100, Number(window.usedPercent) || 0));
    const left = Math.max(0, 100 - used);
    const label = windowLabel(window);
    return `${left}% ${label} left`;
  }

  function applyAccountRateLimits(payload) {
    if (!payload || typeof payload !== 'object') return;
    // Full read response or sparse update with rateLimits / primary/secondary
    const snap = payload.rateLimits || payload;
    state.accountRateLimits = {
      ...(state.accountRateLimits || {}),
      ...snap,
      primary: snap.primary ?? state.accountRateLimits?.primary ?? null,
      secondary: snap.secondary ?? state.accountRateLimits?.secondary ?? null,
      credits: snap.credits ?? state.accountRateLimits?.credits ?? null,
      planType: snap.planType ?? state.accountRateLimits?.planType ?? null,
      limitName: snap.limitName ?? state.accountRateLimits?.limitName ?? null,
    };
    const bits = [];
    const primary = formatRateWindow(state.accountRateLimits.primary);
    const secondary = formatRateWindow(state.accountRateLimits.secondary);
    if (primary) bits.push(primary);
    if (secondary) bits.push(secondary);
    const credits = state.accountRateLimits.credits;
    if (credits?.unlimited) bits.push('unlimited credits');
    else if (credits?.balance != null && credits.balance !== '') bits.push(`${credits.balance} cr`);
    if (bits.length) {
      state.providerUsageLabel = bits.join(' · ');
    }
  }

  async function refreshAccountRateLimits() {
    try {
      const result = await request('/api/account/rate-limits');
      if (result?.ok === false) return null;
      applyAccountRateLimits(result);
      return result;
    } catch (error) {
      // Not always available (logged out of ChatGPT, older codex, etc.)
      console.warn('rate limits', error.message);
      return null;
    }
  }


  function noteTokenUsage(usage, { cumulative = false } = {}) {
    if (!usage || typeof usage !== 'object') return;
    const nested = usage.total || usage;
    const total = Number(
      nested.totalTokens || nested.total_tokens || usage.totalTokens || usage.total_tokens || usage.used || 0
    );
    const input = Number(nested.inputTokens || nested.input_tokens || 0);
    const output = Number(nested.outputTokens || nested.output_tokens || 0);
    let amount = total;
    if (!amount && (input || output)) amount = input + output;
    if (amount) {
      if (cumulative) state.sessionTokens = Math.max(state.sessionTokens, amount);
      else if (amount !== state.lastTurnTokens || state.sessionTokens === 0) {
        state.lastTurnTokens = amount;
        state.sessionTokens += amount;
      }
    }
    // Don't overwrite account weekly limits with sparse token fields.
    if ($('#token-usage')) $('#token-usage').textContent = `${formatTokens(state.sessionTokens)} this chat`;
  }

  function resetSessionUsage() {
    state.sessionTokens = 0;
    state.lastTurnTokens = 0;
    // Keep accountRateLimits / providerUsageLabel — those are account-level.
    if ($('#token-usage')) $('#token-usage').textContent = '';
  }

  function activityTime() {
    return new Date().toLocaleTimeString([], { hour: 'numeric', minute: '2-digit', second: '2-digit' });
  }

  function resetPlan() {
    state.currentPlan = [];
    state.currentPlanExplanation = '';
    $('#plan-panel').classList.add('hidden');
    $('#plan-list').replaceChildren();
    $('#plan-explanation').textContent = '';
  }

  function resetActivity({ preservePlan = true } = {}) {
    state.activityEntries.clear();
    $('#activity-feed').replaceChildren();
    const empty = document.createElement('p');
    empty.className = 'activity-empty';
    empty.textContent = 'Activity will appear here as Codex reasons, uses tools, edits files, and runs checks.';
    $('#activity-feed').append(empty);
    if (!preservePlan) resetPlan();
    $('#token-usage').textContent = '';
  }

  function ensureActivityEntry(id, title, kind = '') {
    const key = id || `${kind}-${Date.now()}-${Math.random()}`;
    let entry = state.activityEntries.get(key);
    if (entry) return entry;
    $('#activity-feed .activity-empty')?.remove();
    const node = document.createElement('article');
    node.className = `activity-entry ${kind} running`;
    const header = document.createElement('header');
    const heading = document.createElement('strong');
    heading.textContent = title;
    const time = document.createElement('time');
    time.textContent = activityTime();
    const detail = document.createElement(kind === 'reasoning' ? 'p' : 'pre');
    header.append(heading, time);
    node.append(header, detail);
    $('#activity-feed').append(node);
    entry = { node, heading, detail };
    state.activityEntries.set(key, entry);
    $('#activity-feed').scrollTop = $('#activity-feed').scrollHeight;
    return entry;
  }

  function runningStatusLine(title, detail) {
    const heading = String(title || '').replace(/\s+/g, ' ').trim();
    const line = String(detail || '').replace(/\s+/g, ' ').trim();
    if (!line) return heading || 'Codex is working…';
    return line.length > 120 ? `${heading} · …${line.slice(-118)}` : `${heading} · ${line}`;
  }

  function updateActivity(id, { title, detail, append, kind = '', status = 'running' }) {
    const entry = ensureActivityEntry(id, title || 'Working', kind);
    if (title) entry.heading.textContent = title;
    if (detail !== undefined) entry.detail.textContent = String(detail).slice(-12000);
    if (append) entry.detail.textContent = `${entry.detail.textContent}${append}`.slice(-12000);
    entry.node.classList.remove('running', 'done', 'error');
    entry.node.classList.add(status);
    $('#activity-feed').scrollTop = $('#activity-feed').scrollHeight;
    // The banner mirrors the most recent activity: that is what Codex is doing.
    $('#running-status').textContent = runningStatusLine(entry.heading.textContent, entry.detail.textContent);
  }

  function normalizePlanStatus(status) {
    const value = String(status || 'pending').toLowerCase().replace(/[_\s-]/g, '');
    if (['completed', 'complete', 'done'].includes(value)) return 'completed';
    if (['inprogress', 'active', 'current', 'running'].includes(value)) return 'in-progress';
    return 'pending';
  }

  function renderPlan(plan = [], explanation = '') {
    if (!plan.length) return;
    state.currentPlan = plan.map((item) => ({ ...item }));
    state.currentPlanExplanation = explanation || state.currentPlanExplanation || '';
    $('#plan-panel').classList.remove('hidden');
    const normalized = plan.map((item) => normalizePlanStatus(item.status));
    const complete = normalized.filter((status) => status === 'completed').length;
    const currentIndex = normalized.indexOf('in-progress');
    $('#plan-explanation').textContent = explanation || (currentIndex >= 0
      ? `${complete} of ${plan.length} complete · Step ${currentIndex + 1} is active`
      : `${complete} of ${plan.length} complete`);
    const list = $('#plan-list');
    list.replaceChildren();
    for (const [index, item] of plan.entries()) {
      const status = normalized[index];
      const row = document.createElement('li');
      row.className = `plan-step ${status}`;
      row.setAttribute('aria-current', status === 'in-progress' ? 'step' : 'false');
      const marker = document.createElement('span');
      marker.className = 'plan-marker';
      marker.textContent = status === 'completed' ? '✓' : status === 'in-progress' ? '→' : '○';
      const copy = document.createElement('span');
      copy.className = 'plan-copy';
      const text = document.createElement('strong');
      text.textContent = item.step || item.content || item.title || `Step ${index + 1}`;
      const label = document.createElement('small');
      label.textContent = status === 'completed' ? 'Done' : status === 'in-progress' ? 'Now' : 'Next';
      copy.append(text, label);
      row.append(marker, copy);
      list.append(row);
    }
  }

  function describeChanges(changes = []) {
    return changes.map((change) => {
      const file = change.path || change.filePath || change.file || 'file';
      const action = change.type || change.kind || 'updated';
      return `${action}: ${file}`;
    }).join('\n');
  }

  function renderActivityItem(item, completed = false) {
    if (!item?.id) return;
    const status = completed ? (item.status === 'failed' ? 'error' : 'done') : 'running';
    if (item.type === 'reasoning') {
      updateActivity(item.id, { title: 'Reasoning summary', detail: (item.summary || []).join('\n'), kind: 'reasoning', status });
    } else if (item.type === 'plan') {
      updateActivity(item.id, { title: 'Planning work', detail: item.text || '', kind: 'reasoning', status });
    } else if (item.type === 'commandExecution') {
      updateActivity(item.id, { title: item.command || 'Running command', detail: item.aggregatedOutput || '', status });
    } else if (item.type === 'fileChange') {
      updateActivity(item.id, { title: 'Editing files', detail: describeChanges(item.changes), status });
    } else if (item.type === 'mcpToolCall') {
      updateActivity(item.id, { title: `${item.server || 'MCP'} · ${item.tool || 'tool'}`, detail: JSON.stringify(item.arguments || {}, null, 2), status });
    } else if (item.type === 'webSearch') {
      updateActivity(item.id, { title: 'Searching the web', detail: item.query || '', status });
    } else if (item.type === 'contextCompaction') {
      updateActivity(item.id, { title: 'Compacting context', detail: 'Summarizing the conversation to free context.', kind: 'reasoning', status });
    } else if (!['agentMessage', 'userMessage'].includes(item.type)) {
      updateActivity(item.id, { title: String(item.type || 'Working').replace(/([a-z])([A-Z])/g, '$1 $2'), detail: '', status });
    }
  }

  function renderActivityHistory(thread) {
    resetActivity({ preservePlan: true });
    const latestTurn = (thread.turns || []).at(-1);
    if (!latestTurn) return;
    for (const item of latestTurn.items || []) renderActivityItem(item, item.status !== 'inProgress');
  }

  function nearConversationBottom() {
    const conversation = $('#conversation');
    return conversation.scrollHeight - conversation.scrollTop - conversation.clientHeight < 100;
  }

  // Follow-mode tolerates ~100px, but a saved reading position must be exact:
  // being 60px from the end is a normal place to stop reading, not "bottom".
  function atConversationBottom(tolerance = 2) {
    const conversation = $('#conversation');
    return conversation.scrollHeight - conversation.scrollTop - conversation.clientHeight <= tolerance;
  }

  function rememberThreadScroll(threadId = state.threadId) {
    if (!threadId) return;
    const conversation = $('#conversation');
    if (!conversation) return;
    state.threadScrollPositions.set(threadId, {
      top: conversation.scrollTop,
      atBottom: atConversationBottom(),
    });
  }

  function updateJumpButton() {
    $('#jump-latest').classList.toggle('hidden', nearConversationBottom() || $('#conversation').classList.contains('hidden'));
    scheduleJumpUserUpdate();
  }

  // Quick navigation between user messages. Anchors are index-based, never
  // node-based: renderHistory rebuilds the DOM, pagination prepends nodes,
  // and streaming appends nodes.
  function userMessageAnchors() {
    return [...$('#conversation').querySelectorAll('article.message.user')];
  }

  function currentUserMessageIndex(anchors) {
    // getBoundingClientRect, not offsetTop: the scroll container is not the
    // offsetParent of the message nodes.
    const conversation = $('#conversation');
    const viewTop = conversation.getBoundingClientRect().top;
    let index = anchors.length - 1;
    for (let i = 0; i < anchors.length; i += 1) {
      if (anchors[i].getBoundingClientRect().bottom > viewTop + 1) {
        index = i;
        break;
      }
    }
    // After a jump the focused message is the anchor for the next step, even
    // while its smooth scroll is still in flight; a manual scroll away from it
    // falls back to the first visible message.
    const focus = state.jumpFocusNode;
    if (!focus?.isConnected) return index;
    const focusIndex = anchors.indexOf(focus);
    if (focusIndex < 0) return index;
    if (Date.now() < state.jumpScrollUntil) return focusIndex;
    const rect = focus.getBoundingClientRect();
    const viewBottom = viewTop + conversation.clientHeight;
    if (rect.bottom > viewTop && rect.top < viewBottom) return focusIndex;
    return index;
  }

  function updateJumpUserButtons() {
    const conversation = $('#conversation');
    const group = $('#jump-user-group');
    if (!group) return;
    const anchors = userMessageAnchors();
    const usable = Boolean(conversation) && !conversation.classList.contains('hidden') && anchors.length >= 2;
    group.classList.toggle('hidden', !usable);
    if (!usable) return;
    const index = currentUserMessageIndex(anchors);
    const hasOlder = Boolean(olderEntry().cursor);
    // Disable instead of hide: hiding reshuffles the vertical stack at the
    // boundaries, so a muscle-memory tap lands on the opposite button.
    $('#jump-user-prev').disabled = index <= 0 && !hasOlder;
    $('#jump-user-next').disabled = index >= anchors.length - 1;
  }

  let jumpUserFrame = 0;
  function scheduleJumpUserUpdate() {
    if (jumpUserFrame) return;
    jumpUserFrame = requestAnimationFrame(() => {
      jumpUserFrame = 0;
      updateJumpUserButtons();
    });
  }

  function flashUserMessage(node) {
    clearTimeout(state.jumpFlashTimer);
    for (const stale of document.querySelectorAll('.message.jump-flash')) stale.classList.remove('jump-flash');
    state.jumpFocusNode = node;
    node.classList.add('jump-flash');
    state.jumpFlashTimer = setTimeout(() => node.classList.remove('jump-flash'), 1200);
  }

  async function jumpUserMessage(direction) {
    const conversation = $('#conversation');
    if (!conversation || conversation.classList.contains('hidden')) return;
    let anchors = userMessageAnchors();
    if (anchors.length < 2) return;
    let index = currentUserMessageIndex(anchors);
    let target = index + direction;
    let guard = 0;
    while (target < 0 && guard < 30) {
      // The previous user message can still live in an unpaginated older page
      // (auto-load only fires within 600px of the top).
      guard += 1;
      const loaded = await loadOlderTurns().catch(() => false);
      if (!loaded) break;
      anchors = userMessageAnchors();
      index = currentUserMessageIndex(anchors);
      target = index + direction;
    }
    if (target < 0 || target >= anchors.length || target === index) return;
    const node = anchors[target];
    flashUserMessage(node);
    state.jumpScrollUntil = Date.now() + 600;
    node.scrollIntoView({ block: 'center', behavior: 'smooth' });
    scheduleJumpUserUpdate();
  }

  function scrollToLatest(behavior = 'auto') {
    state.followOutput = true;
    requestAnimationFrame(() => {
      const conversation = $('#conversation');
      conversation.scrollTo({ top: conversation.scrollHeight, behavior });
      requestAnimationFrame(updateJumpButton);
    });
  }

  function keepLatestVisibleWhileTyping() {
    const input = $('#message');
    let followDuringKeyboard = false;
    const restoreLatest = () => {
      // iOS PWA fires visualViewport resize/scroll while a switched-in thread
      // is still settling; the typing pin must not yank that restore to bottom.
      if (state.scrollRestore) return;
      // Pin only while the reader is actually at the bottom: a reading
      // position above the latest output must survive keyboard events.
      if (document.activeElement === input && followDuringKeyboard && nearConversationBottom()) scrollToLatest();
    };
    input.addEventListener('pointerdown', () => {
      followDuringKeyboard = state.followOutput || nearConversationBottom();
    }, { passive: true });
    input.addEventListener('focus', () => {
      followDuringKeyboard = followDuringKeyboard || state.followOutput || nearConversationBottom();
      restoreLatest();
      setTimeout(restoreLatest, 150);
      setTimeout(restoreLatest, 350);
    });
    input.addEventListener('blur', () => {
      followDuringKeyboard = false;
    });
    window.visualViewport?.addEventListener('resize', restoreLatest);
    window.visualViewport?.addEventListener('scroll', restoreLatest);
  }

  keepLatestVisibleWhileTyping();

  function toast(message, type = '') {
    const node = document.createElement('div');
    node.className = `toast ${type}`;
    node.textContent = message;
    $('#toasts').append(node);
    // Errors sit right above the composer, stay longer, and ping so they are
    // not missed.
    if (type === 'error') {
      playErrorSound();
      try { navigator.vibrate?.([60]); } catch { /* unsupported */ }
      setTimeout(() => node.remove(), 8000);
    } else {
      setTimeout(() => node.remove(), 5000);
    }
  }

  const notifiedTurns = new Set();
  let notifyAudio = null;

  // Browsers only allow audio after a user gesture; arm the context on the
  // first interaction and reuse it for later notifications.
  function unlockNotifyAudio() {
    if (notifyAudio) {
      if (notifyAudio.state === 'suspended') notifyAudio.resume().catch(() => {});
      return;
    }
    const AudioCtor = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtor) return;
    try {
      notifyAudio = new AudioCtor();
    } catch {
      notifyAudio = null;
      return;
    }
    if (notifyAudio.state === 'suspended') notifyAudio.resume().catch(() => {});
  }

  function playNotifySound() {
    if (!notifyAudio) unlockNotifyAudio();
    if (!notifyAudio) return;
    if (notifyAudio.state === 'suspended') notifyAudio.resume().catch(() => {});
    try {
      const now = notifyAudio.currentTime;
      [880, 1174.66].forEach((frequency, index) => {
        const osc = notifyAudio.createOscillator();
        const gain = notifyAudio.createGain();
        const start = now + index * 0.12;
        osc.type = 'sine';
        osc.frequency.value = frequency;
        gain.gain.setValueAtTime(0.0001, start);
        gain.gain.exponentialRampToValueAtTime(0.18, start + 0.02);
        gain.gain.exponentialRampToValueAtTime(0.0001, start + 0.3);
        osc.connect(gain).connect(notifyAudio.destination);
        osc.start(start);
        osc.stop(start + 0.32);
      });
    } catch {
      // Sound is best effort; a blocked audio context must not break the notice.
    }
  }

  function playErrorSound() {
    if (!notifyAudio) unlockNotifyAudio();
    if (!notifyAudio) return;
    if (notifyAudio.state === 'suspended') notifyAudio.resume().catch(() => {});
    try {
      const now = notifyAudio.currentTime;
      [392, 311].forEach((frequency, index) => {
        const osc = notifyAudio.createOscillator();
        const gain = notifyAudio.createGain();
        const start = now + index * 0.13;
        osc.type = 'triangle';
        osc.frequency.value = frequency;
        gain.gain.setValueAtTime(0.0001, start);
        gain.gain.exponentialRampToValueAtTime(0.2, start + 0.02);
        gain.gain.exponentialRampToValueAtTime(0.0001, start + 0.26);
        osc.connect(gain).connect(notifyAudio.destination);
        osc.start(start);
        osc.stop(start + 0.28);
      });
    } catch {
      // Sound is best effort.
    }
  }

  function pulseNotify() {
    playNotifySound();
    try {
      navigator.vibrate?.([90, 50, 90]);
    } catch {
      // Vibration is unsupported on most desktop browsers.
    }
  }

  // In-app notice when a background thread finishes a turn.
  function notifyThreadFinished(threadId, params = {}) {
    const turnId = params.turn?.id || params.turnId || '';
    const key = threadId + ':' + turnId;
    if (notifiedTurns.has(key)) return;
    notifiedTurns.add(key);
    if (notifiedTurns.size > 200) notifiedTurns.delete(notifiedTurns.values().next().value);
    const listed = state.threads.find((thread) => thread.id === threadId);
    const title = listed ? threadTitle(listed) : 'Background thread';
    const node = document.createElement('button');
    node.type = 'button';
    node.className = 'toast thread-notice';
    node.title = 'Open thread';
    const heading = document.createElement('strong');
    heading.textContent = 'Task finished';
    const name = document.createElement('span');
    name.textContent = title;
    node.append(heading, name);
    node.addEventListener('click', () => {
      node.remove();
      openThread(threadId, { forceLatest: true });
    });
    $('#toasts').append(node);
    pulseNotify();
    const notices = $$('#toasts .thread-notice');
    while (notices.length > 4) notices.shift().remove();
    setTimeout(() => node.remove(), 12000);
  }

  // Network switches can leave an OPEN EventSource pointing at a dead socket.
  // Server pings make that visible; this watchdog also recovers from CLOSED or
  // stuck CONNECTING streams and from the browser going offline.
  function startConnectionWatchdog() {
    setInterval(() => {
      if (document.visibilityState !== 'visible') return;
      if (!navigator.onLine) {
        setConnected(false, 'Offline');
        return;
      }
      const source = state.eventSource;
      if (!source || source.readyState === EventSource.CLOSED) {
        setConnected(false, 'Reconnecting?');
        connectEvents();
        return;
      }
      if (source.readyState === EventSource.CONNECTING) {
        state.sseConnectingSince = state.sseConnectingSince || Date.now();
        if (Date.now() - state.sseConnectingSince > 12000) {
          setConnected(false, 'Reconnecting?');
          connectEvents();
        }
        return;
      }
      state.sseConnectingSince = 0;
      if (state.lastPingAt && Date.now() - state.lastPingAt > 45000) {
        setConnected(false, 'Reconnecting?');
        connectEvents();
        if (state.threadId) resyncThread({ force: true });
      }
    }, 12000);
  }

  function setConnected(connected, label = connected ? 'Codex connected' : 'Reconnecting') {
    $('#connection-dot').classList.toggle('online', connected);
    $('#connection-label').textContent = label;
  }

  function updateRunStatus() {
    const currentRunning = state.threadId && state.activeThreadIds.has(state.threadId);
    const compacting = Boolean(state.threadId && state.compactingThreads.has(state.threadId));
    const backgroundCount = [...state.activeThreadIds].filter((id) => id !== state.threadId).length;
    const pill = $('#run-status');
    // The dot tracks THIS chat; background fleet activity stays informational.
    pill.classList.toggle('online', Boolean(currentRunning || compacting));
    if (compacting) pill.lastChild.textContent = ' Compacting context';
    else if (currentRunning) pill.lastChild.textContent = ' Working in this chat';
    else if (backgroundCount) pill.lastChild.textContent = ` ${backgroundCount} running in background`;
    else pill.lastChild.textContent = ' Ready';
    // Matches the rail's "Working now" label: this chat only, not the fleet.
    $('.workspace').classList.toggle('has-activity', Boolean(currentRunning));
  }

  function setActivityOpen(open) {
    $('.workspace').classList.toggle('activity-open', open);
    $('#activity-toggle').classList.toggle('active', open);
    const banner = $('#running-banner');
    if (banner) {
      banner.setAttribute('aria-expanded', open ? 'true' : 'false');
      banner.title = open ? 'Hide activity' : 'Show activity';
    }
    localStorage.setItem('codex-webui-activity-panel', open ? 'open' : 'closed');
  }

  function setCompacting(threadId, compacting) {
    if (!threadId) return;
    const fallback = state.compactionTimers.get(threadId);
    if (fallback) {
      clearTimeout(fallback);
      state.compactionTimers.delete(threadId);
    }
    if (compacting) {
      state.compactingThreads.add(threadId);
      state.compactionTimers.set(threadId, setTimeout(() => setCompacting(threadId, false), COMPACTION_FALLBACK_MS));
    } else {
      state.compactingThreads.delete(threadId);
    }
    if (threadId === state.threadId) {
      updateRunStatus();
      if (state.running) setRunUi(true);
    }
  }

  function setRunUi(running) {
    $('#interrupt').classList.toggle('hidden', !running);
    $('#running-banner').classList.toggle('hidden', !running);
    if (running) {
      const compacting = state.threadId && state.compactingThreads.has(state.threadId);
      $('#running-status').textContent = compacting ? 'Codex is compacting context\u2026' : 'Codex is working\u2026';
    }
    $('.workspace').classList.toggle('is-running', running);
  }

  function resetStopConfirm() {
    clearTimeout(state.stopArmTimer);
    state.stopArmTimer = null;
    const button = $('#interrupt');
    button.classList.remove('armed');
    button.textContent = 'Stop';
  }

  async function interruptTurn() {
    if (!state.threadId || !state.turnId) return;
    try {
      await request(`/api/threads/${encodeURIComponent(state.threadId)}/turns/${encodeURIComponent(state.turnId)}/interrupt`, { method: 'POST', body: '{}' });
      setRunning(false);
      state.awaitingTurn = false;
      stopResyncLoop();
      clearCatchupTimers();
      finalizeStreamingMessage();
      resyncThread({ force: true });
      addEvent('Turn interrupted');
    } catch (error) { toast(error.message, 'error'); }
  }

  function setRunning(running) {
    state.running = running;
    if (state.threadId) {
      if (running) state.activeThreadIds.add(state.threadId);
      else state.activeThreadIds.delete(state.threadId);
    }
    updateRunStatus();
    setRunUi(running);
    renderMessageQueue();
    if (!running) resetStopConfirm();
    $('.send-button').disabled = false;
    $('.workspace').classList.toggle('has-activity', running);
    $('#activity-state-label').textContent = running ? 'Working now' : 'Waiting for work';
  }

  function syncThreadStatus(thread) {
    const type = thread?.status?.type || thread?.status;
    const id = thread?.id || state.threadId;
    if (!id) return;
    if (type === 'active') state.activeThreadIds.add(id);
    else state.activeThreadIds.delete(id);
  }

  function threadTitle(thread) {
    return thread.title || thread.name || thread.preview || thread.firstUserMessage || 'Untitled thread';
  }

  function formatDate(value) {
    if (!value) return '';
    const date = new Date(typeof value === 'number' && value < 1e12 ? value * 1000 : value);
    return Number.isNaN(date.valueOf()) ? '' : date.toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
  }

  function isThreadPinned(thread) {
    return String(thread?.section?.name || '').toLowerCase() === 'pinned';
  }
  async function togglePin(thread, event) {
    event.stopPropagation();
    const pinned = isThreadPinned(thread);
    try {
      await request(`/api/threads/${encodeURIComponent(thread.id)}/commands/pin`, {
        method: 'POST',
        body: JSON.stringify({ pinned: !pinned }),
      });
      thread.section = !pinned ? { ...(thread.section || {}), name: 'Pinned' } : null;
      renderThreads();
    } catch (error) {
      toast(error.message, 'error');
    }
  }

  function needsInputThreadIds() {
    const ids = new Set();
    for (const pending of state.pendingApprovals.values()) {
      const id = pending?.params?.threadId;
      if (id) ids.add(id);
    }
    return ids;
  }

  function setFleetFilter(filter) {
    state.fleetFilter = state.fleetFilter === filter ? null : filter;
    renderThreads();
  }

  function updateFleetStrip() {
    const working = state.threads.filter((t) => state.activeThreadIds.has(t.id)).length;
    const needs = needsInputThreadIds().size;
    const idle = Math.max(0, state.threads.length - working);
    if ($('#fleet-working')) {
      $('#fleet-working').textContent = `${working} working`;
      $('#fleet-working').setAttribute('aria-pressed', state.fleetFilter === 'working' ? 'true' : 'false');
    }
    if ($('#fleet-needs')) {
      $('#fleet-needs').textContent = `${needs} need input`;
      $('#fleet-needs').setAttribute('aria-pressed', state.fleetFilter === 'needs' ? 'true' : 'false');
    }
    if ($('#fleet-idle')) $('#fleet-idle').textContent = `${idle} idle`;
  }

  let threadRenderSignature = '';
  // Threads created in a Git worktree carry the worktree path as their cwd.
  // Show it as a badge on the row instead of a detached section heading.
  const WORKTREE_PATH = /(?:^|\/)\.codex-webui-worktrees\/([^/]+)|(?:^|\/)\.codex\/worktrees\/[^/]+\/([^/]+)/i;

  function threadWorktreeInfo(thread) {
    const cwd = String(thread?.cwd || '').replace(/\\/g, '/');
    const match = cwd.match(WORKTREE_PATH);
    if (!match) return null;
    const branch = thread?.gitInfo?.branch || '';
    return { label: match[1] || match[2], title: branch ? cwd + '\n' + branch : cwd };
  }

  // Windows paths use backslashes; normalize both separators everywhere.
  function pathParts(value) {
    return String(value || '').replace(/\\/g, '/').split('/').filter(Boolean);
  }

  function pathBaseName(value) {
    return pathParts(value).pop() || '';
  }

  function threadGroupOf(thread) {
    if (thread.projectId) {
      const project = state.projects.find((entry) => entry.id === thread.projectId);
      return {
        key: `p:${thread.projectId}`,
        label: project?.name || 'Project',
        title: (project?.roots || []).map((root) => root.path).join('\n') || 'Codex project',
      };
    }
    const cwd = thread.cwd || '';
    return {
      key: `c:${cwd}`,
      label: cwd ? (pathBaseName(cwd) || cwd) : 'No folder',
      title: cwd || 'Threads without a working folder',
      worktree: Boolean(threadWorktreeInfo(thread)),
    };
  }

  function appendThreadGroupLabel(list, label, title) {
    const heading = document.createElement('h3');
    heading.className = 'thread-group-label';
    heading.textContent = label;
    heading.title = title || label;
    list.append(heading);
  }

  function appendThreadRow(list, thread) {
    const button = document.createElement('button');
    button.className = `thread-item${thread.id === state.threadId ? ' active' : ''}`;
    button.dataset.threadId = thread.id;
    const row = document.createElement('div');
    row.className = 'item-row';
    const title = document.createElement('strong');
    const titleText = document.createElement('span');
    titleText.className = 'thread-title-text';
    titleText.textContent = threadTitle(thread);
    if (state.activeThreadIds.has(thread.id)) {
      // Leading dot: a long title must never push it out of view.
      const activity = document.createElement('i');
      activity.className = 'thread-activity';
      activity.title = 'Codex is working in this chat';
      title.append(activity);
    }
    if (needsInputThreadIds().has(thread.id)) {
      const needs = document.createElement('i');
      needs.className = 'thread-needs';
      needs.title = 'Waiting for your approval';
      title.append(needs);
    }
    title.append(titleText);
    const worktree = threadWorktreeInfo(thread);
    if (worktree) {
      const badge = document.createElement('span');
      badge.className = 'thread-worktree';
      badge.textContent = worktree.label;
      badge.title = worktree.title;
      title.append(badge);
    }
    const pinned = isThreadPinned(thread);
    const pin = document.createElement('span');
    pin.className = `pin-btn${pinned ? ' pinned' : ''}`;
    pin.textContent = pinned ? '★' : '☆';
    pin.title = pinned ? 'Unpin' : 'Pin';
    pin.setAttribute('role', 'button');
    pin.addEventListener('click', (e) => togglePin(thread, e));
    row.append(title, pin);
    const meta = document.createElement('span');
    const status = state.activeThreadIds.has(thread.id) ? 'working' : 'idle';
    meta.textContent = [
      status,
      formatDate(thread.updatedAt || thread.updated_at || thread.createdAt || thread.created_at),
    ].filter(Boolean).join(' · ');
    button.append(row, meta);
    button.addEventListener('click', () => openThread(thread.id));
    list.append(button);
  }

  function renderThreads() {
    const list = $('#thread-list');
    const query = ($('#session-search')?.value || '').trim().toLowerCase();
    let threads = [...state.threads];
    if (query) {
      threads = threads.filter((t) => {
        const hay = `${threadTitle(t)} ${t.cwd || ''} ${t.id || ''}`.toLowerCase();
        return hay.includes(query);
      });
    }
    if (state.fleetFilter === 'working') threads = threads.filter((t) => state.activeThreadIds.has(t.id));
    else if (state.fleetFilter === 'needs') {
      const needsIds = needsInputThreadIds();
      threads = threads.filter((t) => needsIds.has(t.id));
    }
    threads.sort((a, b) => {
      const ap = isThreadPinned(a) ? 0 : 1;
      const bp = isThreadPinned(b) ? 0 : 1;
      if (ap !== bp) return ap - bp;
      const aw = state.activeThreadIds.has(a.id) ? 0 : 1;
      const bw = state.activeThreadIds.has(b.id) ? 0 : 1;
      if (aw !== bw) return aw - bw;
      return 0;
    });
    updateFleetStrip();
    updateApprovalQueueLabel();
    // Fleet status events re-render on every turn transition; rebuilding the
    // DOM mid-gesture cancels iOS touch scrolling and resets the position.
    // Skip no-op rebuilds and restore scrollTop when the list really changes.
    const signature = JSON.stringify([
      query, state.fleetFilter, state.threadId, [...state.pendingApprovals.keys()],
      state.projects.map((project) => [project.id, project.name]),
      threads.map((t) => [
        t.id, threadTitle(t), t.cwd || '', t.projectId || null,
        t.updatedAt || t.updated_at || t.createdAt || t.created_at,
        isThreadPinned(t), state.activeThreadIds.has(t.id),
      ]),
    ]);
    if (signature === threadRenderSignature) return;
    threadRenderSignature = signature;
    const scrollTop = list.scrollTop;
    list.replaceChildren();
    const pinned = threads.filter(isThreadPinned);
    const groups = new Map();
    for (const thread of threads.filter((t) => !isThreadPinned(t))) {
      const group = threadGroupOf(thread);
      if (!groups.has(group.key)) groups.set(group.key, { ...group, threads: [] });
      groups.get(group.key).threads.push(thread);
    }
    if (pinned.length) {
      appendThreadGroupLabel(list, 'Pinned', 'Pinned threads');
      for (const thread of pinned) appendThreadRow(list, thread);
    }
    for (const group of groups.values()) {
      if (!group.worktree) appendThreadGroupLabel(list, group.label, group.title);
      for (const thread of group.threads) appendThreadRow(list, thread);
    }
    if (!threads.length) {
      const empty = document.createElement('p');
      empty.className = 'thread-item';
      empty.textContent = query || state.fleetFilter ? 'No matching threads' : 'No threads yet';
      list.append(empty);
    }
    list.scrollTop = scrollTop;
  }

  function draftKey(threadId = state.threadId) {
    return `codex-webui-draft:${threadId || 'new'}`;
  }
  function saveDraft() {
    const text = $('#message')?.value || '';
    try {
      if (text.trim()) localStorage.setItem(draftKey(), text);
      else localStorage.removeItem(draftKey());
    } catch { /* ignore */ }
  }
  function restoreDraft() {
    try {
      const text = localStorage.getItem(draftKey()) || '';
      if ($('#message') && text) {
        $('#message').value = text;
        $('#message').dispatchEvent(new Event('input'));
      }
    } catch { /* ignore */ }
  }
  function clearDraft() {
    try { localStorage.removeItem(draftKey()); } catch { /* ignore */ }
  }

  function copyLastAssistant() {
    const nodes = $$('#conversation .message.assistant .message-body');
    const last = nodes[nodes.length - 1];
    const text = last?.innerText || last?.textContent || '';
    if (!text.trim()) {
      toast('No assistant message to copy', 'error');
      return;
    }
    navigator.clipboard.writeText(text).then(() => toast('Copied last reply')).catch(() => toast('Copy failed', 'error'));
  }

  function exportThreadMarkdown() {
    const parts = [`# ${$('#thread-title')?.textContent || 'Codex chat'}\n`];
    $$('#conversation .message').forEach((m) => {
      const role = m.classList.contains('user') ? 'You' : 'Codex';
      const body = m.querySelector('.message-body');
      const text = body?.innerText || body?.textContent || '';
      if (text.trim()) parts.push(`## ${role}\n\n${text.trim()}\n`);
    });
    if (parts.length < 2) {
      toast('Nothing to export', 'error');
      return;
    }
    const blob = new Blob([parts.join('\n')], { type: 'text/markdown;charset=utf-8' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `codex-chat-${Date.now()}.md`;
    a.click();
    URL.revokeObjectURL(a.href);
    toast('Exported Markdown');
  }

  async function loadThreads() {
    try {
      const [result, activity] = await Promise.all([request('/api/threads'), request('/api/activity')]);
      state.threads = result.data || result.threads || result.items || [];
      state.activeThreadIds.clear();
      for (const active of activity.activeThreads || []) state.activeThreadIds.add(active.threadId);
      state.threads.forEach(syncThreadStatus);
      renderThreads();
      updateRunStatus();
    } catch (error) {
      toast(error.message, 'error');
    }
  }

  const IMAGE_MARKDOWN = /!\[([^\]]*)\]\((?:<([^>]+)>|([^\s)]+))(?:\s+["'][^"']*["'])?\)/g;
  const CODE_FENCE = /```([\w+-]*)\n([\s\S]*?)```/g;
  const MERMAID_MODULE = '/vendor/mermaid/mermaid.esm.min.mjs';
  let mermaidModulePromise = null;
  const mermaidSources = new WeakMap();
  let mermaidTheme = '';
  let mermaidSequence = 0;
  let mermaidZoomSequence = 0;
  let mermaidModalReturnFocus = null;
  const mermaidZoomState = { scale: 1, x: 0, y: 0 };
  const mermaidPointers = new Map();
  let mermaidPan = null;
  let mermaidPinch = null;

  function localImageUrl(value) {
    if (typeof value !== 'string') return null;
    if (value.startsWith('data:image/')) return value;
    if (!value.startsWith('/')) return null;
    return `/api/image?path=${encodeURIComponent(value)}`;
  }

  function appendImage(container, source, alt = 'Generated image') {
    const url = localImageUrl(source);
    if (!url) return false;
    const link = document.createElement('a');
    link.className = 'message-image-link';
    link.href = url;
    link.target = '_blank';
    link.rel = 'noopener';
    const image = document.createElement('img');
    image.className = 'message-image';
    image.src = url;
    image.alt = alt || 'Generated image';
    image.loading = 'lazy';
    image.addEventListener('load', () => {
      // Layout settles after the image decodes; re-anchor only while
      // following output so reading history is never yanked.
      if (state.followOutput) scrollToLatest();
    }, { once: true });
    image.addEventListener('error', () => {
      link.replaceWith(document.createTextNode(`[Image unavailable: ${alt || 'image'}]`));
    }, { once: true });
    link.append(image);
    container.append(link);
    return true;
  }

  function safeHref(href) {
    if (typeof href !== 'string') return null;
    const value = href.trim();
    if (!value) return null;
    if (/^https?:\/\//i.test(value)) return value;
    if (value.startsWith('#') || (value.startsWith('/') && !value.startsWith('//'))) return value;
    return null;
  }

  function appendCodeBlock(container, lang, code) {
    const wrap = document.createElement('div');
    wrap.className = 'md-code-block';
    if (lang) {
      const label = document.createElement('div');
      label.className = 'md-code-lang';
      label.textContent = lang;
      wrap.append(label);
    }
    const pre = document.createElement('pre');
    pre.textContent = String(code || '').replace(/\n$/, '');
    wrap.append(pre);
    container.append(wrap);
  }

  function loadMermaid() {
    if (!mermaidModulePromise) {
      mermaidModulePromise = import(MERMAID_MODULE)
        .then(({ default: mermaid }) => {
          if (!mermaid?.render) throw new Error('Mermaid renderer unavailable');
          return mermaid;
        })
        .catch((error) => {
          mermaidModulePromise = null;
          throw error;
        });
    }
    return mermaidModulePromise;
  }

  function sanitizeMermaidStyle(value) {
    return String(value || '')
      .replace(/@import[^;]+;?/gi, '')
      .replace(/url\(\s*(['"]?)(?:https?:)?\/\/[^)]*\1?\s*\)/gi, 'url(#)');
  }

  function sanitizeMermaidSvg(svg) {
    svg.querySelectorAll('script, iframe, frame, object, embed, link, meta, base, form, input, button, textarea, select')
      .forEach((node) => node.remove());
    svg.querySelectorAll('style').forEach((style) => {
      style.textContent = sanitizeMermaidStyle(style.textContent);
    });
    svg.querySelectorAll('*').forEach((node) => {
      for (const attribute of [...node.attributes]) {
        const name = attribute.name.toLowerCase();
        const value = attribute.value.trim();
        if (name.startsWith('on')) {
          node.removeAttribute(attribute.name);
        } else if (name === 'style') {
          attribute.value = sanitizeMermaidStyle(value);
        } else if (name === 'href' || name === 'xlink:href') {
          if (value && !value.startsWith('#') && !safeHref(value)) node.removeAttribute(attribute.name);
        } else if (name === 'src' && !value.startsWith('data:image/')) {
          node.removeAttribute(attribute.name);
        }
      }
      if (node.nodeName.toLowerCase() === 'a') {
        node.setAttribute('target', '_blank');
        node.setAttribute('rel', 'noopener noreferrer');
      }
    });
  }

  function cloneMermaidSvg(svg) {
    const clone = svg.cloneNode(true);
    const idMap = new Map();
    [clone, ...clone.querySelectorAll('[id]')].forEach((node) => {
      const oldId = node.id;
      const newId = `${oldId}-zoom-${++mermaidZoomSequence}`;
      idMap.set(oldId, newId);
      node.id = newId;
    });
    const rewriteIds = (value) => {
      let result = String(value || '');
      for (const [oldId, newId] of idMap) result = result.replaceAll(`#${oldId}`, `#${newId}`);
      return result;
    };
    clone.querySelectorAll('style').forEach((style) => {
      style.textContent = rewriteIds(style.textContent);
    });
    clone.querySelectorAll('*').forEach((node) => {
      for (const attribute of [...node.attributes]) {
        if (attribute.value.includes('#')) attribute.value = rewriteIds(attribute.value);
      }
    });
    return clone;
  }

  function applyMermaidZoom() {
    const viewer = $('#mermaid-viewer');
    const svg = viewer?.querySelector('svg');
    if (!svg) return;
    svg.style.transform = `translate(${mermaidZoomState.x}px, ${mermaidZoomState.y}px) scale(${mermaidZoomState.scale})`;
    svg.style.transformOrigin = 'center center';
    svg.style.willChange = 'transform';
    const label = $('#mermaid-zoom-level');
    if (label) label.textContent = `${Math.round(mermaidZoomState.scale * 100)}%`;
    $('#mermaid-zoom-out')?.toggleAttribute('disabled', mermaidZoomState.scale <= 0.25);
    $('#mermaid-zoom-in')?.toggleAttribute('disabled', mermaidZoomState.scale >= 5);
  }

  function zoomMermaid(factor, point) {
    const viewer = $('#mermaid-viewer');
    const svg = viewer?.querySelector('svg');
    if (!svg) return;
    const oldScale = mermaidZoomState.scale;
    const newScale = Math.min(5, Math.max(0.25, oldScale * factor));
    if (newScale === oldScale) return;
    const ratio = newScale / oldScale;
    const rect = svg.getBoundingClientRect();
    const center = {
      x: rect.x + rect.width / 2 - mermaidZoomState.x,
      y: rect.y + rect.height / 2 - mermaidZoomState.y,
    };
    if (point) {
      const dx = point.x - center.x;
      const dy = point.y - center.y;
      mermaidZoomState.x = dx * (1 - ratio) + mermaidZoomState.x * ratio;
      mermaidZoomState.y = dy * (1 - ratio) + mermaidZoomState.y * ratio;
    } else {
      mermaidZoomState.x *= ratio;
      mermaidZoomState.y *= ratio;
    }
    mermaidZoomState.scale = newScale;
    applyMermaidZoom();
  }

  function resetMermaidZoom() {
    mermaidZoomState.scale = 1;
    mermaidZoomState.x = 0;
    mermaidZoomState.y = 0;
    applyMermaidZoom();
  }

  function openMermaidModal(svg, trigger) {
    const modal = $('#mermaid-modal');
    const viewer = $('#mermaid-viewer');
    if (!modal || !viewer || !svg) return;
    mermaidModalReturnFocus = trigger || document.activeElement;
    resetMermaidZoom();
    viewer.replaceChildren(cloneMermaidSvg(svg));
    applyMermaidZoom();
    modal.classList.remove('hidden');
    $('#close-mermaid')?.focus();
  }

  async function renderMermaidDiagram(wrap, expand, code) {
    try {
      const mermaid = await loadMermaid();
      const theme = document.body.dataset.theme === 'light' ? 'light' : 'dark';
      mermaidTheme = theme;
      mermaid.initialize({
        startOnLoad: false,
        securityLevel: 'strict',
        suppressErrorRendering: true,
        theme: theme === 'light' ? 'default' : 'dark',
      });
      mermaidSequence += 1;
      const { svg, bindFunctions } = await mermaid.render(`codex-mermaid-${mermaidSequence}`, String(code || '').trim());
      if (!wrap.isConnected) return;
      const parsed = new DOMParser().parseFromString(String(svg || ''), 'image/svg+xml');
      if (parsed.querySelector('parsererror') || parsed.documentElement?.nodeName.toLowerCase() !== 'svg') {
        throw new Error('Mermaid returned invalid SVG');
      }
      const node = parsed.documentElement;
      sanitizeMermaidSvg(node);
      wrap.setAttribute('aria-busy', 'false');
      wrap.replaceChildren(expand, node);
      bindFunctions?.(node);
      if (state.followOutput) scrollToLatest();
    } catch (error) {
      if (!wrap.isConnected) return;
      const failure = document.createElement('div');
      failure.className = 'md-mermaid-error';
      failure.textContent = `Mermaid render failed: ${error.message}`;
      expand.hidden = true;
      wrap.setAttribute('aria-busy', 'false');
      wrap.classList.add('failed');
      wrap.replaceChildren(expand, failure);
      appendCodeBlock(wrap, 'mermaid', code);
    }
  }

  // Re-render diagrams already on screen after the OS theme changes.
  function refreshMermaidTheme() {
    const theme = document.body.dataset.theme === 'light' ? 'light' : 'dark';
    if (theme === mermaidTheme) return;
    mermaidTheme = theme;
    const wraps = [...document.querySelectorAll('#conversation .md-mermaid')];
    void (async () => {
      for (const wrap of wraps) {
        if (!wrap.isConnected || wrap.classList.contains('failed')) continue;
        const code = mermaidSources.get(wrap);
        const expand = wrap.querySelector(':scope > .md-mermaid-expand');
        if (!code || !expand) continue;
        wrap.setAttribute('aria-busy', 'true');
        await renderMermaidDiagram(wrap, expand, code);
      }
    })();
  }

  function appendMermaidDiagram(container, code) {
    const wrap = document.createElement('div');
    wrap.className = 'md-mermaid';
    wrap.title = 'Click to enlarge diagram';
    wrap.setAttribute('aria-busy', 'true');
    mermaidSources.set(wrap, code);
    const expand = document.createElement('button');
    expand.type = 'button';
    expand.className = 'md-mermaid-expand';
    expand.textContent = '⤢';
    expand.title = 'Enlarge diagram';
    expand.setAttribute('aria-label', 'Enlarge diagram');
    const status = document.createElement('div');
    status.className = 'md-mermaid-status';
    status.textContent = 'Rendering diagram…';
    expand.addEventListener('click', (event) => {
      event.preventDefault();
      event.stopPropagation();
      const svg = wrap.querySelector(':scope > svg');
      if (svg) openMermaidModal(svg, expand);
    });
    wrap.addEventListener('click', (event) => {
      if (event.target.closest?.('a')) return;
      const svg = wrap.querySelector(':scope > svg');
      if (svg) openMermaidModal(svg, expand);
    });
    wrap.append(expand, status);
    container.append(wrap);
    renderMermaidDiagram(wrap, expand, code);
  }

  function appendInlineMarkdown(parent, text) {
    if (!text) return;
    const re = /(!\[([^\]]*)\]\((?:<([^>\n]+)>|([^)\s]+))(?:\s+"[^"]*")?\))|(\[([^\]]+)\]\(([^)\s]+)\))|(`([^`\n]+)`)|(\*\*([^*]+)\*\*)|(__([^_]+)__)|(\*([^*\n]+)\*)|(_([^_\n]+)_)/g;
    let cursor = 0;
    let match;
    while ((match = re.exec(text))) {
      if (match.index > cursor) parent.append(document.createTextNode(text.slice(cursor, match.index)));
      if (match[1]) {
        const alt = match[2] || '';
        const src = match[3] || match[4];
        if (!appendImage(parent, src, alt)) parent.append(document.createTextNode(match[0]));
      } else if (match[5]) {
        const href = safeHref(match[7]);
        if (href) {
          const a = document.createElement('a');
          a.className = 'md-link';
          a.href = href;
          a.target = '_blank';
          a.rel = 'noopener noreferrer';
          a.textContent = match[6];
          parent.append(a);
        } else {
          parent.append(document.createTextNode(match[0]));
        }
      } else if (match[8]) {
        const code = document.createElement('code');
        code.className = 'md-inline';
        code.textContent = match[9];
        parent.append(code);
      } else if (match[10] || match[12]) {
        const strong = document.createElement('strong');
        strong.textContent = match[11] || match[13];
        parent.append(strong);
      } else if (match[14] || match[16]) {
        const em = document.createElement('em');
        em.textContent = match[15] || match[17];
        parent.append(em);
      }
      cursor = match.index + match[0].length;
    }
    if (cursor < text.length) parent.append(document.createTextNode(text.slice(cursor)));
  }

  function splitTableRow(line) {
    let value = String(line || '').trim();
    if (value.startsWith('|')) value = value.slice(1);
    if (value.endsWith('|') && !value.endsWith('\\|')) value = value.slice(0, -1);
    return value.split(/(?<!\\)\|/).map((cell) => cell.trim().replace(/\\\|/g, '|'));
  }

  function isTableRow(line) {
    const value = String(line || '').trim();
    return value.includes('|') && value.replace(/\|/g, '').trim().length > 0;
  }

  function isTableDelimiter(line) {
    const cells = splitTableRow(line);
    return cells.length > 0
      && cells.every((cell) => /^:?-+:?$/.test(cell))
      && cells.some((cell) => cell.includes('-'));
  }

  function tableAlignment(cell) {
    const value = cell.trim();
    if (value.startsWith(':') && value.endsWith(':')) return 'center';
    if (value.endsWith(':')) return 'right';
    return 'left';
  }

  function buildMarkdownTable(headerLine, delimiterLine, rowLines) {
    const aligns = splitTableRow(delimiterLine).map(tableAlignment);
    const wrap = document.createElement('div');
    wrap.className = 'md-table-wrap';
    const table = document.createElement('table');
    table.className = 'md-table';
    const thead = document.createElement('thead');
    const headRow = document.createElement('tr');
    splitTableRow(headerLine).forEach((cell, index) => {
      const th = document.createElement('th');
      th.style.textAlign = aligns[index] || 'left';
      appendInlineMarkdown(th, cell);
      headRow.append(th);
    });
    thead.append(headRow);
    const tbody = document.createElement('tbody');
    for (const rowLine of rowLines) {
      const row = document.createElement('tr');
      splitTableRow(rowLine).forEach((cell, index) => {
        const td = document.createElement('td');
        td.style.textAlign = aligns[index] || 'left';
        appendInlineMarkdown(td, cell);
        row.append(td);
      });
      tbody.append(row);
    }
    table.append(thead, tbody);
    wrap.append(table);
    return wrap;
  }

  function isBlockStart(line, nextLine) {
    if (nextLine !== undefined && isTableRow(line) && isTableDelimiter(nextLine)) return true;
    return /^(#{1,3}\s|```|~~~|[-*+]\s+|\d+\.\s+|>\s?|---+\s*$|\*\*\*+\s*$)/.test(line);
  }

  function renderMarkdownBlocks(container, text) {
    const lines = String(text || '').replace(/\r\n/g, '\n').split('\n');
    let i = 0;
    while (i < lines.length) {
      const line = lines[i];
      if (/^\s*$/.test(line)) { i += 1; continue; }
      if (/^(-{3,}|\*{3,}|_{3,})\s*$/.test(line)) {
        container.append(document.createElement('hr'));
        i += 1;
        continue;
      }
      const heading = line.match(/^(#{1,3})\s+(.+?)\s*$/);
      if (heading) {
        const level = Math.min(3, heading[1].length);
        const h = document.createElement(`h${level}`);
        h.className = `md-h md-h${level}`;
        appendInlineMarkdown(h, heading[2]);
        container.append(h);
        i += 1;
        continue;
      }
      if (/^>\s?/.test(line)) {
        const quote = document.createElement('blockquote');
        const chunks = [];
        while (i < lines.length && /^>\s?/.test(lines[i])) {
          chunks.push(lines[i].replace(/^>\s?/, ''));
          i += 1;
        }
        chunks.join('\n').split(/\n{2,}/).forEach((chunk) => {
          const p = document.createElement('p');
          chunk.split('\n').forEach((row, idx) => {
            if (idx) p.append(document.createElement('br'));
            appendInlineMarkdown(p, row);
          });
          quote.append(p);
        });
        container.append(quote);
        continue;
      }
      if (/^[-*+]\s+/.test(line) || /^\d+\.\s+/.test(line)) {
        const ordered = /^\d+\.\s+/.test(line);
        const list = document.createElement(ordered ? 'ol' : 'ul');
        list.className = 'md-list';
        const itemRe = ordered ? /^\d+\.\s+/ : /^[-*+]\s+/;
        while (i < lines.length && itemRe.test(lines[i])) {
          const li = document.createElement('li');
          appendInlineMarkdown(li, lines[i].replace(itemRe, ''));
          list.append(li);
          i += 1;
        }
        container.append(list);
        continue;
      }
      if (isTableRow(line) && i + 1 < lines.length && isTableDelimiter(lines[i + 1])) {
        const headerLine = line;
        const delimiterLine = lines[i + 1];
        i += 2;
        const rowLines = [];
        while (i < lines.length && !/^\s*$/.test(lines[i]) && isTableRow(lines[i])) {
          rowLines.push(lines[i]);
          i += 1;
        }
        container.append(buildMarkdownTable(headerLine, delimiterLine, rowLines));
        continue;
      }
      const paraLines = [];
      while (i < lines.length && !/^\s*$/.test(lines[i]) && !isBlockStart(lines[i], lines[i + 1])) {
        paraLines.push(lines[i]);
        i += 1;
      }
      if (!paraLines.length) { i += 1; continue; }
      const p = document.createElement('p');
      paraLines.forEach((row, idx) => {
        if (idx) p.append(document.createElement('br'));
        appendInlineMarkdown(p, row);
      });
      container.append(p);
    }
  }

  function renderMessageContent(body, text, images = []) {
    body.classList.remove('streaming');
    body.replaceChildren();
    const value = text || '';
    let cursor = 0;
    const fenceRe = new RegExp(CODE_FENCE.source, 'g');
    let match;
    const segments = [];
    while ((match = fenceRe.exec(value))) {
      if (match.index > cursor) segments.push({ type: 'text', value: value.slice(cursor, match.index) });
      segments.push({ type: 'code', lang: match[1], value: match[2] });
      cursor = match.index + match[0].length;
    }
    if (cursor < value.length) segments.push({ type: 'text', value: value.slice(cursor) });
    if (!segments.length) segments.push({ type: 'text', value });

    for (const segment of segments) {
      if (segment.type === 'code') {
        if (String(segment.lang || '').toLowerCase() === 'mermaid') appendMermaidDiagram(body, segment.value);
        else appendCodeBlock(body, segment.lang, segment.value);
        continue;
      }
      renderMarkdownBlocks(body, segment.value);
    }
    if (!body.childNodes.length && value) {
      const p = document.createElement('p');
      appendInlineMarkdown(p, value);
      body.append(p);
    }
    for (const image of images) appendImage(body, image.source, image.alt);
  }

  function addMessage(role, text, streaming = false, images = []) {
    $('#empty-state').classList.add('hidden');
    $('#conversation').classList.remove('hidden');
    const article = document.createElement('article');
    article.className = `message ${role}`;
    const wrapper = document.createElement('div');
    wrapper.className = 'message-main';
    const label = document.createElement('div');
    label.className = 'message-label';
    label.textContent = role === 'user' ? 'YOU' : 'CODEX';
    const body = document.createElement('div');
    body.className = 'message-body';
    if (streaming) {
      body.classList.add('streaming');
      body.textContent = text || '';
    } else {
      renderMessageContent(body, text, images);
    }
    wrapper.append(label, body);
    article.append(wrapper);
    $('#conversation').append(article);
    if (state.followOutput) scrollToLatest();
    if (streaming) state.streamingNode = body;
    scheduleJumpUserUpdate();
    return body;
  }

  function addProgressUpdate(text = '', streaming = false) {
    $('#empty-state').classList.add('hidden');
    $('#conversation').classList.remove('hidden');
    if (!state.progressGroup?.isConnected) {
      const details = document.createElement('details');
      details.className = 'progress-card';
      const summary = document.createElement('summary');
      const updates = document.createElement('div');
      updates.className = 'progress-updates';
      details.append(summary, updates);
      $('#conversation').append(details);
      state.progressGroup = details;
      state.progressCount = 0;
    }
    state.progressCount += 1;
    state.progressGroup.querySelector('summary').textContent = `Progress · ${state.progressCount} update${state.progressCount === 1 ? '' : 's'}`;
    const body = document.createElement('div');
    body.className = 'progress-update';
    if (streaming) {
      body.classList.add('streaming');
      body.textContent = text;
      state.progressGroup.open = true;
      state.streamingNode = body;
    } else {
      renderMessageContent(body, text);
    }
    state.progressGroup.querySelector('.progress-updates').append(body);
    if (state.followOutput) scrollToLatest();
    return body;
  }

  function addEvent(title, detail = '') {
    const card = document.createElement('div');
    card.className = 'event-card';
    const strong = document.createElement('strong');
    strong.textContent = title;
    card.append(strong);
    if (detail) card.append(document.createTextNode(` · ${detail}`));
    $('#conversation').append(card);
    if (state.followOutput) scrollToLatest();
  }

  function extractText(value) {
    if (typeof value === 'string') return value;
    if (Array.isArray(value)) return value.map(extractText).filter(Boolean).join('\n');
    if (!value || typeof value !== 'object') return '';
    if (value.type === 'image' || value.type === 'localImage') return '';
    if (typeof value.text === 'string') return value.text;
    if (typeof value.message === 'string') return value.message;
    if (typeof value.outputText === 'string') return value.outputText;
    if (typeof value.output_text === 'string') return value.output_text;
    if (value.content !== undefined) return extractText(value.content);
    if (value.input !== undefined) return extractText(value.input);
    if (value.type === 'skill') return `[Skill: ${value.name || 'attached'}]`;
    if (value.type === 'mention') return `@${value.name || 'mention'}`;
    return '';
  }

  function extractImages(value, results = []) {
    if (Array.isArray(value)) {
      for (const item of value) extractImages(item, results);
      return results;
    }
    if (!value || typeof value !== 'object') return results;
    if (value.type === 'localImage' && typeof value.path === 'string') {
      results.push({ source: value.path, alt: value.name || 'Local image' });
      return results;
    }
    if (value.type === 'image') {
      const source = value.path || value.image_url || value.url || value.source;
      if (typeof source === 'string') results.push({ source, alt: value.alt || value.name || 'Generated image' });
      return results;
    }
    if (value.content !== undefined) extractImages(value.content, results);
    if (value.input !== undefined) extractImages(value.input, results);
    return results;
  }

  function historyFingerprint(thread) {
    const turns = thread?.turns || [];
    let sig = `t${turns.length}`;
    for (const turn of turns) {
      const items = turn.items || [];
      sig += `|${turn.id || ''}:${turn.status || ''}:${items.length}`;
      for (const item of items) {
        const text = extractText(item);
        sig += `:${item.type || ''}:${text.length}`;
      }
    }
    return sig;
  }

  function normalizeMsgText(text) {
    return String(text || '').trim().replace(/\s+/g, ' ');
  }

  function diskHasUserMessage(thread, opt) {
    const want = normalizeMsgText(opt.text);
    if (!want) return false;
    for (const turn of thread.turns || []) {
      for (const item of turn.items || []) {
        const type = String(item.type || '').toLowerCase();
        if (!type.includes('user')) continue;
        if (normalizeMsgText(extractText(item)) === want) return true;
      }
    }
    return false;
  }

  function pruneOptimisticUsers(thread) {
    state.optimisticUsers = (state.optimisticUsers || []).filter((opt) => !diskHasUserMessage(thread, opt));
  }

  function reapplyOptimisticUsers() {
    for (const opt of state.optimisticUsers || []) {
      addMessage('user', opt.text, false);
    }
  }

  function renderTurnItems(turn) {
    state.progressGroup = null;
    state.progressCount = 0;
    for (const item of turn.items || []) {
      const type = String(item.type || '').toLowerCase();
      const phase = String(item.phase || '').toLowerCase();
      const text = extractText(item);
      const images = extractImages(item);
      if (!text && !images.length) continue;
      if (type.includes('user')) addMessage('user', text, false, images);
      else if (phase === 'commentary') addProgressUpdate(text);
      else if (type.includes('agent') || type.includes('assistant') || type === 'message') addMessage('assistant', text, false, images);
    }
  }

  // History arrives in pages: thread.turns is the latest slice and
  // olderByThread keeps turns prepended on demand.
  function olderEntry(threadId = state.threadId) {
    let entry = state.olderByThread.get(threadId);
    if (!entry) {
      entry = { turns: [], cursor: null };
      state.olderByThread.set(threadId, entry);
    }
    return entry;
  }

  function rememberThreadPage(id, page) {
    if (!page || page.backwardsCursor === undefined) return;
    const entry = olderEntry(id);
    entry.cursor = page.backwardsCursor;
    while (state.olderByThread.size > 10) state.olderByThread.delete(state.olderByThread.keys().next().value);
  }

  function renderHistory(thread) {
    const conversation = $('#conversation');
    conversation.replaceChildren();
    state.streamingNode = null;
    state.streamingItemId = null;
    state.streamingPhase = null;
    state.progressGroup = null;
    state.progressCount = 0;
    const entry = olderEntry();
    const turns = [...entry.turns, ...(thread.turns || [])];
    for (const turn of turns) renderTurnItems(turn);
    reapplyOptimisticUsers();
    state.historyFingerprint = historyFingerprint(thread);
    clearTimeout(state.jumpFlashTimer);
    state.jumpFocusNode = null;
    state.jumpScrollUntil = 0;
    if (!conversation.children.length) addEvent('Thread opened', 'Earlier command details may not be retained by Codex');
    if (state.followOutput) scrollToLatest();
    else updateJumpButton();
  }

  function prependTurns(turns) {
    const conversation = $('#conversation');
    const before = conversation.scrollHeight;
    const previous = conversation.children.length;
    const follow = state.followOutput;
    state.followOutput = false; // prepending history must never yank the view
    for (const turn of turns) renderTurnItems(turn);
    state.followOutput = follow;
    const added = [...conversation.children].slice(previous);
    for (let i = added.length - 1; i >= 0; i -= 1) conversation.insertBefore(added[i], conversation.firstChild);
    conversation.scrollTop += conversation.scrollHeight - before;
    scheduleJumpUserUpdate();
  }

  async function loadOlderTurns() {
    const entry = olderEntry();
    if (!entry.cursor || state.loadingOlder) return false;
    state.loadingOlder = true;
    try {
      const result = await request(`/api/threads/${encodeURIComponent(state.threadId)}/turns?cursor=${encodeURIComponent(entry.cursor)}&limit=30`);
      const turns = Array.isArray(result.turns) ? result.turns : [];
      entry.cursor = result.backwardsCursor || null;
      if (!turns.length) return false;
      entry.turns = turns.concat(entry.turns);
      prependTurns(turns);
      return true;
    } finally {
      state.loadingOlder = false;
    }
  }

  async function maybeLoadOlder() {
    if (state.loadingOlder || !state.threadId) return;
    const conversation = $('#conversation');
    if (conversation.scrollTop > 600) return;
    await loadOlderTurns().catch((error) => toast(error.message, 'error'));
  }

  async function restoreReadingPosition(target) {
    const conversation = $('#conversation');
    const maxHeight = () => conversation.scrollHeight - conversation.clientHeight;
    // applyThread set the pending marker; settleScrollRestore replaces it.
    try {
      let guard = 0;
      while (target > maxHeight() && guard < 30) {
        guard += 1;
        const loaded = await loadOlderTurns().catch(() => false);
        if (!loaded) break;
      }
      settleScrollRestore(Math.min(target, Math.max(0, maxHeight())));
    } finally {
      if (state.scrollRestore?.pending) state.scrollRestore = null;
    }
  }

  // Re-assert a restored position for a short settle window: iOS lays out
  // switched-in content asynchronously, so one rAF write can drift, be
  // overwritten by browser scroll adjustments, or race the typing pin's
  // visualViewport handler. Browser-initiated movement is corrected; the
  // first user scroll or touch takes over and ends the restore.
  function settleScrollRestore(target) {
    const conversation = $('#conversation');
    const restore = { target, startedAt: Date.now() };
    state.scrollRestore = restore;
    let lastApplied = null;
    let attempts = 0;
    const step = () => {
      if (state.scrollRestore !== restore) return;
      if (lastApplied !== null && Math.abs(conversation.scrollTop - lastApplied) > 2) {
        if (state.lastUserScrollAt >= restore.startedAt) {
          state.scrollRestore = null;
          return;
        }
        // fall through and re-assert over a browser-initiated adjustment
      }
      const maxHeight = Math.max(0, conversation.scrollHeight - conversation.clientHeight);
      conversation.scrollTop = Math.min(target, maxHeight);
      lastApplied = conversation.scrollTop;
      updateJumpButton();
      attempts += 1;
      if (attempts < 12) setTimeout(step, 50);
      else state.scrollRestore = null;
    };
    step();
  }

  function finalizeStreamingMessage() {
    if (!state.streamingNode) return;
    const live = state.streamingNode.textContent || '';
    renderMessageContent(state.streamingNode, live);
    if (live.trim() && state.streamingPhase !== 'commentary') state.pendingAssistantText = live;
    if (state.streamingPhase === 'commentary' && state.progressGroup) state.progressGroup.open = false;
    state.streamingNode = null;
    state.streamingItemId = null;
    state.streamingPhase = null;
  }

  async function resyncThread({ force = false } = {}) {
    const threadId = state.threadId;
    if (!threadId) return;
    if (state.resyncInFlight) {
      state.resyncPending = { force: Boolean(force || state.resyncPending?.force) };
      return;
    }
    state.resyncInFlight = true;
    try {
      const result = await request(`/api/threads/${encodeURIComponent(threadId)}`);
      // New Thread / a thread switch can land while this fetch is in flight;
      // applying the stale reply would flip running on the new state.
      if (state.threadId !== threadId) return;
      const thread = result.thread || result;
      cacheThread(state.threadId, thread);
      const nextFp = historyFingerprint(thread);
      const liveText = state.streamingNode ? state.streamingNode.textContent : '';
      const diskAheadOfUi = nextFp !== state.historyFingerprint;
      const turnInFlight = state.running || state.awaitingTurn;
      pruneOptimisticUsers(thread);

      let currentTurnAssistantLen = 0;
      let currentTurnAssistantText = '';
      const turns = thread.turns || [];
      const lastTurn = turns[turns.length - 1];
      if (lastTurn) {
        for (const item of lastTurn.items || []) {
          const type = String(item.type || '').toLowerCase();
          if ((type.includes('agent') || type.includes('assistant') || type === 'message')
              && String(item.phase || '').toLowerCase() !== 'commentary') {
            const text = extractText(item);
            if (text.length >= currentTurnAssistantLen) {
              currentTurnAssistantLen = text.length;
              currentTurnAssistantText = text;
            }
          }
        }
      }
      const pendingText = state.pendingAssistantText || liveText;
      const diskHasPendingAssistant = pendingText
        && normalizeMsgText(currentTurnAssistantText) === normalizeMsgText(pendingText);
      if (diskHasPendingAssistant) state.pendingAssistantText = '';

      if (turnInFlight) {
        // Never rebuild conversation mid-turn — disk lag wiped the optimistic user bubble.
        if (state.streamingNode && state.streamingPhase !== 'commentary'
            && currentTurnAssistantLen > (liveText || '').length + 8) {
          state.streamingNode.classList.add('streaming');
          // Prefer live SSE text when longer; only pull forward if disk is ahead.
          // (length check above ensures disk is ahead)
          let diskText = '';
          for (const item of lastTurn?.items || []) {
            const type = String(item.type || '').toLowerCase();
            if (type.includes('agent') || type.includes('assistant') || type === 'message') {
              const t = extractText(item);
              if (t.length >= diskText.length) diskText = t;
            }
          }
          if (diskText) state.streamingNode.textContent = diskText;
          if (state.followOutput) scrollToLatest();
        }
        renderActivityHistory(thread);
      } else if (diskAheadOfUi || force) {
        const keepFollow = state.followOutput || nearConversationBottom();
        state.followOutput = keepFollow;
        // turn/completed can arrive before thread/read exposes the final assistant item.
        // Preserve the completed SSE text until durable history contains the same reply.
        const preserveLive = pendingText && !diskHasPendingAssistant;

        renderHistory(thread);
        renderActivityHistory(thread);
        if (preserveLive) addMessage('assistant', pendingText);
      }
      syncThreadStatus(thread);
      const activeTurn = [...(thread.turns || [])].reverse().find((turn) => turn.status === 'inProgress');
      state.turnId = activeTurn?.id || (state.running ? state.turnId : null);
      // Fresh thread history is authoritative. A mobile browser can silently
      // miss the SSE completion event and leave activeThreadIds stale.
      const active = thread.status?.type === 'active' || Boolean(activeTurn);
      setRunning(active);
      if (!active && state.awaitingTurn) {
        state.awaitingTurn = false;
        stopResyncLoop();
        pruneOptimisticUsers(thread);
        renderHistory(thread);
        renderActivityHistory(thread);
        if (state.pendingAssistantText && !diskHasPendingAssistant) {
          addMessage('assistant', state.pendingAssistantText);
        }
        scheduleCatchupResync();
      }
    } catch (error) {
      console.warn('resyncThread', error.message);
    } finally {
      state.resyncInFlight = false;
      if (state.resyncPending) {
        const pending = state.resyncPending;
        state.resyncPending = null;
        resyncThread(pending);
      }
    }
  }

  function noteLiveEvent() {
    state.lastEventAt = Date.now();
  }

  function clearCatchupTimers() {
    for (const id of state.catchupTimers) clearTimeout(id);
    state.catchupTimers = [];
  }

  function scheduleCatchupResync() {
    clearCatchupTimers();
    // App Server can publish completion before the final assistant item is durable,
    // especially after a long tool-heavy turn or while a mobile tab is backgrounded.
    for (const delay of [250, 750, 1500, 3000, 6000, 12000, 20000, 30000]) {
      state.catchupTimers.push(setTimeout(() => resyncThread({ force: true }), delay));
    }
  }

  function startResyncLoop() {
    stopResyncLoop();
    state.lastEventAt = Date.now();
    state.resyncTimer = setInterval(() => {
      if (!state.threadId) return;
      if (!state.running && !state.awaitingTurn) return;
      resyncThread({ force: true });
    }, 2000);
  }

  function stopResyncLoop() {
    if (state.resyncTimer) {
      clearInterval(state.resyncTimer);
      state.resyncTimer = null;
    }
  }

  function markTurnComplete(params = {}) {
    updateActivity(`turn-${state.turnId || params.turn?.id || params.turnId}`, {
      title: 'Turn completed',
      detail: '',
      status: 'done',
    });
    finalizeStreamingMessage();
    setRunning(false);
    state.awaitingTurn = false;
    state.turnId = null;
    stopResyncLoop();
    resyncThread({ force: true });
    scheduleCatchupResync();
    loadThreads();
  }

  function cacheThread(id, thread) {
    state.threadCache.delete(id);
    state.threadCache.set(id, { thread, at: Date.now() });
    while (state.threadCache.size > 10) state.threadCache.delete(state.threadCache.keys().next().value);
  }

  function setThreadLoading(loading) {
    $('#thread-loading').classList.toggle('hidden', !loading);
    $('.main-pane').classList.toggle('is-loading', loading);
  }

  function setActiveThreadItem(id) {
    $$('.thread-item').forEach((button) => button.classList.toggle('active', button.dataset.threadId === id));
  }

  function applyThread(thread, id, forceLatest = false) {
    syncComposerModel(thread.model);
    const nextId = thread.id || id;
    const switching = state.threadId !== nextId;
    state.scrollRestore = null; // a new thread supersedes any in-flight restore
    // Every thread keeps the reader's last position; unseen threads and
    // notification jumps start at the latest output.
    const saved = switching && !forceLatest ? state.threadScrollPositions.get(nextId) : null;
    const restoreTop = saved && !saved.atBottom ? Math.max(0, saved.top) : null;
    if (restoreTop !== null) state.scrollRestore = { target: restoreTop, pending: true };
    if (switching || forceLatest) state.followOutput = restoreTop === null;
    state.threadId = nextId;
    renderMessageQueue();
    localStorage.setItem('codex-webui-active-thread', state.threadId);
    state.optimisticUsers = [];
    state.pendingAssistantText = '';
    resetSessionUsage();
    state.cwd = thread.cwd || state.cwd;
    $('#thread-title').textContent = threadTitle(thread);
    $('#thread-path').textContent = state.cwd || 'Local workspace';
    $('#active-workspace').textContent = state.cwd || '';
    closeComposerWorkspacePopover();
    updateComposerWorkspace();
    if ($('#pref-system-prompt')) $('#pref-system-prompt').value = workspaceSystemPrompt();
    renderHistory(thread);
    renderActivityHistory(thread);
    syncThreadStatus(thread);
    refreshThreadQueue();
    const activeTurn = [...(thread.turns || [])].reverse().find((turn) => turn.status === 'inProgress');
    state.turnId = activeTurn?.id || null;
    setRunning(thread.status?.type === 'active' || Boolean(activeTurn));
    renderThreads();
    restoreDraft();
    if (restoreTop !== null) {
      requestAnimationFrame(() => {
        const conversation = $('#conversation');
        const maxHeight = Math.max(0, conversation.scrollHeight - conversation.clientHeight);
        if (restoreTop <= maxHeight) {
          settleScrollRestore(restoreTop);
          return;
        }
        // The saved position lives in history that is not loaded yet.
        restoreReadingPosition(restoreTop).catch(() => {});
      });
    }
  }

  async function openThread(id, { forceLatest = false } = {}) {
    state.navigationChosen = true;
    rememberThreadScroll();
    resetPlan();
    const token = (state.openToken += 1);
    const summary = state.threads.find((t) => t.id === id);
    const previousTitle = $('#thread-title').textContent;
    const previousPath = $('#thread-path').textContent;
    // Instant feedback: close the drawer and switch the header from the list
    // summary while the (potentially 1 MB+) thread payload is still loading.
    $('#sidebar').classList.remove('open');
    if (!state.threadId) $('#empty-state').classList.add('hidden');
    if (summary) {
      $('#thread-title').textContent = threadTitle(summary);
      $('#thread-path').textContent = summary.cwd || state.cwd || 'Local workspace';
    }
    setActiveThreadItem(id);
    const cached = state.threadCache.get(id);
    if (cached) {
      setThreadLoading(false); // a superseded fetch may have left it on
      cacheThread(id, cached.thread); // LRU touch
      applyThread(cached.thread, id, forceLatest);
      // Reconcile in the background: re-renders only if the disk history changed.
      resyncThread();
      return;
    }
    setThreadLoading(true);
    try {
      const prefetch = state.threadPrefetch;
      const fresh = prefetch && prefetch.id === id && Date.now() - prefetch.at < 30000 ? prefetch.promise : null;
      if (state.threadPrefetch?.id === id) state.threadPrefetch = null;
      // The startup prefetch (started at t=0) saves the whole session/project
      // /thread-list waterfall on the first screen.
      const result = fresh ? await fresh : await request(`/api/threads/${encodeURIComponent(id)}`);
      if (!result || !result.thread) throw new Error('Thread unavailable');
      if (state.openToken !== token) return; // a newer click superseded this load
      const thread = result.thread || result;
      rememberThreadPage(id, result.page);
      cacheThread(id, thread);
      applyThread(thread, id, forceLatest);
    } catch (error) {
      if (state.openToken !== token) return;
      $('#thread-title').textContent = previousTitle;
      $('#thread-path').textContent = previousPath;
      setActiveThreadItem(state.threadId);
      if (!state.threadId) $('#empty-state').classList.remove('hidden');
      toast(error.message, 'error');
    } finally {
      if (state.openToken === token) setThreadLoading(false);
    }
  }

  function newThread() {
    state.navigationChosen = true;
    rememberThreadScroll();
    state.openToken += 1; // cancel any in-flight thread load
    setThreadLoading(false);
    state.threadId = null;
    localStorage.removeItem('codex-webui-active-thread');
    state.turnId = null;
    state.streamingNode = null;
    state.streamingItemId = null;
    state.streamingPhase = null;
    state.progressGroup = null;
    state.progressCount = 0;
    state.itemPhases.clear();
    state.pendingAssistantText = '';
    state.awaitingTurn = false;
    state.historyFingerprint = '';
    state.optimisticUsers = [];
    resetSessionUsage();
    stopResyncLoop();
    clearCatchupTimers();
    setRunning(false);
    $('#conversation').replaceChildren();
    refreshThreadQueue();
    resetActivity({ preservePlan: false });
    $('#conversation').classList.add('hidden');
    $('#empty-state').classList.remove('hidden');
    $('#thread-title').textContent = 'New thread';
    closeComposerWorkspacePopover();
    // An opened thread overwrites state.cwd; a new thread belongs to the picker.
    setWorkspaceChoice(state.workspaceChoice, { persist: false });
    $('#thread-path').textContent = state.cwd || 'Choose a workspace to begin';
    $('#active-workspace').textContent = state.cwd || '';
    renderThreads();
    if ($('#message')) $('#message').value = '';
    restoreDraft();
    $('#message').focus();
    $('#sidebar').classList.remove('open');
  }

  async function ensureThread() {
    if (state.threadId) return state.threadId;
    const result = await request('/api/threads', {
      method: 'POST',
      body: JSON.stringify({
        cwd: state.cwd,
        projectId: state.workspaceChoice?.projectId || null,
        permissionMode: (state.prefs || loadPrefs()).permissionMode,
        model: selectedModel() || null,
      }),
    });
    const thread = result.thread || result;
    state.threadId = thread.id;
    if (!state.threadId) throw new Error('Codex did not return a thread ID');
    localStorage.setItem('codex-webui-active-thread', state.threadId);
    $('#thread-path').textContent = state.cwd;
    return state.threadId;
  }

  function renderAttachments() {
    const preview = $('#attach-preview');
    preview.replaceChildren();
    if (!state.attachments.length) {
      preview.classList.add('hidden');
      return;
    }
    preview.classList.remove('hidden');
    for (const [index, file] of state.attachments.entries()) {
      const chip = document.createElement('div');
      chip.className = 'attach-chip';
      if (file.preview) {
        const image = document.createElement('img');
        image.src = file.preview;
        image.alt = file.name;
        chip.append(image);
      }
      const label = document.createElement('span');
      label.textContent = file.name;
      const remove = document.createElement('button');
      remove.type = 'button';
      remove.setAttribute('aria-label', `Remove ${file.name}`);
      remove.textContent = '×';
      remove.addEventListener('click', () => {
        if (file.preview) URL.revokeObjectURL(file.preview);
        state.attachments.splice(index, 1);
        renderAttachments();
      });
      chip.append(label, remove);
      preview.append(chip);
    }
  }

  function clearAttachments() {
    for (const file of state.attachments) {
      if (file.preview) URL.revokeObjectURL(file.preview);
    }
    state.attachments = [];
    renderAttachments();
  }

  function readFileAsBase64(file) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => {
        const result = String(reader.result || '');
        resolve(result.includes(',') ? result.split(',')[1] : result);
      };
      reader.onerror = () => reject(new Error(`Failed to read ${file.name}`));
      reader.readAsDataURL(file);
    });
  }

  async function queueFiles(fileList) {
    const remaining = Math.max(0, 10 - state.attachments.length);
    const files = [...fileList].slice(0, remaining);
    if (!remaining) return toast('You can attach up to 10 files per message', 'error');
    for (const file of files) {
      if (file.size > 25 * 1024 * 1024) {
        toast(`${file.name} is larger than 25MB`, 'error');
        continue;
      }
      try {
        const uploaded = await request('/api/upload', {
          method: 'POST',
          body: JSON.stringify({
            name: file.name,
            mimeType: file.type || 'application/octet-stream',
            dataBase64: await readFileAsBase64(file),
          }),
        });
        const saved = uploaded.file;
        state.attachments.push({
          name: saved.name,
          path: saved.path,
          mimeType: saved.mimeType,
          isImage: saved.isImage,
          preview: file.type.startsWith('image/') ? URL.createObjectURL(file) : null,
        });
      } catch (error) {
        toast(error.message, 'error');
      }
    }
    renderAttachments();
  }

  async function sendMessage(text) {
    const cleaned = text.trim();
    if ((!cleaned && !state.attachments.length) || state.running) return;
    const attachments = state.attachments.map((file) => ({
      name: file.name,
      path: file.path,
      mimeType: file.mimeType,
      isImage: file.isImage,
      preview: file.preview,
    }));
    const optimistic = {
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      text: cleaned,
      attachments,
    };
    try {
      const threadId = await ensureThread();
      state.pendingAssistantText = '';
      state.optimisticUsers.push(optimistic);
      addMessage('user', cleaned || `Attached ${attachments.map((file) => file.name).join(', ')}`);
      const prefs = state.prefs || loadPrefs();
      state.followOutput = prefs.autoScroll !== false;
      scrollToLatest();
      if ($('#thread-title').textContent === 'New thread') {
        $('#thread-title').textContent = (cleaned || attachments[0]?.name || 'New thread').slice(0, 70);
      }
      setRunning(true);
      state.awaitingTurn = true;
      state.streamingNode = null;
      state.streamingItemId = null;
      state.streamingPhase = null;
      state.progressGroup = null;
      state.progressCount = 0;
      state.itemPhases.clear();
      clearCatchupTimers();
      startResyncLoop();
      setTimeout(() => resyncThread({ force: false }), 1200);
      const result = await request(`/api/threads/${encodeURIComponent(threadId)}/messages`, {
        method: 'POST',
        body: JSON.stringify({
          text: cleaned,
          model: selectedModel() || null,
          cwd: state.cwd,
          systemPrompt: workspaceSystemPrompt(),
          amtToolsEnabled: Boolean(prefs.amtToolsEnabled),
          permissionMode: prefs.permissionMode,
          attachments: attachments.map(({ name, path, mimeType }) => ({ name, path, mimeType })),
        }),
      });
      state.turnId = result.turn?.id || result.id || state.turnId;
      clearAttachments();
      clearDraft();
      setTimeout(loadThreads, 1200);
    } catch (error) {
      state.optimisticUsers = (state.optimisticUsers || []).filter((item) => item.id !== optimistic.id);
      setRunning(false);
      state.awaitingTurn = false;
      stopResyncLoop();
      clearCatchupTimers();
      toast(error.message, 'error');
      if (state.threadId) resyncThread({ force: true });
    }
  }

  function summarizeApproval(requestMessage) {
    const params = requestMessage.params || {};
    if (requestMessage.method.includes('commandExecution')) {
      const command = params.command || params.commandLine || params.cmd || params.reason || 'Codex wants to execute a command.';
      return { title: 'Allow command execution?', summary: Array.isArray(command) ? command.join(' ') : String(command) };
    }
    if (requestMessage.method.includes('fileChange')) {
      return { title: 'Allow file changes?', summary: params.reason || params.grantRoot || 'Codex wants to modify files in this workspace.' };
    }
    return { title: 'Codex needs your input', summary: requestMessage.method };
  }

  function showApproval(requestMessage) {
    if (!requestMessage?.id) return;
    state.pendingApprovals.set(String(requestMessage.id), requestMessage);
    renderApprovalDrawer();
    renderThreads();
  }

  // The drawer shows one request at a time; the rest wait in the queue so a
  // background thread's approval can never be overwritten by a newer one.
  function renderApprovalDrawer() {
    const pending = [...state.pendingApprovals.values()];
    const drawer = $('#approval-drawer');
    const queue = $('#approval-queue');
    if (!pending.length) {
      state.pendingApproval = null;
      drawer?.classList.add('hidden');
      if (queue) {
        queue.textContent = '';
        queue.classList.add('hidden');
      }
      return;
    }
    let current = state.pendingApproval
      ? state.pendingApprovals.get(String(state.pendingApproval.id))
      : null;
    if (!current) current = pending[0];
    state.pendingApproval = current;
    const summary = summarizeApproval(current);
    $('#approval-title').textContent = summary.title;
    $('#approval-summary').textContent = summary.summary;
    $('#approval-details').textContent = JSON.stringify(current.params, null, 2);
    updateApprovalQueueLabel();
    drawer?.classList.remove('hidden');
  }

  // Rendered from both the drawer and the thread list: the title is only
  // resolvable once threads have loaded.
  function updateApprovalQueueLabel() {
    const queue = $('#approval-queue');
    if (!queue) return;
    const pending = [...state.pendingApprovals.values()];
    const current = state.pendingApproval;
    if (!current || !pending.length) {
      queue.textContent = '';
      queue.classList.add('hidden');
      return;
    }
    const listed = state.threads.find((thread) => thread.id === current.params?.threadId);
    const parts = [];
    if (pending.length > 1) parts.push(String(pending.indexOf(current) + 1) + ' of ' + pending.length + ' pending');
    if (listed) parts.push(threadTitle(listed));
    queue.textContent = parts.join(' · ');
    queue.classList.toggle('hidden', !parts.length);
  }

  async function decideApproval(decision) {
    if (!state.pendingApproval) return;
    const pending = state.pendingApproval;
    try {
      await request('/api/requests/' + encodeURIComponent(pending.id), {
        method: 'POST',
        body: JSON.stringify({ decision }),
      });
    } catch (error) {
      // A 404 means another client resolved it; drop it locally and move on.
      if (!/no longer pending/i.test(error.message || '')) {
        toast(error.message, 'error');
        return;
      }
    }
    state.pendingApprovals.delete(String(pending.id));
    if (state.fleetFilter === 'needs' && !needsInputThreadIds().size) state.fleetFilter = null;
    renderApprovalDrawer();
    renderThreads();
    addEvent(decision.startsWith('accept') ? 'Action approved' : 'Action denied');
  }

  function handleCodexEvent(message) {
    noteLiveEvent();
    const method = message.method || '';
    const params = message.params || {};
    const eventThreadId = params.threadId || params.thread?.id || params.turn?.threadId;
    if (method === 'thread/status/changed' && params.threadId) {
      if (params.status?.type === 'active') state.activeThreadIds.add(params.threadId);
      else { state.activeThreadIds.delete(params.threadId); setCompacting(params.threadId, false); }
      const listed = state.threads.find((thread) => thread.id === params.threadId);
      if (listed) listed.status = params.status;
      renderThreads();
      updateRunStatus();
      if (params.threadId === state.threadId) {
        const running = params.status?.type === 'active';
        state.running = running;
        state.awaitingTurn = running || state.awaitingTurn;
        setRunUi(running);
        $('.send-button').disabled = false;
        if (running) startResyncLoop();
        else {
          scheduleCatchupResync();
        }
      }
    }
    if (method === 'thread/compacted' && eventThreadId) {
      // Deprecated notification, kept for older app-server builds.
      setCompacting(eventThreadId, false);
    }
    if (method === 'thread/queue/changed') {
      const queueThreadId = params.threadId || params.thread?.id;
      if (queueThreadId === state.threadId) refreshThreadQueue();
    }
    if (method === 'turn/started' && eventThreadId) {
      state.activeThreadIds.add(eventThreadId);
      renderThreads();
      updateRunStatus();
    }
    if (method === 'turn/completed' && eventThreadId) {
      state.activeThreadIds.delete(eventThreadId);
      setCompacting(eventThreadId, false);
      renderThreads();
      updateRunStatus();
      if (eventThreadId !== state.threadId) notifyThreadFinished(eventThreadId, params);
    }
    // New Thread has no threadId: foreign item/turn events must not drive
    // its running state or render into its (empty) conversation.
    if (eventThreadId && eventThreadId !== state.threadId) return;
    if (method === 'turn/started') {
      state.turnId = params.turn?.id || params.turnId;
      setRunning(true);
      state.awaitingTurn = true;
      state.progressGroup = null;
      state.progressCount = 0;
      state.itemPhases.clear();
      resetActivity({ preservePlan: false });
      startResyncLoop();
      updateActivity(`turn-${state.turnId}`, { title: 'Turn started', detail: 'Codex is analyzing your request.', kind: 'reasoning', status: 'running' });
    } else if (method === 'item/agentMessage/delta') {
      setRunning(true);
      state.awaitingTurn = true;
      const itemId = params.itemId || params.item?.id || null;
      const phase = String(params.phase || params.item?.phase || state.itemPhases.get(itemId) || 'final_answer').toLowerCase();
      if (state.streamingNode && itemId && state.streamingItemId && itemId !== state.streamingItemId) {
        finalizeStreamingMessage();
      }
      if (!state.streamingNode) {
        state.streamingPhase = phase;
        if (phase === 'commentary') addProgressUpdate('', true);
        else {
          if (state.progressGroup) state.progressGroup.open = false;
          addMessage('assistant', '', true);
        }
      }
      if (itemId) state.streamingItemId = itemId;
      state.streamingNode.textContent += params.delta || '';
      if (phase !== 'commentary') state.pendingAssistantText = state.streamingNode.textContent;
      if (state.followOutput) scrollToLatest();
    } else if (method === 'item/started') {
      const item = params.item || {};
      const type = String(item.type || '').toLowerCase();
      if (type.includes('contextcompaction')) setCompacting(eventThreadId, true);
      setRunning(true);
      if (item.id) state.itemPhases.set(item.id, String(item.phase || '').toLowerCase());
      if ((type.includes('agentmessage') || type.includes('assistant'))
          && state.streamingNode && item.id && state.streamingItemId && item.id !== state.streamingItemId) {
        finalizeStreamingMessage();
      }
      renderActivityItem(item, false);
    } else if (method === 'item/completed') {
      const item = params.item || {};
      renderActivityItem(item, true);
      const type = String(item.type || '').toLowerCase();
      if (type.includes('contextcompaction')) setCompacting(eventThreadId, false);
      const phase = String(item.phase || state.itemPhases.get(item.id) || '').toLowerCase();
      if ((type.includes('agentmessage') || type.includes('assistant')) && state.streamingNode
          && (!item.id || !state.streamingItemId || item.id === state.streamingItemId)) {
        const text = extractText(item);
        if (text && text.length > state.streamingNode.textContent.length) state.streamingNode.textContent = text;
        finalizeStreamingMessage();
      } else if ((type.includes('agentmessage') || type.includes('assistant')) && !state.streamingNode) {
        const text = extractText(item);
        if (text) {
          if (phase === 'commentary') addProgressUpdate(text);
          else addMessage('assistant', text);
        }
      }
    } else if (method === 'turn/completed') {
      markTurnComplete(params);
    } else if (method === 'error') {
      toast(params.error?.message || params.message || 'Codex reported an error', 'error');
      scheduleCatchupResync();
    } else if (method === 'item/reasoning/summaryTextDelta') {
      updateActivity(params.itemId, { title: 'Reasoning summary', append: params.delta || '', kind: 'reasoning', status: 'running' });
    } else if (method === 'item/plan/delta') {
      updateActivity(params.itemId, { title: 'Building a plan', append: params.delta || '', kind: 'reasoning', status: 'running' });
    } else if (method === 'turn/plan/updated') {
      renderPlan(params.plan || [], params.explanation || '');
    } else if (method === 'item/commandExecution/outputDelta') {
      updateActivity(params.itemId, { title: 'Command output', append: params.delta || '', status: 'running' });
    } else if (method === 'item/fileChange/patchUpdated') {
      updateActivity(params.itemId, { title: 'Editing files', detail: describeChanges(params.changes || []), status: 'running' });
    } else if (method === 'turn/diff/updated') {
      updateActivity(`diff-${params.turnId}`, { title: 'Workspace diff updated', detail: params.diff || '', status: 'running' });
    } else if (method === 'thread/tokenUsage/updated') {
      const usage = params.tokenUsage || {};
      noteTokenUsage(usage, { cumulative: true });
    } else if (method === 'account/rateLimits/updated') {
      // Sparse rolling update — merge into last snapshot.
      applyAccountRateLimits(params?.rateLimits || params);
    }
  }

  function connectEvents() {
    if (state.eventSource) {
      try { state.eventSource.close(); } catch { /* ignore */ }
      state.eventSource = null;
    }
    const source = new EventSource('/api/events');
    state.eventSource = source;
    source.onopen = () => {
      state.sseConnectingSince = 0;
      setConnected(true);
      if (state.threadId) resyncThread({ force: true });
    };
    source.onerror = () => {
      setConnected(false, 'Reconnecting…');
      if (state.threadId) resyncThread();
    };
    source.onmessage = ({ data }) => {
      let payload;
      try { payload = JSON.parse(data); }
      catch { return; }
      noteLiveEvent();
      if (payload.type === 'ping') {
        state.lastPingAt = Date.now();
        return;
      }
      if (payload.type === 'connected') {
        state.activeThreadIds = new Set((payload.activeThreads || []).map((active) => active.threadId));
        state.pendingApprovals = new Map();
        for (const pending of payload.pendingRequests || []) {
          if (pending?.id) state.pendingApprovals.set(String(pending.id), pending);
        }
        renderApprovalDrawer();
        renderThreads();
        updateRunStatus();
        state.reconnectEvents = payload.recentEvents || [];
        if (state.threadId) {
          const replay = state.reconnectEvents.filter((entry) => entry.threadId === state.threadId);
          state.reconnectEvents = [];
          for (const entry of replay) handleCodexEvent(entry.event);
        }
        if (state.threadId) resyncThread();
      } else if (payload.type === 'server_request') showApproval(payload.request);
      else if (payload.type === 'codex_event') handleCodexEvent(payload.event);
      else if (payload.type === 'bridge_error') {
        toast(payload.message, 'error');
        setConnected(false, 'Agent offline');
      }
    };
  }

  async function loadModels() {
    try {
      const result = await request('/api/models');
      state.models = (result.data || [])
        .filter((model) => model && (model.model || model.id))
        .map((model) => ({ id: model.model || model.id, name: model.displayName || model.model || model.id, isDefault: Boolean(model.isDefault) }));
    } catch {
      state.models = [];
    }
    renderComposerModels();
  }

  function selectedModel() {
    return $('#composer-model')?.value || '';
  }

  function renderComposerModels() {
    const select = $('#composer-model');
    if (!select) return;
    const previous = select.value;
    select.replaceChildren();
    const fallback = document.createElement('option');
    fallback.value = '';
    fallback.textContent = 'Model · default';
    select.append(fallback);
    for (const model of state.models) {
      const option = document.createElement('option');
      option.value = model.id;
      option.textContent = model.isDefault ? model.name + ' · default' : model.name;
      select.append(option);
    }
    if (previous && [...select.options].some((option) => option.value === previous)) select.value = previous;
    select.classList.toggle('hidden', !state.models.length);
  }

  function syncComposerModel(model) {
    const select = $('#composer-model');
    if (!select) return;
    const prefs = state.prefs || loadPrefs();
    const value = model || prefs.model || '';
    if (value && ![...select.options].some((option) => option.value === value)) {
      const option = document.createElement('option');
      option.value = value;
      option.textContent = value;
      select.append(option);
    }
    select.value = value;
  }

  async function loadProjects() {
    try {
      const result = await request('/api/projects');
      state.projects = Array.isArray(result?.data) ? result.data : [];
    } catch {
      state.projects = [];
    }
  }

  let workspaceResultIndex = -1;
  let worktreeInfoToken = 0;
  let worktreeSearchToken = 0;
  let worktreeResultIndex = -1;

  function workspaceEntries() {
    const entries = [];
    const projectRoots = new Set();
    for (const project of state.projects) {
      const root = project.roots?.[0]?.path;
      if (!root) continue;
      projectRoots.add(root);
      entries.push({ path: root, name: project.name, projectId: project.id, kind: 'project' });
    }
    // A Codex project and its filesystem workspace can share one root. Show the
    // project once; do not append the same path again as a plain folder.
    for (const workspace of state.workspaces) {
      if (projectRoots.has(workspace.path)) continue;
      entries.push({ path: workspace.path, name: workspace.name, kind: 'folder' });
    }
    return entries;
  }

  // 0 exact, 1 prefix, 2 substring, 3 subsequence (fuzzy), -1 no match
  function fuzzyScore(query, text) {
    const q = query.toLowerCase();
    const t = text.toLowerCase();
    if (!q) return 0;
    if (t === q) return 0;
    if (t.startsWith(q)) return 1;
    if (t.includes(q)) return 2;
    // Spaces act as flexible gaps: folder names never contain them.
    const compact = q.replace(/\s+/g, '');
    if (compact && compact !== q) {
      if (t.startsWith(compact)) return 1;
      if (t.includes(compact)) return 2;
    }
    const target = compact || q;
    let matched = 0;
    for (const ch of t) {
      if (ch === target[matched]) matched += 1;
      if (matched === target.length) break;
    }
    return matched === target.length ? 3 : -1;
  }

  let gitWorktreeInfoTimer = null;
  function scheduleGitWorktreeInfo() {
    clearTimeout(gitWorktreeInfoTimer);
    // The composer worktree button is the only consumer; keep its git
    // subprocess off the first-paint critical path.
    gitWorktreeInfoTimer = setTimeout(() => {
      gitWorktreeInfoTimer = null;
      refreshGitWorktreeInfo();
    }, 1200);
  }

  function setWorkspaceChoice(entry, { persist = true } = {}) {
    state.workspaceChoice = entry || null;
    state.cwd = entry?.path || '';
    $('#active-workspace').textContent = state.cwd;
    $('#thread-path').textContent = state.cwd || 'Choose a workspace to begin';
    updateComposerWorkspace();
    scheduleGitWorktreeInfo();
    if (persist) {
      try { localStorage.setItem(WORKSPACE_CHOICE_KEY, JSON.stringify(entry || null)); } catch { /* ignore */ }
    }
  }

  function restoreWorkspaceChoice() {
    // New threads should start where the user last worked, not at the root.
    try {
      const saved = JSON.parse(localStorage.getItem(WORKSPACE_CHOICE_KEY) || 'null');
      if (!saved?.path) return null;
      const entry = workspaceEntries().find((item) => item.path === saved.path
        && (item.projectId || null) === (saved.projectId || null));
      // WebUI-created worktrees are not filesystem workspace roots, but their
      // path remains valid and allowed; preserve the choice across reloads.
      return entry || (saved.kind === 'worktree' ? saved : null);
    } catch { return null; }
  }

  async function refreshGitWorktreeInfo() {
    const token = ++worktreeInfoToken;
    const cwd = state.cwd;
    if (!cwd || state.threadId) {
      state.gitWorktreeInfo = null;
      updateComposerWorkspace();
      return;
    }
    try {
      const result = await request(`/api/worktrees?cwd=${encodeURIComponent(cwd)}`);
      if (worktreeInfoToken !== token) return;
      state.gitWorktreeInfo = result?.isGit ? result : { isGit: false };
    } catch {
      if (worktreeInfoToken !== token) return;
      state.gitWorktreeInfo = { isGit: false };
    }
    updateComposerWorkspace();
  }

  function updateComposerWorkspace() {
    const button = $('#composer-workspace');
    if (!button) return;
    const newThread = !state.threadId;
    // Only a not-yet-created thread can still choose its project/folder.
    button.classList.toggle('hidden', !newThread);
    $('#save-project')?.classList.toggle('hidden', !newThread);
    $('#composer-worktree')?.classList.toggle('hidden', !(newThread && state.gitWorktreeInfo?.isGit));
    const label = button.querySelector('.composer-workspace-name');
    if (label) label.textContent = state.workspaceChoice?.name || 'Choose folder';
  }

  function closeComposerWorktreePopover() {
    $('#composer-worktree-popover')?.classList.add('hidden');
    const input = $('#composer-worktree-search');
    if (input) input.value = '';
    worktreeResultIndex = -1;
  }

  function renderWorktreeBranches() {
    const wrap = $('#composer-worktree-results');
    if (!wrap) return;
    wrap.replaceChildren();
    worktreeResultIndex = -1;
    if (!state.worktreeBranches.length) {
      const empty = document.createElement('p');
      empty.textContent = state.worktreeLoading ? 'Loading branches…' : 'No matching branches';
      wrap.append(empty);
      wrap.classList.remove('hidden');
      return;
    }
    state.worktreeBranches.forEach((branch, index) => {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'workspace-result worktree-result';
      button.dataset.index = index;
      const name = document.createElement('span');
      name.textContent = branch.name;
      const kind = document.createElement('small');
      kind.textContent = `${branch.kind} · ${formatDate(branch.updatedAt * 1000)}`;
      kind.title = branch.commit || '';
      button.append(name, kind);
      button.addEventListener('click', () => createComposerWorktree(branch));
      wrap.append(button);
    });
    wrap.classList.remove('hidden');
  }

  async function loadComposerWorktreeBranches(query = '') {
    const token = ++worktreeSearchToken;
    state.worktreeLoading = true;
    renderWorktreeBranches();
    try {
      const result = await request(`/api/worktrees?cwd=${encodeURIComponent(state.cwd)}&query=${encodeURIComponent(query)}`);
      if (worktreeSearchToken !== token) return;
      state.worktreeBranches = Array.isArray(result?.branches) ? result.branches : [];
      state.gitWorktreeInfo = result?.isGit ? result : { isGit: false };
    } catch {
      if (worktreeSearchToken !== token) return;
      state.worktreeBranches = [];
    } finally {
      if (worktreeSearchToken === token) {
        state.worktreeLoading = false;
        renderWorktreeBranches();
      }
    }
  }

  async function createComposerWorktree(branch) {
    if (state.worktreeCreating) return;
    state.worktreeCreating = true;
    const button = $('#composer-worktree');
    if (button) button.textContent = '…';
    try {
      const result = await request('/api/worktrees', {
        method: 'POST',
        body: JSON.stringify({ cwd: state.gitWorktreeInfo?.root || state.cwd, branch: branch.name }),
      });
      const worktree = result.worktree;
      if (!worktree?.path) throw new Error('Codex WebUI did not return a worktree path');
      const repositoryName = pathBaseName(worktree.root || state.cwd) || 'repository';
      setWorkspaceChoice({
        path: worktree.path,
        name: `${repositoryName}/${worktree.branch}`,
        kind: 'worktree',
      });
      closeComposerWorktreePopover();
      toast(`Worktree created: ${worktree.branch}`);
    } catch (error) {
      toast(error.message, 'error');
    } finally {
      state.worktreeCreating = false;
      if (button) button.textContent = '⎇';
    }
  }

  function closeComposerWorkspacePopover() {
    $('#composer-workspace-popover')?.classList.add('hidden');
    const input = $('#composer-workspace-search');
    if (input) input.value = '';
  }

  function hideWorkspaceResults(wrap) {
    (wrap || $('#composer-workspace-results'))?.classList.add('hidden');
    workspaceResultIndex = -1;
  }

  function highlightWorkspaceResult(index, wrap = $('#composer-workspace-results')) {
    if (!wrap) return;
    const rows = [...wrap.querySelectorAll('.workspace-result')];
    rows.forEach((row) => row.classList.toggle('active', Number(row.dataset.index) === index));
    rows.find((row) => Number(row.dataset.index) === index)?.scrollIntoView({ block: 'nearest' });
  }

  function renderWorkspaceResultsInto(wrap, query, close) {
    if (!wrap) return;
    const q = (query ?? '').trim();
    const entries = workspaceEntries()
      .map((entry) => ({ ...entry, rank: fuzzyScore(q, entry.name) }))
      .filter((entry) => entry.rank >= 0)
      .sort((a, b) => a.rank - b.rank
        || (a.kind === 'project' ? 0 : 1) - (b.kind === 'project' ? 0 : 1)
        || a.name.localeCompare(b.name))
      .slice(0, 60);
    wrap.replaceChildren();
    workspaceResultIndex = -1;
    if (!entries.length) {
      const empty = document.createElement('p');
      empty.textContent = q ? 'No matching folders' : 'No folders yet';
      wrap.append(empty);
    }
    entries.forEach((entry, index) => {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'workspace-result';
      button.dataset.index = index;
      const selected = state.workspaceChoice?.path === entry.path
        && (state.workspaceChoice?.projectId || null) === (entry.projectId || null);
      if (selected) button.classList.add('selected');
      const label = document.createElement('span');
      label.textContent = entry.name;
      const kind = document.createElement('small');
      kind.textContent = entry.kind === 'project' ? 'project' : (pathParts(entry.path).slice(-2, -1).pop() || 'folder');
      kind.title = entry.path;
      button.append(label, kind);
      button.addEventListener('click', () => {
        setWorkspaceChoice(entry);
        (close || (() => hideWorkspaceResults(wrap)))();
      });
      wrap.append(button);
    });
    wrap.classList.remove('hidden');
  }

  async function initialize() {
    try {
      const wantsResume = localStorage.getItem('codex-webui-active-thread');
      // Do not flash the home suggestions while a saved thread loads.
      if (wantsResume) $('#empty-state').classList.add('hidden');
      loadPrefs();
      applyPrefsToUi();
      if (wantsResume) {
        state.threadPrefetch = {
          id: wantsResume,
          at: Date.now(),
          promise: request(`/api/threads/${encodeURIComponent(wantsResume)}`).catch(() => null),
        };
      }
        const [session, workspaces] = await Promise.all([request('/api/session'), request('/api/workspaces')]);
      state.workspaces = workspaces.workspaces || [];
      const projectsReady = loadProjects();
      loadModels().catch(() => {});
      const saved = restoreWorkspaceChoice();
      if (saved) setWorkspaceChoice(saved);
      else {
        const preferred = state.workspaces.find((workspace) => workspace.name === 'media-tool') || state.workspaces[0];
        if (preferred) setWorkspaceChoice({ path: preferred.path, name: preferred.name, kind: 'folder' });
        else setWorkspaceChoice(workspaceEntries()[0] || null);
      }
      connectEvents();
      request('/api/status').then(() => setConnected(true)).catch(() => {});
      const threadsReady = loadThreads();
      await projectsReady;
      const prefs = state.prefs || loadPrefs();
      if (prefs.autoActivity === false) setActivityOpen(false);
      else setActivityOpen(localStorage.getItem('codex-webui-activity-panel') !== 'closed');
      const savedThread = wantsResume;
      let resumable = state.threadPrefetch?.id === savedThread ? { id: savedThread } : null;
      if (!resumable) {
        await threadsReady;
        resumable = state.threads.find((thread) => thread.id === savedThread)
          || state.threads.find((thread) => state.activeThreadIds.has(thread.id));
      }
      if (resumable && !state.navigationChosen) {
        await openThread(resumable.id);
        const replay = state.reconnectEvents.filter((entry) => entry.threadId === resumable.id);
        state.reconnectEvents = [];
        for (const entry of replay) handleCodexEvent(entry.event);
      } else if (wantsResume) {
        // The saved thread is gone; fall back to the home suggestions.
        localStorage.removeItem('codex-webui-active-thread');
        $('#conversation').classList.add('hidden');
        $('#empty-state').classList.remove('hidden');
      }
      await threadsReady;
      refreshAmtStatus().catch(() => {});
      refreshAccountRateLimits().catch(() => {});

      startConnectionWatchdog();
      document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'visible') {
          connectEvents();
          if (state.threadId) resyncThread({ force: true });
          refreshAccountRateLimits().catch(() => {});
        }
      });
      window.addEventListener('focus', () => {
        if (state.threadId) resyncThread();
        refreshAccountRateLimits().catch(() => {});
      });
      window.addEventListener('pageshow', () => {
        if (state.threadId) resyncThread({ force: true });
        connectEvents();
      });
      window.addEventListener('online', () => {
        setConnected(false, 'Connecting?');
        connectEvents();
        if (state.threadId) resyncThread({ force: true });
        refreshAccountRateLimits().catch(() => {});
      });
      window.addEventListener('offline', () => setConnected(false, 'Offline'));
    } catch (error) {
      if (!state.threadId) {
        $('#conversation').classList.add('hidden');
        $('#empty-state').classList.remove('hidden');
      }
      setConnected(false, 'Connection failed');
      toast(error.message, 'error');
    }
  }

  $('#composer-form').addEventListener('submit', (event) => {
    event.preventDefault();
    hideCommands();
    const input = $('#message');
    const text = input.value;
    if (state.running) {
      if (!text.trim() && !state.attachments.length) return;
      const staged = { text, attachments: state.attachments.map((file) => ({ ...file })) };
      input.value = '';
      input.style.height = '';
      queueSubmission(staged);
      return;
    }
    input.value = '';
    input.style.height = '';
    sendMessage(text);
  });
  $('#message').addEventListener('keydown', (event) => {
    const menu = $('#command-menu');
    if (!menu.classList.contains('hidden') && ['ArrowDown', 'ArrowUp', 'Enter', 'Tab', 'Escape'].includes(event.key)) {
      const items = [...menu.querySelectorAll('.command-item')];
      if (event.key === 'Escape') {
        event.preventDefault();
        hideCommands();
        return;
      }
      if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
        event.preventDefault();
        const offset = event.key === 'ArrowDown' ? 1 : -1;
        state.commandIndex = Math.max(0, Math.min(items.length - 1, state.commandIndex + offset));
        items.forEach((item, index) => item.classList.toggle('active', index === state.commandIndex));
        return;
      }
      event.preventDefault();
      const selected = WEBUI_COMMANDS.find((command) => command.name === items[state.commandIndex]?.dataset.name);
      if (selected) runCommand(selected);
      return;
    }
    if (event.key === 'Enter' && !event.shiftKey) {
      event.preventDefault();
      $('#composer-form').requestSubmit();
    }
  });
  $('#message').addEventListener('input', (event) => {
    event.target.style.height = 'auto';
    event.target.style.height = `${Math.min(event.target.scrollHeight, 120)}px`;
    const cursor = event.target.selectionStart || event.target.value.length;
    const slash = event.target.value.slice(0, cursor).match(/(?:^|\s)(\/[^\s]*)$/);
    if (slash) showCommands(slash[1]);
    else hideCommands();
  });

  const composer = $('#composer-form');
  composer.addEventListener('dragover', (event) => {
    event.preventDefault();
    composer.classList.add('drag');
  });
  composer.addEventListener('dragleave', () => composer.classList.remove('drag'));
  composer.addEventListener('drop', async (event) => {
    event.preventDefault();
    composer.classList.remove('drag');
    if (event.dataTransfer?.files?.length) await queueFiles(event.dataTransfer.files);
  });
  $('#message').addEventListener('paste', async (event) => {
    const files = [...(event.clipboardData?.items || [])]
      .filter((item) => item.kind === 'file')
      .map((item) => item.getAsFile())
      .filter(Boolean);
    if (files.length) {
      event.preventDefault();
      await queueFiles(files);
    }
  });
  document.addEventListener('pointerdown', unlockNotifyAudio, { capture: true, once: true });
  document.addEventListener('keydown', unlockNotifyAudio, { capture: true, once: true });
  for (const type of ['pointerdown', 'wheel', 'touchstart', 'touchmove']) {
    $('#conversation').addEventListener(type, () => {
      state.lastUserScrollAt = Date.now();
    }, { passive: true, capture: true });
  }
  $('#conversation').addEventListener('scroll', () => {
    state.followOutput = nearConversationBottom();
    rememberThreadScroll();
    updateJumpButton();
    maybeLoadOlder();
  }, { passive: true });
  $('#jump-latest').addEventListener('click', () => scrollToLatest('smooth'));
  $('#jump-user-prev').addEventListener('click', () => jumpUserMessage(-1));
  $('#jump-user-next').addEventListener('click', () => jumpUserMessage(1));
  document.addEventListener('keydown', (event) => {
    if (!event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return;
    const conversation = $('#conversation');
    if (!conversation || conversation.classList.contains('hidden')) return;
    event.preventDefault();
    jumpUserMessage(event.key === 'ArrowUp' ? -1 : 1);
  });
  $('#activity-toggle').addEventListener('click', () => {
    setActivityOpen(!$('.workspace').classList.contains('activity-open'));
  });
  $('#running-banner')?.addEventListener('click', () => {
    setActivityOpen(!$('.workspace').classList.contains('activity-open'));
  });
  $('#close-activity').addEventListener('click', () => setActivityOpen(false));
  const composerWorkspaceButton = $('#composer-workspace');
  composerWorkspaceButton?.addEventListener('click', (event) => {
    event.preventDefault();
    const popover = $('#composer-workspace-popover');
    if (!popover) return;
    if (!popover.classList.contains('hidden')) {
      closeComposerWorkspacePopover();
      return;
    }
    closeComposerWorktreePopover();
    popover.classList.remove('hidden');
    const input = $('#composer-workspace-search');
    input.value = '';
    renderWorkspaceResultsInto($('#composer-workspace-results'), '', closeComposerWorkspacePopover);
    input.focus();
  });
  $('#composer-worktree')?.addEventListener('click', (event) => {
    event.preventDefault();
    const popover = $('#composer-worktree-popover');
    if (!popover) return;
    if (!popover.classList.contains('hidden')) {
      closeComposerWorktreePopover();
      return;
    }
    closeComposerWorkspacePopover();
    popover.classList.remove('hidden');
    const input = $('#composer-worktree-search');
    input.value = '';
    loadComposerWorktreeBranches('').catch(() => {});
    input.focus();
  });
  const composerWorktreeInput = $('#composer-worktree-search');
  if (composerWorktreeInput) {
    composerWorktreeInput.addEventListener('input', () => loadComposerWorktreeBranches(composerWorktreeInput.value).catch(() => {}));
    composerWorktreeInput.addEventListener('keydown', (event) => {
      const rows = [...document.querySelectorAll('#composer-worktree-results .workspace-result')];
      if (event.key === 'Escape') {
        event.preventDefault();
        closeComposerWorktreePopover();
        composerWorktreeInput.blur();
      } else if (event.key === 'Enter') {
        event.preventDefault();
        const index = worktreeResultIndex >= 0 ? worktreeResultIndex : 0;
        rows.find((row) => Number(row.dataset.index) === index)?.click();
      } else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
        event.preventDefault();
        if (!rows.length) return;
        if (event.key === 'ArrowDown') worktreeResultIndex = Math.min(worktreeResultIndex + 1, rows.length - 1);
        else worktreeResultIndex = Math.max(worktreeResultIndex - 1, 0);
        rows.forEach((row) => row.classList.toggle('active', Number(row.dataset.index) === worktreeResultIndex));
        rows.find((row) => Number(row.dataset.index) === worktreeResultIndex)?.scrollIntoView({ block: 'nearest' });
      }
    });
    composerWorktreeInput.addEventListener('blur', () => {
      setTimeout(closeComposerWorktreePopover, 150);
    });
  }
  const composerWorkspaceInput = $('#composer-workspace-search');
  if (composerWorkspaceInput) {
    composerWorkspaceInput.addEventListener('focus', () => renderWorkspaceResultsInto($('#composer-workspace-results'), composerWorkspaceInput.value, closeComposerWorkspacePopover));
    composerWorkspaceInput.addEventListener('input', () => renderWorkspaceResultsInto($('#composer-workspace-results'), composerWorkspaceInput.value, closeComposerWorkspacePopover));
    composerWorkspaceInput.addEventListener('keydown', (event) => {
      const rows = [...document.querySelectorAll('#composer-workspace-results .workspace-result')];
      if (event.key === 'Escape') {
        event.preventDefault();
        closeComposerWorkspacePopover();
        composerWorkspaceInput.blur();
      } else if (event.key === 'Enter') {
        event.preventDefault();
        const index = workspaceResultIndex >= 0 ? workspaceResultIndex : 0;
        rows.find((row) => Number(row.dataset.index) === index)?.click();
      } else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
        event.preventDefault();
        if (!rows.length) return;
        if (event.key === 'ArrowDown') workspaceResultIndex = Math.min(workspaceResultIndex + 1, rows.length - 1);
        else workspaceResultIndex = Math.max(workspaceResultIndex - 1, 0);
        highlightWorkspaceResult(workspaceResultIndex);
      }
    });
    composerWorkspaceInput.addEventListener('blur', () => {
      setTimeout(() => {
        closeComposerWorkspacePopover();
        composerWorkspaceInput.value = '';
      }, 150);
    });
  }

  $('#save-project')?.addEventListener('click', async () => {
    const root = state.cwd;
    if (!root) return;
    if (state.workspaceChoice?.projectId) return toast('This folder is already a project');
    const fallback = pathBaseName(root) || 'Project';
    const name = window.prompt('Project name', fallback);
    if (name == null || !name.trim()) return;
    try {
      const result = await request('/api/projects', {
        method: 'POST',
        body: JSON.stringify({ name: name.trim(), root }),
      });
      await loadProjects();
      const project = result.project;
      if (project) setWorkspaceChoice({ path: project.roots?.[0]?.path || root, name: project.name, projectId: project.id });
      renderThreads();
      toast(`Project created: ${name.trim()}`);
    } catch (error) {
      toast(error.message, 'error');
    }
  });
  $('#new-thread').addEventListener('click', newThread);
  $('#refresh-threads').addEventListener('click', loadThreads);
  $('#fleet-working')?.addEventListener('click', () => setFleetFilter('working'));
  $('#fleet-needs')?.addEventListener('click', () => setFleetFilter('needs'));
  function openSidebar() {
    const sidebar = $('#sidebar');
    if (sidebar.classList.contains('open')) return;
    sidebar.classList.add('open');
    // The drawer is the thread board: refresh it every time it becomes visible.
    loadThreads();
  }

  $('#open-sidebar').addEventListener('click', () => {
    const sidebar = $('#sidebar');
    if (sidebar.classList.contains('open')) sidebar.classList.remove('open');
    else openSidebar();
  });
  $('#close-sidebar').addEventListener('click', () => $('#sidebar').classList.remove('open'));
  document.addEventListener('click', (event) => {
    const sidebar = $('#sidebar');
    if (!sidebar.classList.contains('open')) return;
    // The open button handles its own toggle; every other tap outside closes the drawer.
    if (sidebar.contains(event.target) || event.target.closest?.('#open-sidebar')) return;
    sidebar.classList.remove('open');
  });
  // Left-edge swipe opens the drawer, like native mobile apps.
  const mobileLayout = window.matchMedia('(max-width: 760px)');
  let edgeSwipe = null;
  document.addEventListener('touchstart', (event) => {
    edgeSwipe = null;
    if (event.touches.length !== 1 || !mobileLayout.matches) return;
    const touch = event.changedTouches[0];
    if (touch.clientX <= 32) edgeSwipe = { id: touch.identifier, x: touch.clientX, y: touch.clientY };
  }, { passive: true });
  document.addEventListener('touchmove', (event) => {
    if (!edgeSwipe) return;
    const touch = [...event.touches].find((t) => t.identifier === edgeSwipe.id);
    if (!touch) return;
    const dx = touch.clientX - edgeSwipe.x;
    const dy = touch.clientY - edgeSwipe.y;
    // Horizontal-dominant swipe: vertical drags (scrolling) must not trigger.
    if (dx > 48 && Math.abs(dx) > Math.abs(dy) * 2) {
      edgeSwipe = null;
      openSidebar();
    }
  }, { passive: true });
  document.addEventListener('touchend', (event) => {
    if (edgeSwipe && [...event.changedTouches].some((t) => t.identifier === edgeSwipe.id)) edgeSwipe = null;
  }, { passive: true });
  $('#session-search')?.addEventListener('input', () => renderThreads());
  $('#message')?.addEventListener('input', () => saveDraft());
  const prefsModal = $('#prefs-modal');
  const galleryModal = $('#gallery-modal');
  let galleryItems = [];

  function humanSize(bytes) {
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1048576) return `${(bytes / 1024).toFixed(1)} KB`;
    return `${(bytes / 1048576).toFixed(1)} MB`;
  }
  function renderGallery() {
    const grid = $('#gallery-grid');
    if (!grid) return;
    const filter = $('#gallery-filter')?.value || 'all';
    const files = galleryItems.filter((file) => filter === 'all' || (filter === 'images' ? file.isImage : !file.isImage));
    grid.replaceChildren();
    if (!files.length) {
      const empty = document.createElement('p'); empty.className = 'prefs-hint'; empty.textContent = 'No matching files yet.'; grid.append(empty); return;
    }
    for (const file of files) {
      const card = document.createElement('article'); card.className = 'gallery-card';
      const preview = document.createElement('a'); preview.className = 'gallery-preview';
      preview.href = file.isImage ? `/api/image?path=${encodeURIComponent(file.path)}` : `/api/file?path=${encodeURIComponent(file.path)}`;
      preview.target = '_blank'; preview.rel = 'noopener';
      if (file.isImage && file.mimeType !== 'image/svg+xml') {
        const img = document.createElement('img'); img.src = preview.href; img.alt = file.name; img.loading = 'lazy'; preview.append(img);
      } else preview.textContent = file.isImage ? '▧' : '▤';
      const meta = document.createElement('div'); meta.className = 'gallery-meta';
      const name = document.createElement('div'); name.className = 'gallery-name'; name.title = file.name; name.textContent = file.name;
      const detail = document.createElement('div'); detail.className = 'gallery-detail'; detail.textContent = `${file.source} · ${humanSize(file.size)}`;
      const actions = document.createElement('div'); actions.className = 'gallery-actions';
      const open = document.createElement('a'); open.href = preview.href; open.target = '_blank'; open.rel = 'noopener'; open.textContent = 'Open';
      const download = document.createElement('a'); download.href = `/api/file?path=${encodeURIComponent(file.path)}`; download.textContent = 'Download';
      actions.append(open, download); meta.append(name, detail, actions); card.append(preview, meta); grid.append(card);
    }
  }
  async function loadGallery() {
    const result = await request(`/api/gallery?cwd=${encodeURIComponent(state.cwd || '')}`);
    galleryItems = result.files || []; renderGallery();
  }
  function openGallery() {
    galleryModal?.classList.remove('hidden');
    loadGallery().catch((error) => toast(error.message, 'error'));
  }

  function openPrefsModal() {
    if (!prefsModal) return;
    applyPrefsToUi();
    refreshAmtStatus().catch(() => {});
    prefsModal.classList.remove('hidden');
    $('#close-prefs')?.focus();
  }
  function closePrefsModal() {
    prefsModal?.classList.add('hidden');
  }

  function savePrefsFromForm() {
    const partial = {
      autoScroll: Boolean($('#pref-auto-scroll')?.checked),
      autoActivity: Boolean($('#pref-auto-activity')?.checked),
      density: $('#pref-density')?.value || 'comfortable',
      theme: $('#pref-theme')?.value || 'auto',
      accent: $('#pref-accent')?.value || 'green',
      amtToolsEnabled: Boolean($('#pref-amt-tools-enabled')?.checked),
      permissionMode: $('#pref-permission-mode')?.value ?? '',
    };
    setWorkspaceSystemPrompt($('#pref-system-prompt')?.value || '');
    savePrefs(partial);
    toast('Preferences saved');
  }

  async function refreshAmtStatus() {
    const statusEl = $('#pref-amt-status');
    const toolsWrap = $('#pref-amt-tools');
    const toolsList = $('#pref-amt-tools-list');
    try {
      const result = await request('/api/amt/status');
      if (!result.connected) {
        state.amtStatus = { connected: false };
        if (statusEl) {
          statusEl.className = 'prefs-amt-status';
          statusEl.textContent = result.message || 'Not connected';
        }
        toolsWrap?.classList.add('hidden');
            return result;
      }
      state.amtStatus = { connected: true, ...result };
      if (statusEl) {
        statusEl.className = 'prefs-amt-status ok';
        const rem = result.usage?.remaining ?? '—';
        const lim = result.usage?.limit ?? '—';
        const used = result.usage?.used_today ?? '—';
        const cr = result.credit_balance?.total ?? result.usage_credits ?? '—';
        statusEl.textContent = `Connected (${result.key_prefix || 'key'}) · plan ${result.plan || 'free'} · ${used}/${lim} today (${rem} left) · ${cr} credits`;
      }
      if (toolsWrap && toolsList && Array.isArray(result.tools)) {
        toolsWrap.classList.remove('hidden');
        toolsList.replaceChildren();
        for (const tool of result.tools.slice(0, 40)) {
          const row = document.createElement('div');
          row.className = 'prefs-tool';
          const left = document.createElement('div');
          const name = document.createElement('b');
          name.textContent = tool.id || tool.name || 'tool';
          const desc = document.createElement('div');
          desc.style.color = 'var(--muted)';
          desc.style.fontSize = '.72rem';
          desc.textContent = tool.description || '';
          left.append(name, desc);
          const tier = document.createElement('span');
          const t = String(tool.tier || 'free').toLowerCase();
          tier.className = `tier ${t === 'free' ? 'free' : 'paid'}`;
          tier.textContent = t;
          row.append(left, tier);
          toolsList.append(row);
        }
      }
        return result;
    } catch (error) {
      state.amtStatus = { connected: false };
      if (statusEl) {
        statusEl.className = 'prefs-amt-status err';
        statusEl.textContent = error.message || 'Could not load AMT status (restart WebUI if routes are new)';
      }
        throw error;
    }
  }

  async function saveAmtKey() {
    const key = ($('#pref-amt-key')?.value || '').trim();
    if (!key) {
      toast('Paste an mt_ agent key first', 'error');
      return;
    }
    await request('/api/amt/connect', { method: 'POST', body: JSON.stringify({ key }) });
    if ($('#pref-amt-key')) $('#pref-amt-key').value = '';
    toast('AMT key saved on this machine');
    await refreshAmtStatus();
  }

  async function clearAmtKey() {
    await request('/api/amt/connect', { method: 'DELETE', body: '{}' });
    state.amtStatus = { connected: false };
    $('#pref-amt-tools')?.classList.add('hidden');
    const statusEl = $('#pref-amt-status');
    if (statusEl) {
      statusEl.className = 'prefs-amt-status';
      statusEl.textContent = 'Disconnected';
    }
    toast('AMT disconnected');
  }

  $('#open-prefs')?.addEventListener('click', openPrefsModal);
  $('#close-gallery')?.addEventListener('click', () => galleryModal?.classList.add('hidden'));
  $('#refresh-gallery')?.addEventListener('click', () => loadGallery().catch((e) => toast(e.message, 'error')));
  $('#gallery-filter')?.addEventListener('change', renderGallery);
  galleryModal?.addEventListener('click', (event) => { if (event.target === galleryModal) galleryModal.classList.add('hidden'); });
  $('#close-prefs')?.addEventListener('click', closePrefsModal);
  prefsModal?.addEventListener('click', (event) => {
    if (event.target === prefsModal) closePrefsModal();
  });
  $('#pref-save')?.addEventListener('click', () => {
    savePrefsFromForm();
    closePrefsModal();
  });
  $('#pref-amt-save')?.addEventListener('click', () => {
    saveAmtKey().catch((e) => toast(e.message, 'error'));
  });
  $('#pref-amt-clear')?.addEventListener('click', () => {
    clearAmtKey().catch((e) => toast(e.message, 'error'));
  });
  $('#pref-amt-refresh')?.addEventListener('click', () => {
    refreshAmtStatus().catch((e) => toast(e.message, 'error'));
  });
  $('#pref-theme')?.addEventListener('change', () => {
    applyTheme($('#pref-theme').value);
  });
  $('#composer-model')?.addEventListener('change', () => {
    const prefs = state.prefs || loadPrefs();
    prefs.model = selectedModel();
    try { localStorage.setItem(PREFS_KEY, JSON.stringify({ ...prefs, model: selectedModel() })); } catch { /* ignore */ }
  });
  $('#pref-accent')?.addEventListener('change', () => {
    document.body.dataset.accent = $('#pref-accent').value || 'green';
  });
  const mermaidModal = $('#mermaid-modal');
  const mermaidViewer = $('#mermaid-viewer');
  function closeMermaidModal() {
    mermaidModal?.classList.add('hidden');
    mermaidViewer?.replaceChildren();
    mermaidPointers.clear();
    mermaidPan = null;
    mermaidPinch = null;
    mermaidViewer?.classList.remove('dragging');
    const focus = mermaidModalReturnFocus;
    mermaidModalReturnFocus = null;
    focus?.focus?.();
  }
  $('#close-mermaid')?.addEventListener('click', closeMermaidModal);
  mermaidModal?.addEventListener('click', (event) => {
    if (event.target === mermaidModal) closeMermaidModal();
  });
  $('#mermaid-zoom-in')?.addEventListener('click', () => zoomMermaid(1.15));
  $('#mermaid-zoom-out')?.addEventListener('click', () => zoomMermaid(1 / 1.15));
  $('#mermaid-zoom-reset')?.addEventListener('click', resetMermaidZoom);
  mermaidViewer?.addEventListener('wheel', (event) => {
    event.preventDefault();
    const factor = event.deltaY < 0 ? 1.1 : 1 / 1.1;
    zoomMermaid(factor, { x: event.clientX, y: event.clientY });
  }, { passive: false });

  function mermaidPointerPoint(event) {
    return { x: event.clientX, y: event.clientY };
  }
  function mermaidPointerDistance() {
    const points = [...mermaidPointers.values()];
    return Math.hypot(points[0].x - points[1].x, points[0].y - points[1].y);
  }
  function mermaidPointerMidpoint() {
    const points = [...mermaidPointers.values()];
    return {
      x: (points[0].x + points[1].x) / 2,
      y: (points[0].y + points[1].y) / 2,
    };
  }
  function startMermaidPinch() {
    const svg = mermaidViewer?.querySelector('svg');
    if (!svg || mermaidPointers.size < 2) return;
    const rect = svg.getBoundingClientRect();
    const midpoint = mermaidPointerMidpoint();
    const center = {
      x: rect.x + rect.width / 2 - mermaidZoomState.x,
      y: rect.y + rect.height / 2 - mermaidZoomState.y,
    };
    mermaidPinch = {
      distance: mermaidPointerDistance(),
      scale: mermaidZoomState.scale,
      center,
      point: {
        x: center.x + (midpoint.x - center.x - mermaidZoomState.x) / mermaidZoomState.scale,
        y: center.y + (midpoint.y - center.y - mermaidZoomState.y) / mermaidZoomState.scale,
      },
    };
  }
  function startMermaidPan(event) {
    mermaidPan = {
      x: mermaidZoomState.x,
      y: mermaidZoomState.y,
      pointer: mermaidPointerPoint(event),
    };
  }
  mermaidViewer?.addEventListener('pointerdown', (event) => {
    if (event.target.closest?.('button, a')) return;
    if (event.pointerType === 'mouse' && event.button !== 0) return;
    event.preventDefault();
    mermaidPointers.set(event.pointerId, mermaidPointerPoint(event));
    try { mermaidViewer.setPointerCapture(event.pointerId); } catch { /* synthetic or inactive pointer */ }
    if (mermaidPointers.size === 1) startMermaidPan(event);
    else if (mermaidPointers.size === 2) {
      mermaidPan = null;
      startMermaidPinch();
    }
    mermaidViewer.classList.add('dragging');
  });
  mermaidViewer?.addEventListener('pointermove', (event) => {
    if (!mermaidPointers.has(event.pointerId)) return;
    mermaidPointers.set(event.pointerId, mermaidPointerPoint(event));
    if (mermaidPointers.size >= 2 && mermaidPinch) {
      const distance = mermaidPointerDistance();
      const midpoint = mermaidPointerMidpoint();
      const scale = Math.min(5, Math.max(0.25, mermaidPinch.scale * distance / mermaidPinch.distance));
      mermaidZoomState.scale = scale;
      mermaidZoomState.x = midpoint.x - mermaidPinch.center.x - (mermaidPinch.point.x - mermaidPinch.center.x) * scale;
      mermaidZoomState.y = midpoint.y - mermaidPinch.center.y - (mermaidPinch.point.y - mermaidPinch.center.y) * scale;
      applyMermaidZoom();
    } else if (mermaidPan) {
      const point = mermaidPointerPoint(event);
      mermaidZoomState.x = mermaidPan.x + point.x - mermaidPan.pointer.x;
      mermaidZoomState.y = mermaidPan.y + point.y - mermaidPan.pointer.y;
      applyMermaidZoom();
    }
  });
  function endMermaidPointer(event) {
    mermaidPointers.delete(event.pointerId);
    if (mermaidPointers.size < 2) mermaidPinch = null;
    if (mermaidPointers.size === 1) {
      const remaining = [...mermaidPointers.values()][0];
      startMermaidPan({
        clientX: remaining.x,
        clientY: remaining.y,
        pointerId: [...mermaidPointers.keys()][0],
      });
    }
    if (!mermaidPointers.size) {
      mermaidPan = null;
      mermaidViewer?.classList.remove('dragging');
    }
  }
  mermaidViewer?.addEventListener('pointerup', endMermaidPointer);
  mermaidViewer?.addEventListener('pointercancel', endMermaidPointer);

  document.addEventListener('keydown', (event) => {
    if (mermaidModal && !mermaidModal.classList.contains('hidden')) {
      if (event.key === '+' || event.key === '=') {
        event.preventDefault();
        zoomMermaid(1.15);
        return;
      }
      if (event.key === '-' || event.key === '_') {
        event.preventDefault();
        zoomMermaid(1 / 1.15);
        return;
      }
      if (event.key === '0') {
        event.preventDefault();
        resetMermaidZoom();
        return;
      }
    }
    if (event.key !== 'Escape') return;
    if (mermaidModal && !mermaidModal.classList.contains('hidden')) closeMermaidModal();
    if (prefsModal && !prefsModal.classList.contains('hidden')) closePrefsModal();
    if (galleryModal && !galleryModal.classList.contains('hidden')) galleryModal.classList.add('hidden');
  });

  $('#logout').addEventListener('click', async () => {
    await request('/api/logout', { method: 'POST', body: '{}' });
    location.href = '/login.html';
  });
  $('#interrupt').addEventListener('click', async () => {
    if (!state.threadId || !state.turnId) return;
    const button = $('#interrupt');
    if (!state.stopArmTimer) {
      button.classList.add('armed');
      button.textContent = 'Confirm stop';
      state.stopArmedAt = Date.now();
      state.stopArmTimer = setTimeout(resetStopConfirm, 5000);
      return;
    }
    if (Date.now() - state.stopArmedAt < 350) return; // a rapid double-tap is still one intent
    resetStopConfirm();
    await interruptTurn();
  });
  document.addEventListener('click', (event) => {
    if (state.stopArmTimer && !event.target.closest?.('#interrupt')) resetStopConfirm();
  });
  $$('.suggestions button').forEach((button) => button.addEventListener('click', () => sendMessage(button.dataset.prompt)));
  $$('.approval-actions button').forEach((button) => button.addEventListener('click', () => decideApproval(button.dataset.decision)));
  migrateLegacyQueue();
  initialize();
}
