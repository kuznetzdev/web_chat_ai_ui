import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import vm from 'node:vm';

const root = resolve(import.meta.dirname, '..');
const html = readFileSync(resolve(root, 'local_chat_ui.html'), 'utf8');

assert.match(html, /id="exportWorkspaceBtn"/, 'the UI must expose an explicit full-workspace export action');
assert.match(html, /id="importWorkspaceBtn"/, 'the UI must expose an explicit full-workspace import action');
assert.match(html, /id="importWorkspaceInput"[^>]*accept="application\/json,\.json"/, 'full-workspace restore must use an explicit local JSON file chooser');

const window = { LocalChatAI: {} };
const context = vm.createContext({ window, console });
new vm.Script(readFileSync(resolve(root, 'src/app_view_export_import.js'), 'utf8'), { filename: 'src/app_view_export_import.js' }).runInContext(context);

const workspace = {
  chats: [{ id: 'chat-1', title: 'History', messages: [{ role: 'user', content: 'keep this history' }] }],
  agents: [{ id: 'agent-1', name: 'Agent' }],
  projects: [{ id: 'project-1', name: 'Project' }],
  personas: [{ id: 'persona-1', name: 'Persona' }],
  profiles: [{ id: 'profile-1', name: 'Profile', apiKey: 'should-not-export', saveKey: true }],
  files: [{ id: 'file-1', name: 'note.txt', text: 'workspace file' }],
};
const downloads = [];
const notices = [];
let committed = null;
let replacementAttempts = 0;
const controller = window.LocalChatAI.viewExportImport.createExportImportController({
  state: { storage: { loading: false } },
  getWorkspace: () => structuredClone(workspace),
  buildWorkspaceBackup: (source) => ({
    ...structuredClone(source),
    schemaVersion: 4,
    dbSchemaVersion: 5,
    version: '0.20.1',
    exportedAt: '2026-07-24T08:00:00.000Z',
    settings: { baseUrl: 'https://api.example/v1', modelId: 'model', apiKeyConfigured: false },
    promptProfiles: [],
    projectMemories: {},
    compactionSettings: {},
    profiles: source.profiles.map((profile) => ({ ...profile, apiKey: '', saveKey: false })),
  }),
  normalizeWorkspaceBackup: (raw) => structuredClone(raw),
  replaceWorkspaceAtomically: async (next) => { replacementAttempts += 1; committed = structuredClone(next); },
  downloadText: (name, text, type) => downloads.push({ name, text, type }),
  safeFilename: (name) => name,
  nowIso: () => '2026-07-24T08:00:00.000Z',
  toast: (message, type) => notices.push({ message, type }),
});

const exported = await controller.exportWorkspace();
assert.equal(downloads.length, 1, 'full workspace export must download one local JSON document');
assert.equal(downloads[0].type, 'application/json;charset=utf-8');
assert.equal(JSON.stringify(exported).includes('should-not-export'), false, 'workspace export must redact API/profile keys');
assert.equal(JSON.parse(downloads[0].text).chats[0].title, 'History');

await controller.importWorkspace({ text: async () => JSON.stringify(exported) });
assert.equal(replacementAttempts, 1, 'restore must use one atomic workspace replacement');
assert.deepEqual(committed.chats, workspace.chats);
assert.deepEqual(committed.agents, workspace.agents);
assert.deepEqual(committed.projects, workspace.projects);
assert.deepEqual(committed.personas, workspace.personas);
assert.deepEqual(committed.profiles[0], { id: 'profile-1', name: 'Profile', apiKey: '', saveKey: false });
assert.deepEqual(committed.files, workspace.files);

const beforeInvalidImport = structuredClone(committed);
await assert.rejects(
  controller.importWorkspace({ text: async () => '{}' }),
  /backup|workspace|schema|collection|версия|резервн/i,
  'an object without the backup envelope must not be treated as an empty workspace',
);
await assert.rejects(
  controller.importWorkspace({ text: async () => '{invalid-json' }),
  /Unexpected token|JSON/i,
  'invalid JSON must fail before confirmation or replacement',
);
assert.equal(replacementAttempts, 1, 'invalid workspace documents must never start a replacement transaction');
assert.deepEqual(committed, beforeInvalidImport, 'invalid workspace documents must leave the stored workspace unchanged');
assert.equal(notices.filter((notice) => notice.type === 'error').length, 2, 'each rejected workspace document must show an actionable error');

const malformedCollections = structuredClone(exported);
malformedCollections.agents = {};
await assert.rejects(
  controller.importWorkspace({ text: async () => JSON.stringify(malformedCollections) }),
  /collection|agents|array|коллекц/i,
  'all required workspace collections must have array types before replacement',
);
assert.equal(replacementAttempts, 1, 'malformed collections must not reach the replacement transaction');

const beforeFailedImport = structuredClone(committed);
const failingController = window.LocalChatAI.viewExportImport.createExportImportController({
  state: { storage: { loading: false } },
  getWorkspace: () => structuredClone(workspace),
  buildWorkspaceBackup: () => ({}), normalizeWorkspaceBackup: (raw) => raw,
  replaceWorkspaceAtomically: async () => { throw new Error('transaction aborted'); },
  downloadText: () => {}, safeFilename: (name) => name, nowIso: () => '2026-07-24T08:00:00.000Z',
  toast: (message, type) => notices.push({ message, type }),
});
await assert.rejects(failingController.importWorkspace({ text: async () => JSON.stringify(exported) }), /transaction aborted/);
assert.deepEqual(committed, beforeFailedImport, 'a failed restore must leave the previous workspace intact');
assert.equal(notices.some((notice) => /success/i.test(notice.type)), true, 'successful export/import must have visible completion feedback');

console.log(JSON.stringify({ ok: true, checks: ['explicit local backup UI', 'full workspace export', 'atomic restore adapter', 'secret redaction'] }));
