import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import vm from 'node:vm';

const root = resolve(import.meta.dirname, '..');
const views = readFileSync(resolve(root, 'src/app_views.js'), 'utf8');
const stateSource = readFileSync(resolve(root, 'src/app_state.js'), 'utf8');

assert.match(
  views,
  /chatUseProjectMemoryToggle\.checked\);c\.updatedAt=nowIso\(\);renderProjectMemoryPanel\(\);updatePayloadIndicator\(\);try\{await persistChat\(c\);await persistMeta\(\)\}catch\(error\)\{schedulePersist\(c\.id\);reportPersistFailure\(error\)\}/,
  'project context persistence failures must enqueue the chat for retry',
);

assert.match(
  stateSource,
  /submitButton\.textContent=mode==='rename'\?'Сохранить название':'Сохранить и проверить';submitButton\.setAttribute\?\.\('aria-label',mode==='rename'\?'Сохранить название':'Сохранить и проверить подключение'\)/,
  'profile save action aria-label must match its visible action',
);

function loadStorageContext() {
  const window = { LocalChatAI: { constants: { DEFAULT_AGENT_CONFIG: {} } } };
  const context = vm.createContext({
    window,
    setTimeout,
    clearTimeout,
    structuredClone,
    getSettingsViewMode: () => 'simple',
    readSettingsSnapshot: () => ({}),
    nowIso: () => '2026-09-10T00:00:00.000Z',
    getChatSearchText: () => '',
    reportPersistFailure: () => {},
  });
  for (const file of ['src/constants.js', 'src/core.js', 'src/db.js']) {
    new vm.Script(readFileSync(resolve(root, file), 'utf8'), { filename: file }).runInContext(context);
  }
  return { context, state: vm.runInContext('state', context) };
}

const { context, state } = loadStorageContext();
const writes = [];
const attempts = new Map();
const db = {
  transaction(storeName) {
    return {
      objectStore() {
        return {
          put(value) {
            const request = {};
            const id = value?.id;
            const attempt = (attempts.get(id) || 0) + 1;
            attempts.set(id, attempt);
            writes.push({ storeName, id, attempt });
            setTimeout(() => {
              if (id === 'chat-a' && attempt === 1) {
                request.error = new Error('A temporarily failed');
                request.onerror?.();
              } else {
                request.result = value;
                request.onsuccess?.();
              }
            }, 0);
            return request;
          },
        };
      },
    };
  },
};
const chatA = { id: 'chat-a', title: 'A', messages: [], settings: {}, draft: {} };
const chatB = { id: 'chat-b', title: 'B', messages: [], settings: {}, draft: {} };
Object.assign(state, {
  chats: [chatA, chatB],
  currentChatId: chatB.id,
  storage: { enabled: true, db, dirtyChatIds: new Set(['chat-a', 'chat-b']), loading: false, lastError: '' },
});
context.getChat = (id) => state.chats.find((chat) => chat.id === id) || null;
context.persistMeta = async () => {};
context.requestAutoWorkspaceSnapshot = () => {};

await assert.rejects(context.persistCurrentNow(), /Failed to persist 1 chat/);
assert.deepEqual([...state.storage.dirtyChatIds], ['chat-a'], 'failed A must remain queued after B succeeds');
assert.deepEqual(writes.map((entry) => `${entry.id}:${entry.attempt}`), ['chat-a:1', 'chat-b:1']);

await context.persistCurrentNow();
assert.equal(state.storage.dirtyChatIds.size, 0, 'retry queue clears only after A is recovered');
assert.deepEqual(writes.map((entry) => `${entry.id}:${entry.attempt}`), ['chat-a:1', 'chat-b:1', 'chat-a:2']);

console.log(JSON.stringify({ ok: true, checks: ['project context retry queue', 'profile save aria-label sync'] }, null, 2));
