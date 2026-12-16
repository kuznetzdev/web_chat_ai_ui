import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import vm from 'node:vm';

const root = resolve(import.meta.dirname, '..');

function loadStorageHelpers() {
  const window = {
    LocalChatAI: {
      constants: {
        DEFAULT_AGENT_CONFIG: {
          name: '',
          systemPrompt: '',
          temperature: 0.2,
          modes: { filesOnly: false, citeFiles: true, autoCompact: true, stream: true },
          retrieval: { enabled: false, topK: 5, chunkSize: 500, chunkOverlap: 50, threshold: 0.35 },
        },
      },
    },
  };
  // src/db.js reads the settings view mode from src/app_views.js, which this fixture does not load.
  const context = vm.createContext({ window, setTimeout, clearTimeout, getSettingsViewMode: () => 'simple' });
  new vm.Script(readFileSync(resolve(root, 'src/constants.js'), 'utf8'), { filename: 'src/constants.js' }).runInContext(context);
  new vm.Script(readFileSync(resolve(root, 'src/core.js'), 'utf8'), { filename: 'src/core.js' }).runInContext(context);
  new vm.Script(readFileSync(resolve(root, 'src/db.js'), 'utf8'), { filename: 'src/db.js' }).runInContext(context);
  new vm.Script(readFileSync(resolve(root, 'src/app_files.js'), 'utf8'), { filename: 'src/app_files.js' }).runInContext(context);
  new vm.Script(readFileSync(resolve(root, 'src/app_state.js'), 'utf8'), { filename: 'src/app_state.js' }).runInContext(context);
  new vm.Script(readFileSync(resolve(root, 'src/app_view_export_import.js'), 'utf8'), { filename: 'src/app_view_export_import.js' }).runInContext(context);
  return { db: window.LocalChatAI.db, context, window };
}

function listFilesRecursive(dir, limit = 300) {
  if (!existsSync(dir)) return [];
  const out = [];
  const stack = [dir];
  while (stack.length && out.length < limit) {
    const current = stack.pop();
    for (const entry of readdirSync(current, { withFileTypes: true })) {
      const fullPath = join(current, entry.name);
      if (entry.isDirectory()) {
        stack.push(fullPath);
      } else if (entry.isFile()) {
        out.push(fullPath);
        if (out.length >= limit) break;
      }
    }
  }
  return out;
}

function assertFilesDoNotContain(needle, files, label) {
  for (const file of files) {
    // git ls-files still reports paths deleted in the working tree.
    if (!existsSync(file)) continue;
    const size = statSync(file).size;
    if (size > 512 * 1024) continue;
    assert.equal(readFileSync(file, 'utf8').includes(needle), false, `${label} must not contain API key: ${file}`);
  }
}

const { db, context, window } = loadStorageHelpers();

assert.equal(db.WORKSPACE_SCHEMA_VERSION, 5);
assert.equal(db.DB_SCHEMA_VERSION, 6);
assert.equal(db.storageHealth().dbSchemaVersion, 6);

{
  const createdStores = [];
  const createdIndexes = [];
  const fakeDb = {
    objectStoreNames: { contains() { return false; } },
    createObjectStore(name, options) {
      createdStores.push([name, options.keyPath]);
      const store = {
        indexNames: { contains() { return false; }, length: 0 },
        createIndex(indexName, keyPath, opts) {
          createdIndexes.push([name, indexName, keyPath, opts]);
        },
      };
      return store;
    },
  };
  const request = {};
  const fakeIndexedDb = {
    open(name, version) {
      assert.equal(name, 'web-chat-ai-ui-v4');
      assert.equal(version, 6);
      request.result = fakeDb;
      request.transaction = {
        objectStore(storeName) {
          assert.equal(storeName, 'agentfiles');
          return {
            indexNames: { contains(indexName) { return createdIndexes.some((row) => row[0] === 'agentfiles' && row[1] === indexName); } },
            createIndex(indexName, keyPath, opts) {
              createdIndexes.push(['agentfiles', indexName, keyPath, opts]);
            },
          };
        },
      };
      setTimeout(() => {
        request.onupgradeneeded?.();
        request.onsuccess?.();
      }, 0);
      return request;
    },
  };
  window.indexedDB = fakeIndexedDb;
  context.indexedDB = fakeIndexedDb;
  await db.openDb({ timeoutMs: 100 });
  assert.deepEqual(createdStores, [
    ['chats', 'id'],
    ['meta', 'key'],
    ['agents', 'id'],
    ['agentfiles', 'id'],
    ['agentchunks', 'id'],
    ['semanticchunks', 'id'],
    ['files', 'id'],
    ['docs', 'id'],
    ['docSections', 'id'],
    ['docIndex', 'id'],
    ['docLinks', 'id'],
  ]);
  assert.ok(createdIndexes.some((row) => row[0] === 'agentfiles' && row[1] === 'agentId' && row[2] === 'agentId'));
}

const secretObjectKey = `sk-proj-${'K'.repeat(48)}`;
const backup = db.buildBackupPayload(
  {
    chats: [{
      title: 'chat',
      messages: [{ role: 'user', content: 'hello', token: 'chat-token' }],
      semanticChunks: [{ id: 'nested_sem_1', text: 'nested local vector cache must stay local' }],
      semanticchunks: [{ id: 'nested_sem_2', text: 'nested lowercase vector cache must stay local' }],
    }],
    projects: [{ id: 'p1', name: 'Project', secret: 'project-secret' }],
    promptProfiles: [{ id: 'pp1', token: 'prompt-token' }],
    agents: [{ id: 'a1', name: 'Agent', apiKey: 'agent-key' }],
    files: [{ id: 'file_1', name: 'legacy.txt', text: 'kept text', deletedAt: null }],
    semanticChunks: [{ id: 'sem_1', vector: [0.1, 0.2], text: 'local vector cache must stay local' }],
    semanticchunks: [{ id: 'sem_2', vector: [0.3, 0.4], text: 'lowercase vector cache must stay local' }],
    projectMemories: { [secretObjectKey]: 'safe memory value' },
    profiles: [{ id: 'pr1', name: 'Profile', baseUrl: 'https://api.openai.com/v1', modelId: 'gpt-4o-mini', saveKey: true, apiKey: 'profile-key' }],
  },
  { baseUrl: 'https://api.openai.com/v1', modelId: 'gpt-4o-mini', apiKey: 'settings-key' },
);

assert.equal(backup.schemaVersion, db.WORKSPACE_SCHEMA_VERSION);
assert.equal(backup.dbSchemaVersion, db.DB_SCHEMA_VERSION);
assert.equal(backup.apiKey.exported, false);
assert.equal(backup.apiKey.configured, true);
assert.equal(backup.settings.apiKeyConfigured, true);
assert.equal(backup.profiles[0].saveKey, false);
assert.equal(backup.profiles[0].apiKey, '');
assert.equal(backup.files[0].name, 'legacy.txt');
assert.equal(backup.files[0].text, 'kept text');
assert.equal(backup.semanticVectorCache.exported, false);
assert.equal(backup.semanticVectorCache.reason, 'local-only-regenerable-index');
assert.equal(backup.documents.exported, false, 'automatic workspace backups must not embed local document text');
assert.equal(backup.documents.reason, 'local-only-large-document-text');
assert.equal(JSON.stringify(backup).includes('local vector cache must stay local'), false, 'workspace backup must not export semantic vector cache records');
assert.equal(JSON.stringify(backup).includes('lowercase vector cache must stay local'), false, 'workspace backup must not export semanticchunks store records');
assert.equal(JSON.stringify(backup).includes('nested local vector cache must stay local'), false, 'workspace backup must not export nested semantic vector cache records');
assert.equal(JSON.stringify(backup).includes('nested lowercase vector cache must stay local'), false, 'workspace backup must not export nested semanticchunks records');
assert.equal(JSON.stringify(backup).includes('"semanticChunks"'), false, 'workspace backup must not export raw semantic chunk store');
assert.equal(JSON.stringify(backup).includes('"semanticchunks"'), false, 'workspace backup must not export raw lowercase semantic chunk store');
assert.doesNotMatch(JSON.stringify(backup), /settings-key|profile-key|agent-key|chat-token|project-secret|prompt-token/);
assert.equal(JSON.stringify(backup).includes(secretObjectKey), false, 'workspace backup must redact secret-like object keys');

{
  const writes = [];
  const appState = vm.runInContext('state', context);
  Object.assign(appState, {
    currentChatId: 'chat-persist',
    theme: 'dark',
    projects: [{ id: 'inbox', name: 'Inbox' }],
    profiles: [{ id: 'profile-save-key', name: 'Saved', saveKey: true, apiKey: 'persisted-profile-key' }],
    activeProjectId: 'inbox',
    projectFilterId: 'all',
    activeTagFilter: '',
    favoriteOnly: false,
    favoriteHintsHidden: true,
    currentProfileId: 'profile-save-key',
    activeAgentId: 'agent-1',
    personas: [],
    activePersonaId: null,
    globalSystemPrompt: 'global',
    globalSystemPromptEnabled: true,
    promptProfiles: [],
    projectMemories: {},
    compactionSettings: { triggerChars: 4000, recentMessages: 4, maxSummaryChars: 1000, retryAttempts: 1 },
    modelCatalog: { providerKey: 'provider', fetchedAt: '2026-05-26T00:00:00.000Z', expiresAt: '2026-05-26T00:05:00.000Z', models: ['gpt-test'], detailsById: { 'gpt-test': { contextWindow: 8192 } } },
    modelCheckCache: { 'https://api.example/v1|profile-save-key|gpt-test|chat': { status: 'ok', modelId: 'gpt-test', operation: 'chat', apiKey: 'hidden' } },
    storage: {
      enabled: true,
      db: {
        transaction(store) {
          return {
            objectStore() {
              return {
                put(value) {
                  writes.push([store, value]);
                  const request = {};
                  setTimeout(() => request.onsuccess?.(), 0);
                  return request;
                },
              };
            },
          };
        },
      },
    },
  });
  context.readSettingsSnapshot = () => ({ baseUrl: 'https://api.example/v1', modelId: 'gpt-test', apiKey: 'settings-key' });
  context.nowIso = () => '2026-05-26T10:00:00.000Z';
  await context.persistMeta();
  const [, savedMeta] = writes.find(([store]) => store === 'meta');
  assert.equal(savedMeta.key, 'app');
  assert.equal(savedMeta.settings.apiKeyConfigured, true);
  assert.equal(savedMeta.settings.apiKey, undefined);
  assert.equal(savedMeta.profiles[0].saveKey, true);
  assert.equal(savedMeta.profiles[0].apiKey, 'persisted-profile-key');
  assert.equal(savedMeta.modelCatalog.models[0], 'gpt-test');
  assert.equal(savedMeta.modelCheckCache['https://api.example/v1|profile-save-key|gpt-test|chat'].status, 'ok');
  assert.doesNotMatch(JSON.stringify(savedMeta.modelCheckCache), /hidden|settings-key/);
}

{
  const persisted = [];
  const chat = {
    id: 'chat-guard',
    title: 'Guard',
    messages: [{ id: 'm1', role: 'user', content: 'history survives reload', attachments: [{ id: 'att-1', name: 'note.txt', text: 'file text' }] }],
    compact: { summary: 'compact survives reload', throughMessageId: 'm1', sourceCount: 1 },
    draft: { text: 'draft survives reload', pendingFiles: [{ id: 'pending-1', name: 'pending.txt', text: 'pending text' }], operationMode: 'chat' },
    settings: {},
  };
  const appState = vm.runInContext('state', context);
  appState.chats = [chat];
  appState.currentChatId = chat.id;
  appState.storage = {
    enabled: true,
    db: {
      transaction(store) {
        return {
          objectStore() {
            return {
              put(value) {
                persisted.push([store, value]);
                const request = {};
                setTimeout(() => request.onsuccess?.(), 0);
                return request;
              },
            };
          },
        };
      },
    },
  };
  context.getChat = (id) => appState.chats.find((item) => item.id === id) || null;
  context.getCurrentChat = () => context.getChat(appState.currentChatId);
  context.getChatSearchText = () => '';
  await context.persistChat(chat);
  const [, savedChat] = persisted.find(([store]) => store === 'chats');
  assert.equal(savedChat.messages[0].content, 'history survives reload');
  assert.equal(savedChat.messages[0].attachments[0].text, 'file text');
  assert.equal(savedChat.compact.summary, 'compact survives reload');
  assert.equal(savedChat.draft.text, 'draft survives reload');
  assert.equal(savedChat.draft.pendingFiles[0].name, 'pending.txt');
}

{
  const persisted = [];
  const chat = { id: 'chat-flush', title: 'Flush', messages: [], settings: { operationMode: 'chat' }, draft: { text: '' } };
  const appState = vm.runInContext('state', context);
  const appDom = vm.runInContext('dom', context);
  appState.chats = [chat];
  appState.currentChatId = chat.id;
  appState.pendingFiles = [{ id: 'flush-file', name: 'flush.txt', text: 'flush file text' }];
  appState.editMode = { active: false, messageId: null, originalContent: '', turnId: null, originalFiles: [], chatId: null };
  appDom.messageInput = { value: 'draft typed before pagehide' };
  context.getOperationMode = () => 'chat';
  context.readSettingsSnapshot = () => ({ operationMode: 'chat', apiKey: 'flush-secret' });
  context.getChat = (id) => appState.chats.find((item) => item.id === id) || null;
  context.getCurrentChat = () => context.getChat(appState.currentChatId);
  context.getChatSearchText = () => '';
  appState.storage = {
    enabled: true,
    db: {
      transaction(store) {
        return {
          objectStore() {
            return {
              put(value) {
                persisted.push([store, value]);
                const request = {};
                setTimeout(() => request.onsuccess?.(), 0);
                return request;
              },
            };
          },
        };
      },
    },
  };
  await context.flushCurrentDraftNow({ reason: 'pagehide-test' });
  const [, savedChat] = persisted.find(([store]) => store === 'chats');
  assert.equal(savedChat.draft.text, 'draft typed before pagehide');
  assert.equal(savedChat.draft.pendingFiles[0].name, 'flush.txt');
  assert.equal(savedChat.draft.settings.apiKeyConfigured, true);
  assert.equal(savedChat.draft.settings.apiKey, undefined);
}

const imported = db.normalizeImportPayload({
  schemaVersion: 1,
  settings: { baseUrl: 'https://openrouter.ai/api/v1', modelId: 'anthropic/claude', apiKey: 'imported-key', apiKeyConfigured: true },
  chats: [{ title: 'legacy', messages: [{ role: 'user', content: 'hello', authorization: 'Bearer hidden', attachments: [{ id: 'old-file', name: 'old.txt', text: 'legacy attachment text' }] }] }],
  profiles: [{ id: 'legacy', name: 'Legacy', baseUrl: 'https://openrouter.ai/api/v1', modelId: 'x', saveKey: true, apiKey: 'profile-import-key' }],
  agents: [{ id: 'agent', name: 'Agent', password: 'agent-password' }],
  files: [{ id: 'file_2', name: 'registry.txt', text: 'registry text' }],
  semanticChunks: [{ id: 'sem_import_1', vector: [0.1, 0.2], text: 'VECTOR_CACHE_SHOULD_NOT_IMPORT' }],
  semanticchunks: [{ id: 'sem_import_2', vector: [0.3, 0.4], text: 'LOWERCASE_VECTOR_CACHE_SHOULD_NOT_IMPORT' }],
});

assert.equal(imported.schemaVersion, db.WORKSPACE_SCHEMA_VERSION);
assert.equal(imported.sourceSchemaVersion, 1);
assert.equal(imported.settings.apiKeyConfigured, false);
assert.equal(imported.profiles[0].saveKey, false);
assert.equal(imported.profiles[0].apiKey, '');
assert.equal(imported.chats[0].messages[0].content, 'hello');
assert.equal(imported.chats[0].messages[0].attachments[0].text, 'legacy attachment text');
assert.equal(imported.files[0].name, 'registry.txt');
assert.equal('semanticChunks' in imported, false);
assert.equal('semanticchunks' in imported, false);
assert.equal(JSON.stringify(imported).includes('VECTOR_CACHE_SHOULD_NOT_IMPORT'), false);
assert.equal(JSON.stringify(imported).includes('LOWERCASE_VECTOR_CACHE_SHOULD_NOT_IMPORT'), false);
assert.doesNotMatch(JSON.stringify(imported), /imported-key|profile-import-key|agent-password|Bearer hidden/);

const singleChatBackup = db.normalizeWorkspaceBackup({
  payload: {
    chat: { title: 'single', messages: [{ role: 'assistant', content: 'ok' }] },
    settings: { apiKey: 'single-key' },
  },
});

assert.equal(singleChatBackup.chats.length, 1);
assert.equal(singleChatBackup.chats[0].title, 'single');
assert.equal(singleChatBackup.settings.apiKeyConfigured, false);
assert.doesNotMatch(JSON.stringify(singleChatBackup), /single-key/);

{
  const enteredKey = `sk-proj-${'Z'.repeat(48)}`;
  const workspace = {
    chats: [{
      title: 'Secret guard',
      messages: [{
        role: 'assistant',
        content: 'ok ![inline](data:image/png;base64,EXPORTIMAGESECRET)',
        attachments: [{
          sourceId: 'F1',
          name: 'photo.png',
          type: 'image/png',
          mediaKind: 'image',
          image: {
            dataUrl: 'data:image/png;base64,EXPORTIMAGESECRET',
            previewUrl: 'data:image/png;base64,EXPORTIMAGESECRET',
            originalMime: 'image/png',
            sendMime: 'image/png',
            originalBytes: 18,
            sendBytes: 18,
          },
        }],
      }],
      settings: { apiKey: enteredKey, apiKeyConfigured: true },
      draft: { settings: { apiKey: enteredKey, apiKeyConfigured: true } },
      compact: { summary: `summary with ${enteredKey}` },
    }],
    projects: [{ id: 'p-secret', note: `project ${enteredKey}` }],
    promptProfiles: [{ id: 'prompt-secret', text: `prompt ${enteredKey}` }],
    agents: [{ id: 'agent-secret', systemPrompt: `agent ${enteredKey}`, apiKey: enteredKey }],
    files: [{ id: 'file-secret', name: 'note.txt', text: `file ${enteredKey}`, image: { dataUrl: 'data:image/png;base64,EXPORTIMAGESECRET' } }],
    profiles: [{ id: 'profile-secret', name: 'Secret profile', saveKey: true, apiKey: enteredKey }],
    projectMemories: { [enteredKey]: 'memory keyed by secret' },
    modelCatalog: { providerKey: enteredKey, detailsById: { model: { owned_by: enteredKey } } },
    modelCheckCache: { [`${enteredKey}|model|chat`]: { status: 'ok', note: enteredKey } },
  };
  const backupWithSecret = db.buildBackupPayload(workspace, {
    baseUrl: 'https://api.example/v1',
    modelId: 'secret-model',
    apiKey: enteredKey,
  });
  assert.equal(backupWithSecret.apiKey.configured, true);
  assert.equal(backupWithSecret.apiKey.exported, false);
  assert.equal(backupWithSecret.settings.apiKeyConfigured, true);
  assert.equal(backupWithSecret.profiles[0].saveKey, false);
  assert.equal(backupWithSecret.profiles[0].apiKey, '');
  assert.equal(JSON.stringify(backupWithSecret).includes(enteredKey), false, 'workspace backup must not contain the entered API key');
  assert.equal(JSON.stringify(backupWithSecret).includes('data:image'), false, 'workspace backup must not export image data URLs');
  assert.equal(JSON.stringify(backupWithSecret).includes('EXPORTIMAGESECRET'), false, 'workspace backup must redact image base64 payloads');

  const normalizedImport = db.normalizeImportPayload({
    settings: { apiKey: enteredKey, apiKeyConfigured: true },
    profiles: [{ id: 'import-profile', saveKey: true, apiKey: enteredKey }],
    modelCatalog: { providerKey: enteredKey },
    modelCheckCache: { [`cache-${enteredKey}`]: { status: 'ok', note: enteredKey } },
    projectMemories: { [enteredKey]: 'import memory keyed by secret' },
    chats: [{ title: 'Imported', messages: [{ role: 'user', content: `body ${enteredKey}` }] }],
  });
  assert.equal(normalizedImport.settings.apiKeyConfigured, false);
  assert.equal(normalizedImport.profiles[0].saveKey, false);
  assert.equal(normalizedImport.profiles[0].apiKey, '');
  assert.equal(JSON.stringify(normalizedImport).includes(enteredKey), false, 'import normalization must strip the entered API key');

  const sanitizedCatalog = context.sanitizeModelCatalogForStorage({
    providerKey: enteredKey,
    fetchedAt: '2026-05-29T00:00:00.000Z',
    expiresAt: '2026-05-29T00:05:00.000Z',
    models: ['secret-model'],
    detailsById: { 'secret-model': { owned_by: enteredKey, nested: { text: `seen ${enteredKey}` } } },
  });
  assert.equal(JSON.stringify(sanitizedCatalog).includes(enteredKey), false, 'model catalog storage must not contain the entered API key');

  const sanitizedCheckCache = context.sanitizeModelCheckCacheForStorage({
    [`https://api.example/v1|profile|secret-model|chat|${enteredKey}`]: { status: 'ok', modelId: 'secret-model' },
    'https://api.example/v1|profile|safe-model|chat': { status: 'ok', modelId: 'safe-model', detail: enteredKey },
  });
  assert.equal(Object.keys(sanitizedCheckCache).some((key) => key.includes(enteredKey)), false);
  assert.equal(JSON.stringify(sanitizedCheckCache).includes(enteredKey), false, 'model check cache storage must not contain the entered API key');

  const downloads = [];
  const exportController = window.LocalChatAI.viewExportImport.createExportImportController({
    getCurrentChat: () => ({
      id: 'chat-export-secret',
      title: 'Export Secret',
      messages: [{
        role: 'assistant',
        content: 'ok ![inline](data:image/png;base64,EXPORTIMAGESECRET)',
        attachments: [{
          sourceId: 'F1',
          name: 'photo.png',
          type: 'image/png',
          mediaKind: 'image',
          image: {
            dataUrl: 'data:image/png;base64,EXPORTIMAGESECRET',
            previewUrl: 'data:image/png;base64,EXPORTIMAGESECRET',
            originalMime: 'image/png',
            sendMime: 'image/png',
            originalBytes: 18,
            sendBytes: 18,
          },
        }],
      }],
      settings: { apiKey: enteredKey, apiKeyConfigured: true },
      draft: { settings: { apiKey: enteredKey, apiKeyConfigured: true } },
      compact: { summary: `compact ${enteredKey}` },
    }),
    downloadText: (_name, text) => downloads.push(text),
    safeFilename: (name) => name,
    nowIso: () => '2026-05-29T00:00:00.000Z',
    appVersion: 'test',
    sanitizeSettingsForStorage: context.sanitizeSettingsForStorage,
    readSettingsSnapshot: () => ({ apiKey: enteredKey, baseUrl: 'https://api.example/v1', modelId: 'secret-model' }),
    clone: (value) => JSON.parse(JSON.stringify(value)),
    toast: () => {},
    uid: (prefix) => `${prefix}_1`,
    defaultSettings: {},
    state: { projects: [] },
    normalizeChatDraft: (draft) => draft,
    rebuildChatSearchText: () => {},
    saveDraft: () => {},
    applySettings: () => {},
    restoreDraft: () => {},
    renderAll: () => {},
    persistChat: async () => {},
    persistMeta: async () => {},
    projectName: () => 'Inbox',
    bytesToHuman: () => '0 B',
  });
  exportController.exportCurrentChat();
  assert.equal(downloads.length, 1);
  assert.equal(downloads[0].includes(enteredKey), false, 'JSON export must not contain the entered API key');
  assert.equal(downloads[0].includes('data:image'), false, 'JSON export must not contain image data URLs by default');
  assert.equal(downloads[0].includes('EXPORTIMAGESECRET'), false, 'JSON export must redact image base64 payloads by default');
  assert.match(downloads[0], /"policy": "redacted"/);

  downloads.length = 0;
  // exportCurrentChat keeps a 1500 ms per-chat/format cooldown against duplicate downloads.
  await new Promise((resolveWait) => { setTimeout(resolveWait, 1600); });
  await exportController.exportCurrentChat({ includeImageData: true });
  assert.equal(downloads.length, 1);
  assert.equal(downloads[0].includes(enteredKey), false, 'full image export must still strip API keys');
  assert.equal(downloads[0].includes('data:image/png;base64,EXPORTIMAGESECRET'), true, 'full image export keeps portable dataUrl when explicitly requested');
  assert.match(downloads[0], /"policy": "full"/);

  downloads.length = 0;
  let asked = false;
  const prompted = window.LocalChatAI.viewExportImport.createExportImportController({
    getCurrentChat: () => ({
      id: 'chat-export-prompt',
      title: 'Export Prompt',
      messages: [{
        role: 'user',
        content: 'photo',
        attachments: [{
          sourceId: 'F1',
          name: 'photo.png',
          type: 'image/png',
          mediaKind: 'image',
          image: { dataUrl: 'data:image/png;base64,PROMPTIMAGE', previewUrl: 'data:image/png;base64,PROMPTIMAGE' },
        }],
      }],
      settings: {},
    }),
    downloadText: (_name, text) => downloads.push(text),
    safeFilename: (name) => name,
    nowIso: () => '2026-05-29T00:00:00.000Z',
    appVersion: 'test',
    sanitizeSettingsForStorage: context.sanitizeSettingsForStorage,
    readSettingsSnapshot: () => ({ apiKey: '', baseUrl: 'https://api.example/v1', modelId: 'model' }),
    clone: (value) => JSON.parse(JSON.stringify(value)),
    toast: () => {},
    uid: (prefix) => `${prefix}_prompt`,
    defaultSettings: {},
    state: { projects: [] },
    normalizeChatDraft: (draft) => draft,
    rebuildChatSearchText: () => {},
    saveDraft: () => {},
    applySettings: () => {},
    restoreDraft: () => {},
    renderAll: () => {},
    persistChat: async () => {},
    persistMeta: async () => {},
    projectName: () => 'Inbox',
    bytesToHuman: () => '0 B',
    confirmDialog: async () => { asked = true; return false; },
  });
  await prompted.exportCurrentChat();
  assert.equal(asked, true, 'JSON export with images must ask before including dataUrl');
  assert.equal(downloads[0].includes('PROMPTIMAGE'), false, 'declining image export keeps redacted payload');
  assert.match(downloads[0], /"policy": "redacted"/);

  const tracked = execFileSync('git', ['ls-files', '-z'], { cwd: root }).toString('utf8').split('\0').filter(Boolean).map((file) => resolve(root, file));
  assertFilesDoNotContain(enteredKey, tracked, 'git-tracked files');
  assertFilesDoNotContain(enteredKey, listFilesRecursive(resolve(root, 'docs', 'vault')), 'vault files');
  assertFilesDoNotContain(enteredKey, listFilesRecursive(resolve(root, '.local')), 'local logs and runtime metadata');
}

{
  const request = {};
  const fakeIndexedDb = {
    open(name, version) {
      assert.equal(name, 'web-chat-ai-ui-v4');
      assert.equal(version, 6);
      setTimeout(() => request.onblocked?.(), 0);
      return request;
    },
  };
  window.indexedDB = fakeIndexedDb;
  context.indexedDB = fakeIndexedDb;
  await assert.rejects(
    db.openDb({ timeoutMs: 20 }),
    /upgrade is blocked by another open tab/,
  );
}

{
  const request = {};
  const fakeDb = { closed: false, close() { this.closed = true; } };
  const fakeIndexedDb = {
    open(name, version) {
      assert.equal(name, 'web-chat-ai-ui-v4');
      assert.equal(version, 6);
      request.result = fakeDb;
      setTimeout(() => request.onsuccess?.(), 0);
      return request;
    },
  };
  window.indexedDB = fakeIndexedDb;
  context.indexedDB = fakeIndexedDb;
  const opened = await db.openDb({ timeoutMs: 100 });
  assert.equal(opened, fakeDb);
  assert.equal(fakeDb.closed, false);
}

{
  const request = {};
  const fakeDb = { close() {} };
  const fakeIndexedDb = {
    open() {
      request.result = fakeDb;
      setTimeout(() => request.onblocked?.(), 0);
      setTimeout(() => request.onsuccess?.(), 5);
      return request;
    },
  };
  window.indexedDB = fakeIndexedDb;
  context.indexedDB = fakeIndexedDb;
  const opened = await db.openDb({ timeoutMs: 100 });
  assert.equal(opened, fakeDb);
}

{
  const fakeIndexedDb = {
    open() {
      return {};
    },
  };
  window.indexedDB = fakeIndexedDb;
  context.indexedDB = fakeIndexedDb;
  await assert.rejects(
    db.openDb({ timeoutMs: 5 }),
    /open timed out after 5ms/,
  );
}

{
  const writes = [];
  let releaseChatA;
  const chatAGate = new Promise((resolve) => { releaseChatA = resolve; });
  let chatAPutStarted = false;
  const appState = vm.runInContext('state', context);
  Object.assign(appState, {
    currentChatId: 'chat-a',
    chats: [
      { id: 'chat-a', title: 'A', messages: [{ role: 'user', content: 'a' }], updatedAt: '2026-07-16T10:00:00.000Z', searchText: 'a', searchTextDirty: false },
      { id: 'chat-b', title: 'B', messages: [{ role: 'user', content: 'b' }], updatedAt: '2026-07-16T10:00:01.000Z', searchText: 'b', searchTextDirty: false },
    ],
    theme: 'dark',
    projects: [{ id: 'inbox', name: 'Inbox' }],
    profiles: [{ id: 'default', name: 'Default', saveKey: false, apiKey: '' }],
    activeProjectId: 'inbox',
    projectFilterId: 'all',
    activeTagFilter: '',
    favoriteOnly: false,
    favoriteHintsHidden: false,
    currentProfileId: 'default',
    activeAgentId: '',
    personas: [],
    activePersonaId: null,
    globalSystemPrompt: 'global',
    globalSystemPromptEnabled: true,
    promptProfiles: [],
    projectMemories: {},
    compactionSettings: { triggerChars: 4000, recentMessages: 4, maxSummaryChars: 1000, retryAttempts: 1 },
    modelCatalog: null,
    modelCheckCache: {},
    storage: {
      enabled: true,
      dirtyChatIds: new Set(['chat-a']),
      db: {
        transaction(store) {
          return {
            objectStore() {
              return {
                put(value) {
                  writes.push([store, value]);
                  const request = {};
                  if (store === 'chats' && value?.id === 'chat-a') {
                    chatAPutStarted = true;
                    chatAGate.then(() => setTimeout(() => request.onsuccess?.(), 0));
                  } else {
                    setTimeout(() => request.onsuccess?.(), 0);
                  }
                  return request;
                },
              };
            },
          };
        },
      },
    },
  });
  context.readSettingsSnapshot = () => ({ baseUrl: 'https://api.example/v1', modelId: 'gpt-test', apiKey: '' });
  context.nowIso = () => '2026-07-16T10:00:02.000Z';

  const flush = context.persistCurrentNow();
  for (let i = 0; i < 20 && !chatAPutStarted; i += 1) {
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  assert.equal(chatAPutStarted, true, 'persistCurrentNow must start writing the first dirty chat');
  context.schedulePersist('chat-b');
  releaseChatA();
  await flush;

  const dirtyAfter = appState.storage.dirtyChatIds;
  const wroteB = writes.some(([store, value]) => store === 'chats' && value?.id === 'chat-b');
  assert.ok(
    wroteB || (dirtyAfter && typeof dirtyAfter.has === 'function' && dirtyAfter.has('chat-b')),
    'schedulePersist during await must not lose another dirty chat (atomic dirty-set swap)',
  );
  assert.equal(
    writes.some(([store, value]) => store === 'chats' && value?.id === 'chat-a'),
    true,
    'original dirty chat must still be persisted',
  );
}

console.log(JSON.stringify({ ok: true, checks: ['schema versions', 'IndexedDB store contract', 'optional meta persistence', 'chat draft and compact persistence', 'draft flush', 'backup secret stripping', 'safe import migration', 'model cache secret stripping', 'export secret stripping', 'public file secret scan', 'IndexedDB blocked fallback', 'IndexedDB v4 normal open', 'IndexedDB transient blocked recovery', 'IndexedDB open timeout', 'persist dirty-set race'] }, null, 2));
