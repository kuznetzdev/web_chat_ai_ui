import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFile } from 'node:fs/promises';

const source = await readFile(new URL('../src/app_state.js', import.meta.url), 'utf8');
const dbSource = await readFile(new URL('../src/db.js', import.meta.url), 'utf8');
const from = source.indexOf('async function deleteChats(');
const to = source.indexOf('\nasync function deleteChat(', from);
assert.ok(from >= 0 && to > from, 'deleteChats() is required');

function scenario({ durable = true, persist = async () => {} } = {}) {
  const state = {
    chats: [{ id: 'first', messages: [{ id: 'm1' }] }, { id: 'second', messages: [{ id: 'm2' }] }],
    currentChatId: 'first', activeProjectId: 'inbox',
    storage: { loading: false, enabled: durable },
  };
  const notifications = [];
  let renders = 0;
  const context = vm.createContext({
    state,
    chatMutationLock:{busy:false},
    toast: (...args) => notifications.push(args),
    uniqueExistingChatIds: ids => [...new Set(ids)].filter(id => state.chats.some(c => c.id === id)),
    confirmDialog: async () => true,
    activeRequests: new Map(), stopAssistantRequest: async () => {},
    chatDrafts: new Map(), forgetWebSearchStatus: () => {},
    createEmptyChat: () => ({ id: 'fallback', messages: [], projectId: 'inbox' }),
    getChat: id => state.chats.find(chat => chat.id === id) || null,
    getCurrentChat: () => state.chats.find(chat => chat.id === state.currentChatId) || null,
    persistChatDeletionAtomically: persist,
    CHAT_STORE: 'chats',
    idbDelete: async () => { throw new Error('disk refused delete'); },
    persistMeta: async () => {},
    reportPersistFailure: () => {},
    renderAll: () => { renders++; },
    applySettings: () => {}, syncCurrentChatConnection: () => {},
    syncActiveAgentForCurrentChat: () => {}, restoreDraft: () => {},
    console: { warn: () => {} },
  });
  vm.runInContext(source.slice(from, to), context);
  return {
    state, notifications, get renders() { return renders; },
    remove: (ids, options={}) => vm.runInContext('deleteChats', context)(ids, options),
  };
}

test('failed permanent storage keeps chats and never reports deletion', async () => {
  const sample = scenario({ persist: async () => { throw new Error('disk refused delete'); } });
  const result = await sample.remove(['first'], { successText: 'Удалено' });
  assert.equal(result.deleted, 0);
  assert.deepEqual(Array.from(sample.state.chats, x => x.id), ['first', 'second']);
  assert.equal(sample.state.currentChatId, 'first');
  assert.equal(sample.notifications.some(x => x[1] === 'success'), false);
  assert.ok(sample.notifications.some(x => x[1] === 'error' || x[1] === 'warn'));
});

test('delete does not mutate visible chat until durable transaction commits', async () => {
  let release;
  const sample = scenario({ persist: () => new Promise(resolve => { release = resolve; }) });
  const pending = sample.remove(['first'], { successText: 'Удалено' });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(typeof release, 'function');
  assert.equal(sample.state.currentChatId, 'first');
  assert.deepEqual(Array.from(sample.state.chats, x => x.id), ['first', 'second']);
  assert.equal(sample.notifications.length, 0);
  release();
  const result = await pending;
  assert.equal(result.deleted, 1);
  assert.deepEqual(Array.from(sample.state.chats, x => x.id), ['second']);
  assert.equal(sample.state.currentChatId, 'second');
  assert.ok(sample.notifications.some(x => x[1] === 'success'));
});

test('deleting every chat persists a fallback in the same transaction', async () => {
  let next;
  const sample = scenario({ persist: async (ids, options) => { next = { ids, ...options }; } });
  await sample.remove(['first', 'second']);
  assert.deepEqual([...next.ids], ['first', 'second']);
  assert.equal(next.currentChatId, 'fallback');
  assert.equal(next.fallbackChat.id, 'fallback');
  assert.deepEqual(Array.from(sample.state.chats, x => x.id), ['fallback']);
});

test('memory-only delete states explicitly that it will not be persisted', async () => {
  let calls = 0;
  const sample = scenario({ durable: false, persist: async () => { calls++; } });
  const result = await sample.remove(['first'], { successText: 'Удалено навсегда' });
  assert.equal(result.deleted, 1);
  assert.equal(calls, 0);
  assert.deepEqual(Array.from(sample.state.chats, x => x.id), ['second']);
  assert.equal(sample.notifications.some(x => x[1] === 'success'), false);
  assert.ok(sample.notifications.some(x => x[1] === 'warn' && /сеансе|не сохранятся/i.test(x[0])));
});

test('IndexedDB deletes, fallback and replacement agent share one readwrite transaction', async () => {
  const fromDb = dbSource.indexOf('async function persistChatDeletionAtomically(');
  const toDb = dbSource.indexOf('\nasync function persistProjectDeletion(', fromDb);
  assert.ok(fromDb >= 0 && toDb > fromDb);
  const operations = [];
  const dbStore = name => ({
    put(record) { operations.push({ action: 'put', name, record }); },
    delete(id) { operations.push({ action: 'delete', name, id }); },
  });
  const context = vm.createContext({
    state: { storage: { enabled: true }, currentChatId: 'first' },
    META_STORE: 'meta', CHAT_STORE: 'chats',
    documentStoreNames: () => ['docs', 'docSections', 'docIndex', 'docLinks'],
    enqueueScopedDocumentDeletion: (_transaction, field, value) => operations.push({ action: 'removeDocuments', field, value }),
    currentAppMetaRecord: () => ({ key: 'app', currentChatId: 'first', activeAgentId: 'old-agent', currentProfileId: 'old-profile' }),
    sanitizeSettingsForStorage: settings => settings,
    clone: value => JSON.parse(JSON.stringify(value)),
    waitForTransaction: () => Promise.resolve(),
    idbTransaction: async (stores, mode, work) => {
      operations.push({ action: 'transaction', stores: Array.from(stores), mode });
      return work({ objectStore: dbStore });
    },
  });
  vm.runInContext(dbSource.slice(fromDb, toDb), context);
  const fallbackChat = { id: 'fallback', agentId: '', connectionProfileId: 'fallback-profile', settings: { temperature: 0.7 } };
  context.deletedIds = ['first', 'second'];
  context.newChat = fallbackChat;
  await vm.runInContext("persistChatDeletionAtomically(deletedIds,{currentChatId:'fallback',currentChat:newChat,fallbackChat:newChat})", context);
  assert.deepEqual(operations[0], { action: 'transaction', stores: ['meta', 'chats', 'docs', 'docSections', 'docIndex', 'docLinks'], mode: 'readwrite' });
  assert.deepEqual(operations.filter(x => x.action === 'removeDocuments').map(x => [x.field, x.value]), [['chatId', 'first'], ['chatId', 'second']]);
  assert.deepEqual(operations.filter(x => x.action === 'delete').map(x => x.id), ['first', 'second']);
  const storedFallback = operations.find(x => x.action === 'put' && x.name === 'chats');
  assert.equal(storedFallback.record.id, 'fallback');
  const storedMeta = operations.find(x => x.action === 'put' && x.name === 'meta').record;
  assert.equal(storedMeta.currentChatId, 'fallback');
  assert.equal(storedMeta.activeAgentId, '');
  assert.equal(storedMeta.currentProfileId, 'fallback-profile', 'replacement connection must be persisted with active chat');
  assert.equal(storedMeta.settings.temperature, 0.7);
});
