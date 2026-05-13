import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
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
          retrieval: { enabled: false, topK: 5, chunkSize: 500, chunkOverlap: 50, threshold: 0.7 },
        },
      },
    },
  };
  const context = vm.createContext({ window, setTimeout, clearTimeout });
  new vm.Script(readFileSync(resolve(root, 'src/constants.js'), 'utf8'), { filename: 'src/constants.js' }).runInContext(context);
  new vm.Script(readFileSync(resolve(root, 'src/core.js'), 'utf8'), { filename: 'src/core.js' }).runInContext(context);
  new vm.Script(readFileSync(resolve(root, 'src/db.js'), 'utf8'), { filename: 'src/db.js' }).runInContext(context);
  return { db: window.LocalChatAI.db, context, window };
}

const { db, context, window } = loadStorageHelpers();

assert.equal(db.WORKSPACE_SCHEMA_VERSION, 3);
assert.equal(db.DB_SCHEMA_VERSION, 3);
assert.equal(db.storageHealth().dbSchemaVersion, 3);

const backup = db.buildBackupPayload(
  {
    chats: [{ title: 'chat', messages: [{ role: 'user', content: 'hello', token: 'chat-token' }] }],
    projects: [{ id: 'p1', name: 'Project', secret: 'project-secret' }],
    promptProfiles: [{ id: 'pp1', token: 'prompt-token' }],
    agents: [{ id: 'a1', name: 'Agent', apiKey: 'agent-key' }],
    files: [{ id: 'file_1', name: 'legacy.txt', text: 'kept text', deletedAt: null }],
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
assert.doesNotMatch(JSON.stringify(backup), /settings-key|profile-key|agent-key|chat-token|project-secret|prompt-token/);

const imported = db.normalizeImportPayload({
  schemaVersion: 1,
  settings: { baseUrl: 'https://openrouter.ai/api/v1', modelId: 'anthropic/claude', apiKey: 'imported-key', apiKeyConfigured: true },
  chats: [{ title: 'legacy', messages: [{ role: 'user', content: 'hello', authorization: 'Bearer hidden', attachments: [{ id: 'old-file', name: 'old.txt', text: 'legacy attachment text' }] }] }],
  profiles: [{ id: 'legacy', name: 'Legacy', baseUrl: 'https://openrouter.ai/api/v1', modelId: 'x', saveKey: true, apiKey: 'profile-import-key' }],
  agents: [{ id: 'agent', name: 'Agent', password: 'agent-password' }],
  files: [{ id: 'file_2', name: 'registry.txt', text: 'registry text' }],
});

assert.equal(imported.schemaVersion, db.WORKSPACE_SCHEMA_VERSION);
assert.equal(imported.sourceSchemaVersion, 1);
assert.equal(imported.settings.apiKeyConfigured, false);
assert.equal(imported.profiles[0].saveKey, false);
assert.equal(imported.profiles[0].apiKey, '');
assert.equal(imported.chats[0].messages[0].content, 'hello');
assert.equal(imported.chats[0].messages[0].attachments[0].text, 'legacy attachment text');
assert.equal(imported.files[0].name, 'registry.txt');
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
  const request = {};
  const fakeIndexedDb = {
    open(name, version) {
      assert.equal(name, 'web-chat-ai-ui-v4');
      assert.equal(version, 3);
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
      assert.equal(version, 3);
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

console.log(JSON.stringify({ ok: true, checks: ['schema versions', 'backup secret stripping', 'safe import migration', 'IndexedDB blocked fallback', 'IndexedDB v3 normal open', 'IndexedDB transient blocked recovery', 'IndexedDB open timeout'] }, null, 2));
