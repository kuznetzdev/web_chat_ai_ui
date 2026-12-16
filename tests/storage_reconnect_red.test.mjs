import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import vm from 'node:vm';

const root = resolve(import.meta.dirname, '..');

function createContext({ healthyAfterReconnect }) {
  const persisted = [];
  const notices = [];
  const warnings = [];
  let opens = 0;
  const closingError = Object.assign(
    new Error("Failed to execute 'transaction' on 'IDBDatabase': The database connection is closing."),
    { name: 'InvalidStateError' },
  );
  const healthyDb = {
    transaction(store) {
      return {
        objectStore() {
          return {
            put(value) {
              const request = {};
              persisted.push([store, structuredClone(value)]);
              queueMicrotask(() => request.onsuccess?.());
              return request;
            },
          };
        },
      };
    },
  };
  const closingDb = { transaction() { throw closingError; } };
  const window = {
    LocalChatAI: {},
    indexedDB: {
      open() {
        opens += 1;
        const request = {};
        queueMicrotask(() => {
          request.result = healthyAfterReconnect ? healthyDb : closingDb;
          request.onsuccess?.();
        });
        return request;
      },
    },
  };
  const state = {
    currentChatId: 'queued-chat',
    chats: [{ id: 'queued-chat', title: 'Queued', messages: [{ role: 'user', content: 'typed while DB closes' }] }],
    theme: 'light', projects: [], profiles: [], localUser: null,
    activeProjectId: 'inbox', projectFilterId: 'all', activeTagFilter: '', favoriteOnly: false,
    favoriteHintsHidden: false, currentProfileId: 'openai', activeAgentId: '', personas: [],
    activePersonaId: null, globalSystemPrompt: '', globalSystemPromptEnabled: true,
    promptProfiles: [], projectMemories: {}, compactionSettings: {}, modelCatalog: null,
    modelCheckCache: {}, storage: { enabled: true, db: closingDb, dirtyChatIds: new Set(['queued-chat']) },
  };
  const context = vm.createContext({
    window, state, setTimeout, clearTimeout, queueMicrotask, structuredClone,
    console: { warn: (...args) => warnings.push(args) },
    DB_NAME: 'web-chat-ai-ui-v4', DB_VERSION: 6, CHAT_STORE: 'chats', META_STORE: 'meta',
    AGENT_STORE: 'agents', AGENTFILE_STORE: 'agentfiles', AGENTCHUNK_STORE: 'agentchunks',
    SEMANTICCHUNK_STORE: 'semanticchunks', FILE_STORE: 'files',
    DOC_STORE: 'docs', DOCSECTION_STORE: 'docSections', DOCINDEX_STORE: 'docIndex', DOCLINK_STORE: 'docLinks',
    DEFAULT_COMPACTION_SETTINGS: {}, DEFAULT_GLOBAL_SYSTEM_PROMPT: '',
    nowIso: () => '2026-07-24T08:00:00.000Z', uid: () => 'generated-id',
    readSettingsSnapshot: () => ({ baseUrl: 'https://api.example/v1', modelId: 'model', apiKey: '' }),
    getChat: (id) => state.chats.find((chat) => chat.id === id) || null,
    getCurrentChat: () => state.chats.find((chat) => chat.id === state.currentChatId) || null,
    getChatSearchText: () => '', updateStorageBadge: () => {},
    toast: (message, type) => notices.push({ message, type }),
  });
  context.getSettingsViewMode = () => 'simple';
  new vm.Script(readFileSync(resolve(root, 'src/db.js'), 'utf8'), { filename: 'src/db.js' }).runInContext(context);
  return { context, state, persisted, notices, warnings, get opens() { return opens; } };
}

async function createVersionChangeContext() {
  const persisted = [];
  let opens = 0;
  const reopenedDb = {
    transaction(store) {
      return {
        objectStore() {
          return {
            put(value) {
              const request = {};
              persisted.push([store, structuredClone(value)]);
              queueMicrotask(() => request.onsuccess?.());
              return request;
            },
          };
        },
      };
    },
  };
  const originalDb = { close() {}, onversionchange: null };
  const window = {
    LocalChatAI: {},
    indexedDB: {
      open() {
        opens += 1;
        const request = {};
        queueMicrotask(() => {
          request.result = opens === 1 ? originalDb : reopenedDb;
          request.onsuccess?.();
        });
        return request;
      },
    },
  };
  const state = {
    currentChatId: 'versionchanged-chat',
    chats: [{ id: 'versionchanged-chat', title: 'Version changed', messages: [{ role: 'user', content: 'must survive a version change' }] }],
    theme: 'light', projects: [], profiles: [], localUser: null,
    activeProjectId: 'inbox', projectFilterId: 'all', activeTagFilter: '', favoriteOnly: false,
    favoriteHintsHidden: false, currentProfileId: 'openai', activeAgentId: '', personas: [],
    activePersonaId: null, globalSystemPrompt: '', globalSystemPromptEnabled: true,
    promptProfiles: [], projectMemories: {}, compactionSettings: {}, modelCatalog: null,
    modelCheckCache: {}, storage: { enabled: true, db: originalDb, dirtyChatIds: new Set(['versionchanged-chat']) },
  };
  const context = vm.createContext({
    window, state, setTimeout, clearTimeout, queueMicrotask, structuredClone,
    console: { warn() {} },
    DB_NAME: 'web-chat-ai-ui-v4', DB_VERSION: 6, CHAT_STORE: 'chats', META_STORE: 'meta',
    AGENT_STORE: 'agents', AGENTFILE_STORE: 'agentfiles', AGENTCHUNK_STORE: 'agentchunks',
    SEMANTICCHUNK_STORE: 'semanticchunks', FILE_STORE: 'files',
    DOC_STORE: 'docs', DOCSECTION_STORE: 'docSections', DOCINDEX_STORE: 'docIndex', DOCLINK_STORE: 'docLinks',
    DEFAULT_COMPACTION_SETTINGS: {}, DEFAULT_GLOBAL_SYSTEM_PROMPT: '',
    nowIso: () => '2026-07-24T08:00:00.000Z', uid: () => 'generated-id',
    readSettingsSnapshot: () => ({ baseUrl: 'https://api.example/v1', modelId: 'model', apiKey: '' }),
    getChat: (id) => state.chats.find((chat) => chat.id === id) || null,
    getCurrentChat: () => state.chats.find((chat) => chat.id === state.currentChatId) || null,
    getChatSearchText: () => '', updateStorageBadge: () => {}, toast: () => {},
  });
  context.getSettingsViewMode = () => 'simple';
  new vm.Script(readFileSync(resolve(root, 'src/db.js'), 'utf8'), { filename: 'src/db.js' }).runInContext(context);
  state.storage.db = await context.openDb();
  originalDb.onversionchange();
  return { context, state, persisted, get opens() { return opens; } };
}

async function createAgentFilesRecoveryContext(initialState) {
  const agents = new Map([['agent-recovery', { id: 'agent-recovery', name: 'Before recovery', files: [{ id: 'agent-file-old' }] }]]);
  const files = new Map([['agent-file-old', { id: 'agent-file-old', agentId: 'agent-recovery', name: 'old.txt' }]]);
  const transactionCalls = [];
  let opens = 0;
  const closingError = Object.assign(
    new Error("Failed to execute 'transaction' on 'IDBDatabase': The database connection is closing."),
    { name: 'InvalidStateError' },
  );
  const createHealthyDb = () => ({
    transaction(stores, mode) {
      transactionCalls.push({ stores: [...stores], mode });
      const operations = [];
      const transaction = {
        objectStore(storeName) {
          if (storeName === 'agents') {
            return { put(agent) { operations.push(() => agents.set(agent.id, structuredClone(agent))); return {}; } };
          }
          if (storeName !== 'agentfiles') throw new Error(`Unexpected store: ${storeName}`);
          return {
            indexNames: { contains(name) { return name === 'agentId'; } },
            index(name) {
              assert.equal(name, 'agentId');
              return {
                getAll(agentId) {
                  const request = {};
                  queueMicrotask(() => {
                    request.result = [...files.values()].filter((file) => file.agentId === agentId).map((file) => structuredClone(file));
                    request.onsuccess?.();
                    queueMicrotask(() => {
                      for (const operation of operations) operation();
                      transaction.oncomplete?.();
                    });
                  });
                  return request;
                },
              };
            },
            getAll() { throw new Error('agentId index must be used'); },
            delete(fileId) { operations.push(() => files.delete(fileId)); return {}; },
            put(file) { operations.push(() => files.set(file.id, structuredClone(file))); return {}; },
          };
        },
      };
      return transaction;
    },
  });
  const createAbortingDb = () => ({
    transaction() {
      const transaction = {
        error: null,
        objectStore(storeName) {
          if (storeName === 'agents') return { put() { return {}; } };
          return {
            indexNames: { contains(name) { return name === 'agentId'; } },
            index() {
              return {
                getAll() {
                  const request = {};
                  queueMicrotask(() => {
                    request.result = [{ id: 'agent-file-old', agentId: 'agent-recovery' }];
                    request.onsuccess?.();
                    transaction.error = closingError;
                    transaction.onabort?.();
                  });
                  return request;
                },
              };
            },
            delete() { return {}; },
            put() { return {}; },
          };
        },
      };
      return transaction;
    },
  });
  const originalDb = { close() {}, onversionchange: null, transaction() { throw closingError; } };
  const closingDb = { transaction() { throw closingError; } };
  const window = {
    LocalChatAI: {},
    indexedDB: {
      open() {
        opens += 1;
        const request = {};
        queueMicrotask(() => {
          request.result = initialState === 'versionchange' && opens === 1 ? originalDb : createHealthyDb();
          request.onsuccess?.();
        });
        return request;
      },
    },
  };
  const state = { storage: { enabled: true, db: initialState === 'closing' ? closingDb : initialState === 'abort' ? createAbortingDb() : null } };
  const context = vm.createContext({
    window, state, setTimeout, clearTimeout, queueMicrotask, structuredClone,
    console: { warn() {} },
    DB_NAME: 'web-chat-ai-ui-v4', DB_VERSION: 6, CHAT_STORE: 'chats', META_STORE: 'meta',
    AGENT_STORE: 'agents', AGENTFILE_STORE: 'agentfiles', AGENTCHUNK_STORE: 'agentchunks',
    SEMANTICCHUNK_STORE: 'semanticchunks', FILE_STORE: 'files',
    DOC_STORE: 'docs', DOCSECTION_STORE: 'docSections', DOCINDEX_STORE: 'docIndex', DOCLINK_STORE: 'docLinks',
  });
  new vm.Script(readFileSync(resolve(root, 'src/db.js'), 'utf8'), { filename: 'src/db.js' }).runInContext(context);
  if (initialState === 'versionchange') {
    state.storage.db = await context.openDb();
    originalDb.onversionchange();
  }
  return { context, agents, files, transactionCalls, get opens() { return opens; } };
}

function createWorkspaceRecoveryContext() {
  const database = {
    chats: new Map([['old-chat', { id: 'old-chat', title: 'Previous workspace' }]]),
    meta: new Map([['app', { key: 'app', activeAgentId: 'old-agent' }]]),
    agents: new Map([['old-agent', { id: 'old-agent', name: 'Previous agent' }]]),
    agentfiles: new Map(), agentchunks: new Map(), semanticchunks: new Map(), files: new Map(),
    docs: new Map(), docSections: new Map(), docIndex: new Map(), docLinks: new Map(),
  };
  let opens = 0;
  let transactions = 0;
  const closingError = Object.assign(
    new Error("Failed to execute 'transaction' on 'IDBDatabase': The database connection is closing."),
    { name: 'InvalidStateError' },
  );
  const createDb = ({ abort = false } = {}) => ({
    close() {},
    transaction(stores) {
      transactions += 1;
      const staged = [];
      const transaction = {
        error: null,
        objectStore(storeName) {
          const store = database[storeName];
          if (!store) throw new Error(`Unexpected workspace store: ${storeName}`);
          return {
            clear() { staged.push(() => store.clear()); return {}; },
            put(value) { staged.push(() => store.set(value.id || value.key, structuredClone(value))); return {}; },
          };
        },
      };
      queueMicrotask(() => {
        if (abort) {
          transaction.error = closingError;
          transaction.onabort?.();
          return;
        }
        for (const operation of staged) operation();
        transaction.oncomplete?.();
      });
      return transaction;
    },
  });
  const closingDb = createDb({ abort: true });
  const window = {
    LocalChatAI: {},
    indexedDB: {
      open() {
        opens += 1;
        const request = {};
        queueMicrotask(() => {
          request.result = createDb();
          request.onsuccess?.();
        });
        return request;
      },
    },
  };
  const state = {
    chats: [], projects: [], profiles: [], agents: [], personas: [], fileRegistry: [], promptProfiles: [],
    projectMemories: {}, compactionSettings: {}, globalSystemPrompt: '', globalSystemPromptEnabled: true,
    localUser: null, activeProjectId: 'inbox', currentProfileId: '', activePersonaId: null,
    activeAgentId: 'old-agent', currentChatId: null, theme: 'light', themePreference: 'system',
    storage: { enabled: true, db: closingDb },
  };
  const context = vm.createContext({
    window, state, setTimeout, clearTimeout, queueMicrotask, structuredClone,
    console: { warn() {} },
    DB_NAME: 'web-chat-ai-ui-v4', DB_VERSION: 6, CHAT_STORE: 'chats', META_STORE: 'meta',
    AGENT_STORE: 'agents', AGENTFILE_STORE: 'agentfiles', AGENTCHUNK_STORE: 'agentchunks',
    SEMANTICCHUNK_STORE: 'semanticchunks', FILE_STORE: 'files',
    DOC_STORE: 'docs', DOCSECTION_STORE: 'docSections', DOCINDEX_STORE: 'docIndex', DOCLINK_STORE: 'docLinks', DEFAULT_COMPACTION_SETTINGS: {},
    DEFAULT_GLOBAL_SYSTEM_PROMPT: '', DEFAULT_SETTINGS: {}, getSettingsViewMode: () => 'simple', nowIso: () => '2026-07-24T08:00:00.000Z',
    uid: () => 'generated-id', readSettingsSnapshot: () => ({}), createEmptyChat: () => ({ id: 'generated-chat' }),
  });
  new vm.Script(readFileSync(resolve(root, 'src/db.js'), 'utf8'), { filename: 'src/db.js' }).runInContext(context);
  return { context, state, database, get opens() { return opens; }, get transactions() { return transactions; } };
}

{
  const fixture = createContext({ healthyAfterReconnect: true });
  await fixture.context.persistCurrentNow();
  assert.equal(fixture.opens, 1, 'closing IndexedDB must reconnect once before retrying the queued composer write');
  assert.equal(fixture.persisted.filter(([store]) => store === 'chats').length, 1, 'reconnected persistence must retain the queued chat');
  assert.equal(fixture.persisted.find(([store, value]) => store === 'chats' && value.id === 'queued-chat')?.[1].messages[0].content, 'typed while DB closes');
  assert.equal(fixture.notices.length, 0, 'a successful bounded retry must not show duplicate or stale persistence warnings');
  assert.equal(fixture.state.storage.lastError || '', '', 'successful recovery must clear persistence failure state');
}

{
  const fixture = await createVersionChangeContext();
  await fixture.context.persistCurrentNow();
  assert.equal(fixture.opens, 2, 'a versionchange-cleared connection must lazily open one fresh IndexedDB handle');
  assert.notEqual(fixture.state.storage.db, null, 'a successful lazy reconnect must replace the cleared handle');
  assert.equal(fixture.persisted.find(([store, value]) => store === 'chats' && value.id === 'versionchanged-chat')?.[1].messages[0].content, 'must survive a version change');
}

{
  const fixture = createContext({ healthyAfterReconnect: false });
  await assert.rejects(
    fixture.context.persistCurrentNow(),
    /IndexedDB persist failed|Failed to persist 1 chat\(s\)/,
    'a permanent recovery failure must stay observable to the caller',
  );
  assert.equal(fixture.opens, 1, 'permanent closing IndexedDB must still make only one bounded reconnect attempt');
  assert.equal(fixture.notices.length, 1, 'a permanent failure must produce one actionable persistence notice, not one notice per retry/chat');
  assert.match(fixture.notices[0].message, /Не удалось сохранить данные/i);
}

for (const initialState of ['closing', 'null', 'versionchange', 'abort']) {
  const fixture = await createAgentFilesRecoveryContext(initialState);
  await fixture.context.idbPutAgentWithFiles({
    id: 'agent-recovery',
    name: 'Recovered agent',
    files: [{ id: 'agent-file-new', name: 'new.txt', text: 'atomically saved' }],
  });
  assert.deepEqual(fixture.transactionCalls, [{ stores: ['agents', 'agentfiles'], mode: 'readwrite' }], `${initialState}: retry must use one combined agent/files transaction`);
  assert.deepEqual(fixture.agents.get('agent-recovery'), {
    id: 'agent-recovery', name: 'Recovered agent', files: [{ id: 'agent-file-new', name: 'new.txt', text: 'atomically saved' }],
  }, `${initialState}: agent record must be replaced only by the committed retry`);
  assert.equal(fixture.files.has('agent-file-old'), false, `${initialState}: stale files must be deleted in the committed retry`);
  assert.deepEqual(fixture.files.get('agent-file-new'), {
    id: 'agent-file-new', agentId: 'agent-recovery', name: 'new.txt', text: 'atomically saved',
  }, `${initialState}: new file must belong to the same committed retry`);
  assert.equal(fixture.opens, initialState === 'versionchange' ? 2 : 1, `${initialState}: recovery must open exactly one replacement handle`);
}

{
  const fixture = createWorkspaceRecoveryContext();
  const backup = fixture.context.buildBackupPayload({
    chats: [{ id: 'new-chat', title: 'Recovered workspace' }], projects: [], profiles: [], promptProfiles: [],
    agents: [{ id: 'new-agent', name: 'Recovered agent' }], personas: [], files: [], projectMemories: {},
    compactionSettings: {}, globalSystemPrompt: '', globalSystemPromptEnabled: true, activeAgentId: 'new-agent',
    activePersonaId: null, currentChatId: 'new-chat', currentProfileId: null, activeProjectId: 'inbox',
    theme: 'light', themePreference: 'system', themeMode: 'minimal', localUser: null,
  }, {});
  assert.equal(Object.hasOwn(backup, 'themeMode'), false, 'legacy mode must not be re-exported in workspace backups');
  assert.equal(backup.activeAgentId, 'new-agent', 'backup must contain the active agent selection');
  await fixture.context.replaceWorkspaceAtomically(backup);
  assert.equal(fixture.opens, 1, 'a closing restore transaction must reconnect once');
  assert.equal(fixture.transactions, 2, 'the failed replacement must retry the complete transaction exactly once');
  assert.deepEqual([...fixture.database.chats.values()], [{ id: 'new-chat', title: 'Recovered workspace' }], 'the successful retry must replace the complete chat collection');
  assert.deepEqual([...fixture.database.agents.values()], [{ id: 'new-agent', name: 'Recovered agent' }], 'the successful retry must replace the complete agent collection');
  assert.equal(fixture.database.meta.get('app').activeAgentId, 'new-agent', 'metadata must persist the restored active agent');
  assert.equal(fixture.state.activeAgentId, 'new-agent', 'memory must select an active agent present in the restored workspace');
  assert.equal(backup.themePreference, 'system', 'workspace backup must carry the system theme preference');
  assert.equal(fixture.database.meta.get('app').themePreference, 'system', 'atomic restore must persist theme preference in META');
  for (const preference of ['light', 'dark', 'system']) {
    const normalized = fixture.context.normalizeWorkspaceBackup({ ...backup, themePreference: preference });
    assert.equal(normalized.themePreference, preference, `${preference} preference must survive workspace normalization`);
    await fixture.context.replaceWorkspaceAtomically(normalized);
    assert.equal(fixture.database.meta.get('app').themePreference, preference, `${preference} preference must survive atomic META restore`);
    assert.equal(fixture.state.themePreference, preference, `${preference} preference must survive restore in memory`);
  }
  const legacyWorkspace = fixture.context.normalizeWorkspaceBackup({ ...backup, themeMode: 'minimal' });
  assert.equal(Object.hasOwn(legacyWorkspace, 'themeMode'), false, 'legacy workspace mode must be discarded during import normalization');
  await fixture.context.replaceWorkspaceAtomically(legacyWorkspace);
  assert.equal(Object.hasOwn(fixture.database.meta.get('app'), 'themeMode'), false, 'atomic restore must not write the removed setting to META');

  const missingAgent = fixture.context.normalizeWorkspaceBackup({ ...backup, activeAgentId: 'missing-agent' });
  await fixture.context.replaceWorkspaceAtomically(missingAgent);
  assert.equal(fixture.state.activeAgentId, '', 'a missing imported active agent must be safely cleared');
}

console.log(JSON.stringify({ ok: true, checks: ['closing IndexedDB bounded reconnect', 'versionchange lazy reconnect', 'queued chat retry', 'single permanent failure notice', 'agent/files atomic reconnect retry', 'workspace transaction retry', 'backup active agent restore'] }));
