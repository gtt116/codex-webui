'use strict';

// Minimal stand-in for `codex app-server` used by test/e2e/run_mock.py.
// Speaks the same newline-delimited JSON protocol the WebUI bridge expects.

const path = require('node:path');

const CWD = process.env.MOCK_CWD || process.cwd();
const THREAD_COUNT = Math.max(4, Number(process.env.MOCK_THREADS || 12));
const APPROVAL_ID = 9001;
const HISTORY_PAIRS = Number(process.env.MOCK_HISTORY || 6);
const GROW_ON_RESYNC = process.env.MOCK_GROW_ON_RESYNC === '1';
const readCounts = new Map();
const now = Math.floor(Date.now() / 1000);

const cwds = ['alpha', 'beta', 'gamma', 'delta'].map((name) => path.join(CWD, name));

const threads = [];
for (let i = 1; i <= THREAD_COUNT; i += 1) {
  threads.push({
    id: 'mock-t' + i,
    title: 'Mock thread ' + i,
    preview: 'mock thread ' + i,
    cwd: cwds[(i - 1) % cwds.length],
    status: { type: i === 1 ? 'active' : 'idle' },
    updatedAt: now - i * 60,
    section: i === 2 ? { name: 'Pinned' } : null,
  });
}
threads.push({
  id: 'mock-timeout',
  title: 'Mock timeout thread',
  preview: 'thread read never returns in time',
  cwd: cwds[0],
  status: { type: 'idle' },
  updatedAt: now - 30,
});

let seq = 1;
const turns = new Map();

function send(message) {
  process.stdout.write(JSON.stringify(message) + '\n');
}

function notify(method, params) {
  send({ method, params });
}

function reply(id, result) {
  send({ id, result });
}

function setStatus(thread, type) {
  thread.status = { type };
  notify('thread/status/changed', { threadId: thread.id, status: { type } });
}

function historyFor(thread) {
  const turns = [];
  for (let i = 0; i < HISTORY_PAIRS; i += 1) {
    turns.push({
      id: 'hist-' + i,
      status: 'completed',
      items: [
        { type: 'userMessage', text: 'history user line ' + i },
        { type: 'agentMessage', text: thread.title + ' reply ' + i },
      ],
    });
  }
  if (thread.id === 'mock-t1') turns.push({ id: 'active-' + thread.id, status: 'inProgress', items: [] });
  return turns;
}

function historyNow(thread) {
  const turns = historyFor(thread);
  if (thread && GROW_ON_RESYNC && (readCounts.get(thread.id) || 0) > 1) {
    turns.push({
      id: 'extra-turn',
      status: 'completed',
      items: [
        { type: 'userMessage', text: 'new question' },
        { type: 'agentMessage', text: 'new answer' },
      ],
    });
  }
  return turns;
}

function endTurn(threadId, status = 'completed') {
  const state = turns.get(threadId);
  if (state) {
    clearTimeout(state.timer);
    clearInterval(state.deltaTimer);
    turns.delete(threadId);
  }
  const thread = threads.find((entry) => entry.id === threadId);
  if (thread) setStatus(thread, 'idle');
  notify('turn/completed', {
    threadId,
    turn: { id: state?.id || 'turn', status: { type: status } },
  });
}

function startTurn(threadId, input, turnId) {
  const text = (Array.isArray(input) ? input : [])
    .map((item) => (typeof item?.text === 'string' ? item.text : ''))
    .join(' ');
  const thread = threads.find((entry) => entry.id === threadId);
  if (!thread) return;
  const id = turnId || 'turn-' + (seq += 1);
  const itemId = 'item-' + (seq += 1);
  const state = { id, text, timer: null, deltaTimer: null };
  turns.set(threadId, state);
  setStatus(thread, 'active');
  notify('turn/started', { threadId, turn: { id, status: { type: 'inProgress' } } });

  if (/e2e-filter\.txt/.test(text)) {
    // Approval-driven scenario: the client must answer request 9001.
    state.timer = setTimeout(() => {
      send({
        id: APPROVAL_ID,
        method: 'item/commandExecution/requestApproval',
        params: { threadId, turnId: id, itemId, command: 'touch e2e-filter.txt' },
      });
    }, 700);
    return;
  }

  if (/notify-done/.test(text)) {
    state.timer = setTimeout(() => endTurn(threadId, 'completed'), 700);
    return;
  }

  if (/echo webui-banner-e2e/.test(text)) {
    state.timer = setTimeout(() => {
      notify('item/started', {
        threadId,
        turnId: id,
        item: { id: itemId, type: 'commandExecution', command: 'echo webui-banner-e2e', status: 'inProgress' },
      });
      state.timer = setTimeout(() => {
        notify('item/completed', {
          threadId,
          turnId: id,
          item: { id: itemId, type: 'commandExecution', command: 'echo webui-banner-e2e', status: 'completed', aggregatedOutput: 'webui-banner-e2e' },
        });
        endTurn(threadId, 'completed');
      }, 2600);
    }, 300);
    return;
  }

  // Default: a long-running turn that only ends on interrupt (or after 2 min).
  notify('item/started', {
    threadId,
    turnId: id,
    item: { id: itemId, type: 'agentMessage', text: '', phase: 'final_answer' },
  });
  let count = 0;
  state.deltaTimer = setInterval(() => {
    count += 1;
    notify('item/agentMessage/delta', {
      threadId,
      turnId: id,
      itemId,
      delta: ' streamed line ' + count,
      phase: 'final_answer',
    });
    if (count >= 800) endTurn(threadId, 'completed');
  }, 150);
}

const rl = require('node:readline').createInterface({ input: process.stdin });
rl.on('line', (line) => {
  let message;
  try {
    message = JSON.parse(line);
  } catch {
    return;
  }
  if (message.id !== undefined && !message.method) {
    // Response from the WebUI to one of our server requests (approval).
    if (String(message.id) === String(APPROVAL_ID)) {
      const pending = [...turns.keys()][0];
      if (pending) setTimeout(() => endTurn(pending, 'completed'), 250);
    }
    return;
  }
  if (message.id === undefined || !message.method) return;
  const params = message.params || {};
  switch (message.method) {
    case 'initialize':
      reply(message.id, {});
      break;
    case 'model/list':
      reply(message.id, { data: [
        { id: 'mock-a', model: 'mock-a', displayName: 'Mock Model A', isDefault: true, hidden: false, supportedReasoningEfforts: [] },
        { id: 'mock-b', model: 'mock-b', displayName: 'Mock Model B', isDefault: false, hidden: false, supportedReasoningEfforts: [] },
      ], nextCursor: null });
      break;
    case 'project/list':
      reply(message.id, { data: [] });
      break;
    case 'thread/list':
      reply(message.id, { data: threads, nextCursor: null });
      break;
    case 'thread/read': {
      const thread = threads.find((entry) => entry.id === params.threadId);
      if (params.threadId === 'mock-timeout') {
        setTimeout(() => reply(message.id, { thread: { ...thread, turns: [] } }), 500);
        return;
      }
      const count = (readCounts.get(params.threadId) || 0) + 1;
      readCounts.set(params.threadId, count);
      const turns = params.includeTurns && thread ? historyNow(thread) : [];
      reply(message.id, {
        thread: thread ? { ...thread, turns } : { id: params.threadId, turns: [], status: { type: 'idle' } },
      });
      break;
    }
    case 'thread/turns/list': {
      const thread = threads.find((entry) => entry.id === params.threadId);
      const all = thread ? historyNow(thread) : [];
      const start = params.cursor ? Math.max(0, Math.min(all.length, Number(params.cursor) || 0)) : all.length;
      const limit = Math.max(1, Math.min(100, Number(params.limit) || 30));
      const from = Math.max(0, start - limit);
      reply(message.id, {
        data: all.slice(from, start).reverse(),
        nextCursor: from > 0 ? String(from) : null,
        backwardsCursor: String(start),
      });
      break;
    }
    case 'thread/start': {
      const thread = {
        id: 'mock-new-' + (seq += 1),
        title: 'New thread',
        preview: '',
        cwd: params.cwd || CWD,
        status: { type: 'idle' },
        updatedAt: Math.floor(Date.now() / 1000),
        turns: [],
      };
      threads.unshift(thread);
      reply(message.id, { thread });
      break;
    }
    case 'thread/resume':
    case 'thread/compact/start':
    case 'review/start':
    case 'thread/queue/delete':
    case 'turn/steer':
      reply(message.id, {});
      break;
    case 'thread/queue/list':
      reply(message.id, { data: [], nextCursor: null });
      break;
    case 'thread/queue/add':
      reply(message.id, { queuedSubmission: { id: 'mock-queued-' + (seq += 1), input: params.input || [] } });
      break;
    case 'turn/start': {
      const turnId = 'turn-' + (seq += 1);
      globalThis.__lastTurnModel = params.model || null;
      reply(message.id, { turn: { id: turnId } });
      startTurn(params.threadId, params.input, turnId);
      break;
    }
    case 'turn/interrupt':
      endTurn(params.threadId, 'interrupted');
      reply(message.id, {});
      break;
    case 'account/rateLimits/read':
      reply(message.id, {});
      break;
    default:
      reply(message.id, {});
      break;
  }
});
