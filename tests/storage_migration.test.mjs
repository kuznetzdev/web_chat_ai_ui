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
  const context = vm.createContext({ window });
  new vm.Script(readFileSync(resolve(root, 'src/constants.js'), 'utf8'), { filename: 'src/constants.js' }).runInContext(context);
  new vm.Script(readFileSync(resolve(root, 'src/core.js'), 'utf8'), { filename: 'src/core.js' }).runInContext(context);
  new vm.Script(readFileSync(resolve(root, 'src/db.js'), 'utf8'), { filename: 'src/db.js' }).runInContext(context);
  return window.LocalChatAI.db;
}

const db = loadStorageHelpers();

assert.equal(db.WORKSPACE_SCHEMA_VERSION, 2);
assert.equal(db.DB_SCHEMA_VERSION, 2);
assert.equal(db.storageHealth().dbSchemaVersion, 2);

const backup = db.buildBackupPayload(
  {
    chats: [{ title: 'chat', messages: [{ role: 'user', content: 'hello', token: 'chat-token' }] }],
    projects: [{ id: 'p1', name: 'Project', secret: 'project-secret' }],
    promptProfiles: [{ id: 'pp1', token: 'prompt-token' }],
    agents: [{ id: 'a1', name: 'Agent', apiKey: 'agent-key' }],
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
assert.doesNotMatch(JSON.stringify(backup), /settings-key|profile-key|agent-key|chat-token|project-secret|prompt-token/);

const imported = db.normalizeImportPayload({
  schemaVersion: 1,
  settings: { baseUrl: 'https://openrouter.ai/api/v1', modelId: 'anthropic/claude', apiKey: 'imported-key', apiKeyConfigured: true },
  chats: [{ title: 'legacy', messages: [{ role: 'user', content: 'hello', authorization: 'Bearer hidden' }] }],
  profiles: [{ id: 'legacy', name: 'Legacy', baseUrl: 'https://openrouter.ai/api/v1', modelId: 'x', saveKey: true, apiKey: 'profile-import-key' }],
  agents: [{ id: 'agent', name: 'Agent', password: 'agent-password' }],
});

assert.equal(imported.schemaVersion, db.WORKSPACE_SCHEMA_VERSION);
assert.equal(imported.sourceSchemaVersion, 1);
assert.equal(imported.settings.apiKeyConfigured, false);
assert.equal(imported.profiles[0].saveKey, false);
assert.equal(imported.profiles[0].apiKey, '');
assert.equal(imported.chats[0].messages[0].content, 'hello');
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

console.log(JSON.stringify({ ok: true, checks: ['schema versions', 'backup secret stripping', 'safe import migration'] }, null, 2));
