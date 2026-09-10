import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import vm from 'node:vm';

const root = resolve(import.meta.dirname, '..');
const html = readFileSync(resolve(root, 'local_chat_ui.html'), 'utf8');

function externalScriptSources() {
  return [...html.matchAll(/<script\s+[^>]*src="([^"]+)"[^>]*>\s*<\/script>/g)]
    .map((match) => match[1].split(/[?#]/, 1)[0]);
}

function loadApp() {
  const window = { LocalChatAI: {}, addEventListener() {} };
  const context = vm.createContext({
    window,
    document: { getElementById() { return null; }, addEventListener() {} },
    console,
    Blob,
    URL,
    AbortController,
    DOMException,
    TextDecoder,
    TextEncoder,
    setTimeout,
    clearTimeout,
    requestAnimationFrame(callback) {
      return setTimeout(() => callback(Date.now()), 0);
    },
    cancelAnimationFrame(handle) {
      clearTimeout(handle);
    },
    matchMedia() { return { matches: false }; },
  });
  for (const file of externalScriptSources()) {
    new vm.Script(readFileSync(resolve(root, file), 'utf8'), { filename: file }).runInContext(context);
  }
  return context;
}

function chat(id, messageTimes, overrides = {}) {
  return {
    id,
    pinned: false,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    messages: messageTimes.map((createdAt, index) => ({
      id: `${id}-message-${index}`,
      role: 'user',
      content: id,
      createdAt,
    })),
    ...overrides,
  };
}

const context = loadApp();
const state = context.window.LocalChatAI.app.state;
const a = chat('chat-a', ['2026-09-01T10:00:00.000Z'], { updatedAt: '2026-09-02T10:00:00.000Z' });
const b = chat('chat-b', ['2026-08-01T10:00:00.000Z'], { updatedAt: '2026-09-10T10:00:00.000Z' });
state.chats = [a, b];
const sourceOrder = state.chats.slice();

const sortedChats = () => {
  const result = context.sortChats();
  return Array.isArray(result) ? result : state.chats;
};

let ordered = sortedChats();
assert.deepEqual(ordered.map((item) => item.id), ['chat-a', 'chat-b'], 'selection/settings updatedAt must not outrank the latest message');
assert.deepEqual(state.chats, sourceOrder, 'sorting for render must not mutate the state array');

state.currentChatId = b.id;
b.updatedAt = '2026-09-11T10:00:00.000Z';
ordered = sortedChats();
assert.deepEqual(ordered.map((item) => item.id), ['chat-a', 'chat-b'], 'opening a chat or changing settings must keep message order');

b.messages.push({ id: 'chat-b-new', role: 'user', content: 'new message', createdAt: '2026-09-12T10:00:00.000Z' });
ordered = sortedChats();
assert.deepEqual(ordered.map((item) => item.id), ['chat-b', 'chat-a'], 'a real new message must move its chat to the top');

const empty = chat('chat-empty', [], {
  createdAt: '2026-09-03T10:00:00.000Z',
  updatedAt: '2026-09-20T10:00:00.000Z',
});
const legacy = chat('chat-legacy', [], { createdAt: '', updatedAt: '2026-09-04T10:00:00.000Z' });
const invalid = chat('chat-invalid', ['not-a-date'], { createdAt: '2026-09-02T10:00:00.000Z' });
const pinned = chat('chat-pinned', ['2020-01-01T00:00:00.000Z'], { pinned: true });
state.chats = [empty, legacy, invalid, pinned];
ordered = sortedChats();
assert.deepEqual(ordered.map((item) => item.id), ['chat-pinned', 'chat-legacy', 'chat-empty', 'chat-invalid'], 'pinned, fallback and invalid dates must remain safely ordered');

const tieFirst = chat('chat-tie-first', ['2026-09-01T10:00:00.000Z']);
const tieSecond = chat('chat-tie-second', ['2026-09-01T10:00:00.000Z']);
state.chats = [tieSecond, tieFirst];
assert.deepEqual(sortedChats().map((item) => item.id), ['chat-tie-second', 'chat-tie-first'], 'equal activity timestamps must keep a stable source-order tie-breaker');

console.log(JSON.stringify({ ok: true, checks: ['message activity sort', 'selection/settings stability', 'new message promotion', 'fallback dates', 'pinned order', 'stable tie-breaker', 'non-mutating render sort'] }, null, 2));
