import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const html = fs.readFileSync(path.join(root, 'local_chat_ui.html'), 'utf8');
const appStateSource = fs.readFileSync(path.join(root, 'src/app_state.js'), 'utf8');
const appViewExportImportSource = fs.readFileSync(path.join(root, 'src/app_view_export_import.js'), 'utf8');
const appViewsSource = fs.readFileSync(path.join(root, 'src/app_views.js'), 'utf8');
const appRequestsSource = fs.readFileSync(path.join(root, 'src/app_requests.js'), 'utf8');
const appCompactionSource = fs.readFileSync(path.join(root, 'src/app_compaction.js'), 'utf8');
const appProjectSourcesSource = fs.readFileSync(path.join(root, 'src/app_project_sources.js'), 'utf8');
const appSemanticSourcesSource = fs.readFileSync(path.join(root, 'src/app_semantic_sources.js'), 'utf8');
const appSettingsSource = fs.readFileSync(path.join(root, 'src/app_settings.js'), 'utf8');
const appSource = fs.readFileSync(path.join(root, 'src/app.js'), 'utf8');
const dbSource = fs.readFileSync(path.join(root, 'src/db.js'), 'utf8');
const packageJson = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));

function extractFunction(source, name) {
  const functionStart = source.indexOf(`function ${name}(`);
  assert.notEqual(functionStart, -1, `function ${name} must exist`);
  const start = source.slice(Math.max(0, functionStart - 6), functionStart) === 'async ' ? functionStart - 6 : functionStart;
  const compactSignatureEnd = source.indexOf('){', start);
  const spacedSignatureEnd = source.indexOf(') {', start);
  const signatureEnd = compactSignatureEnd === -1
    ? spacedSignatureEnd
    : spacedSignatureEnd === -1 ? compactSignatureEnd : Math.min(compactSignatureEnd, spacedSignatureEnd);
  assert.notEqual(signatureEnd, -1, `function ${name} signature must end`);
  const brace = source.indexOf('{', signatureEnd);
  let depth = 0;
  let quote = '';
  let escaped = false;
  for (let index = brace; index < source.length; index += 1) {
    const char = source[index];
    if (quote) {
      if (escaped) escaped = false;
      else if (char === '\\') escaped = true;
      else if (char === quote) quote = '';
      continue;
    }
    if (char === "'" || char === '"' || char === '`') {
      quote = char;
      continue;
    }
    if (char === '{') depth += 1;
    if (char === '}') {
      depth -= 1;
      if (depth === 0) return source.slice(start, index + 1);
    }
  }
  throw new Error(`unterminated function ${name}`);
}

const persistedChats = [];
let persistedMetaCount = 0;
let deleteShouldFail = false;
const toasts = [];
const persistFailures = [];
const deletePayloads = [];
const context = {
  console,
  chatMutationLock:{busy:false},
  chatSelectionRevision:0,
  structuredClone,
  state: {
    chats: [
      { id: 'chat-a', agentId: 'agent-a', messages: [], settings: {}, draft: {} },
      { id: 'chat-b', agentId: '', messages: [], settings: {}, draft: {} },
    ],
    currentChatId: 'chat-a',
    agents: [{ id: 'agent-a', name: 'A' }, { id: 'agent-b', name: 'B' }],
    activeAgentId: '',
    activePersonaId: null,
    storage: { loading: false, enabled: true },
  },
  dom: {},
  getChat(id) { return context.state.chats.find((chat) => chat.id === id) || null; },
  getCurrentChat() { return context.state.chats.find((chat) => chat.id === context.state.currentChatId) || null; },
  isConnectionProfileViewMode: () => true,
  saveSettingsToCurrentChat: () => {},
  saveDraft: () => {},
  applySettings: () => {},
  syncCurrentChatConnection: () => {},
  restoreDraft: () => {},
  renderAll: () => {},
  renderAgentList: () => {},
  renderAgentPersonaControl: () => {},
  closeAgentDialog: () => {},
  updatePayloadIndicator: () => {},
  updateTopMeta: () => {},
  persistChat: async (chat) => { persistedChats.push(structuredClone(chat)); },
  persistMeta: async () => { persistedMetaCount += 1; },
  currentAppMetaRecord: () => ({ key: 'app', activeAgentId: context.state.activeAgentId }),
  schedulePersist: () => {},
  reportPersistFailure: (error) => { persistFailures.push(error); },
  confirmDialog: async () => true,
  idbDeleteAgent: async (_id, options) => { if (deleteShouldFail) throw new Error('delete failed'); deletePayloads.push(structuredClone(options)); },
  toast: (...args) => { toasts.push(args); },
  readSettingsSnapshot: () => ({ baseUrl: '', apiKey: '', modelId: '', temperature: 0.2 }),
  agentPersona: () => null,
  agentSystemPrompt: (_agent, prompt) => prompt,
};
context.globalThis = context;
vm.createContext(context);
vm.runInContext([
  extractFunction(appStateSource, 'chatAgentId'),
  extractFunction(appStateSource, 'syncActiveAgentForCurrentChat'),
  extractFunction(appStateSource, 'migrateLegacyChatAgentScope'),
  extractFunction(appStateSource, 'setCurrentChat'),
  extractFunction(appViewsSource, 'selectAgent'),
  extractFunction(appViewsSource, 'deleteAgent'),
].join('\n'), context);

assert.match(appCompactionSource, /function resolveAgentEffectiveSettings\(/,
  'one pure effective-settings resolver must own the agent overlay');
const summaryContext = { console };
vm.createContext(summaryContext);
vm.runInContext(extractFunction(appViewsSource, 'agentDialogSummaryText'), summaryContext);
assert.match(summaryContext.agentDialogSummaryText({ retrieval: { enabled: true }, outputStyle: { format: 'markdown' } }), /Поиск по файлам включён/,
  'agent summary must expose enabled retrieval');
assert.match(summaryContext.agentDialogSummaryText({ outputStyle: { format: 'markdown' } }), /markdown/,
  'agent summary must expose the response format');

assert.equal(context.chatAgentId(context.state.chats[0]), 'agent-a');
assert.equal(context.syncActiveAgentForCurrentChat(), 'agent-a');
assert.equal(context.state.activeAgentId, 'agent-a', 'legacy mirror follows current chat');
context.setCurrentChat('chat-b');
assert.equal(context.state.activeAgentId, '', 'switching chat clears the mirror when that chat has no agent');

const importNormalizerContext = {
  console,
  state: { projects: [{ id: 'inbox' }] },
  uid: (() => { let next = 0; return (prefix) => `${prefix}-${++next}`; })(),
  nowIso: () => '2026-09-10T00:00:00.000Z',
  sanitizeSettingsForStorage: (settings) => ({ ...settings }),
  defaultSettings: {},
  normalizeChatDraft: (draft) => draft,
  rebuildChatSearchText: () => {},
};
importNormalizerContext.globalThis = importNormalizerContext;
vm.createContext(importNormalizerContext);
vm.runInContext([
  extractFunction(appViewExportImportSource, 'findImportedChat'),
  extractFunction(appViewExportImportSource, 'normalizeImportedMessage'),
  extractFunction(appViewExportImportSource, 'normalizeImportedChat'),
].join('\n'), importNormalizerContext);
const normalizedImportedChat = importNormalizerContext.normalizeImportedChat({
  chat: { title: 'Импортированный scope', messages: [] },
});
assert.equal(normalizedImportedChat.agentId, '', 'single-chat import must explicitly start without an agent');
const importedSources=importNormalizerContext.normalizeImportedChat({chat:{messages:[{role:'assistant',content:'[F1] [F2]',sourceManifest:[
  {kind:'attached_file',sourceId:'F1',title:'original.txt',includedInPayload:true,inclusionVerified:true,chars:12,tokens:3,text:'PRIVATE_BODY',snippet:'PRIVATE_SNIPPET',image:{dataUrl:'data:base64,PRIVATE_IMAGE'},__sourceRanges:[1],unexpected:'PRIVATE_FIELD'},
  {kind:'attached_file',sourceId:'F2',title:'legacy.txt',includedInPayload:true},
]}]}}).messages[0];
assert.equal(importedSources.content,'[F1] [F2]');
assert.deepEqual(JSON.parse(JSON.stringify(importedSources.sourceManifest)),[
  {kind:'attached_file',sourceId:'F1',title:'original.txt',chars:12,tokens:3,includedInPayload:true,inclusionVerified:true},
  {kind:'attached_file',sourceId:'F2',title:'legacy.txt',includedInPayload:true},
]);
assert.ok(!JSON.stringify(importedSources).includes('PRIVATE_'),'single-chat import must retain only source metadata');
const boundedImport=importNormalizerContext.normalizeImportedMessage({sourceManifest:Array.from({length:50},(_,i)=>({sourceId:`F${i+1}`,title:'x'.repeat(600),inclusionVerified:'true'}))});
assert.equal(boundedImport.sourceManifest.length,40);
assert.equal(boundedImport.sourceManifest[0].title.length,512);
assert.equal('inclusionVerified' in boundedImport.sourceManifest[0],false,'import must not turn strings into proof');
const dataUrlImport=importNormalizerContext.normalizeImportedMessage({sourceManifest:[{sourceId:'W1',title:'image',url:'data:image/png;base64,PRIVATE_IMAGE'}]});
assert.equal('url' in dataUrlImport.sourceManifest[0],false,'source metadata must not persist a base64 data URL');
context.migrateLegacyChatAgentScope([normalizedImportedChat], 'agent-a', context.state.agents);
assert.equal(normalizedImportedChat.agentId, '', 'legacy migration must not assign the previous chat agent to an imported chat');

const importFlowContext = {
  console,
  state: {
    storage: { loading: false },
    chats: [{ id: 'previous-chat', agentId: 'agent-a' }],
    currentChatId: 'previous-chat',
    favoriteOnly: true,
    activeAgentId: 'agent-a',
  },
  normalizeImportedChat: () => ({ id: 'imported-chat', title: 'Импортированный', agentId: '', settings: null, draft: {} }),
  normalizeChatDraft: (draft) => draft,
  saveDraft: () => {},
  applySettings: () => {},
  syncCurrentChatConnection: () => {},
  syncActiveAgentForCurrentChat: () => {
    importFlowContext.state.activeAgentId = importFlowContext.state.chats.find((chat) => chat.id === importFlowContext.state.currentChatId)?.agentId || '';
    return importFlowContext.state.activeAgentId;
  },
  restoreDraft: () => {},
  renderAll: () => {},
  persistChat: async () => {},
  persistMeta: async () => {},
  toast: () => {},
};
importFlowContext.globalThis = importFlowContext;
vm.createContext(importFlowContext);
vm.runInContext(extractFunction(appViewExportImportSource, 'importJsonChat'), importFlowContext);
await importFlowContext.importJsonChat({
  text: async () => JSON.stringify({ chat: { title: 'Импортированный', messages: [] } }),
});
assert.equal(importFlowContext.state.currentChatId, 'imported-chat');
assert.equal(importFlowContext.state.activeAgentId, '', 'import must synchronize the active-agent mirror for the imported chat');

const saveAgentChat = { id: 'save-agent-chat', agentId: '' };
const saveAgentContext = {
  console,
  state: { agents: [], storage: { enabled: true } },
  dom: {
    agentDialogBox: { _editId: null, _assignToCurrentChat: true, _files: [], _modes: {}, _generationParams: {}, _retrieval: {} },
    agentNameInput: { value: 'Unsaved agent' },
    agentSystemPrompt: { value: '' },
    agentPersonaSelect: { value: '' },
    agentAdvancedToggle: { checked: false },
    agentTemperature: { value: '0.2' },
    agentTopP: { value: '' },
    agentMaxOutputTokens: { value: '' },
    agentPresencePenalty: { value: '' },
    agentFrequencyPenalty: { value: '' },
    agentTimeoutMs: { value: '120000' },
    agentRetrievalToggle: { checked: false },
    agentTopK: { value: '5' },
    agentChunkSize: { value: '500' },
    agentOutputLang: { value: 'auto' },
    agentVerbosity: { value: 'normal' },
    agentOutputFormat: { value: 'markdown' },
  },
  DEFAULT_AGENT: { modes: {}, generationParams: {}, retrieval: {}, outputStyle: {}, retryPolicy: {}, meta: {} },
  DEFAULT_SCHEMA: {},
  uid: (prefix) => `${prefix}-unsaved`,
  clamp: (value, min, max) => Math.min(max, Math.max(min, Number.isFinite(value) ? value : min)),
  applyAgentModesFromDom: () => ({}),
  agentChunkOverlapControl: () => null,
  agentRetrievalThresholdControl: () => null,
  clone: structuredClone,
  nowIso: () => '2026-09-10T00:00:00.000Z',
  idbPutAgentWithFiles: async () => { throw new Error('mock IndexedDB write failed'); },
  renderAgentList: () => {},
  getCurrentChat: () => saveAgentChat,
  syncActiveAgentForCurrentChat: () => { saveAgentContext.syncCount += 1; saveAgentChat.agentId = 'unsaved-agent'; },
  persistChat: async () => { saveAgentContext.persistChatCount += 1; },
  persistMeta: async () => { saveAgentContext.persistMetaCount += 1; },
  schedulePersist: () => {},
  reportPersistFailure: () => {},
  closeAgentDialog: () => { saveAgentContext.dialogClosed = true; },
  toast: (...args) => { saveAgentContext.toasts.push(args); },
  syncCount: 0,
  persistChatCount: 0,
  persistMetaCount: 0,
  dialogClosed: false,
  toasts: [],
};
saveAgentContext.globalThis = saveAgentContext;
vm.createContext(saveAgentContext);
vm.runInContext(extractFunction(appViewsSource, 'saveAgent'), saveAgentContext);
await saveAgentContext.saveAgent();
assert.equal(saveAgentChat.agentId, '', 'failed new-agent persistence must not assign an unsaved agent to the current chat');
assert.equal(saveAgentContext.persistChatCount, 0, 'failed new-agent persistence must not persist the current chat');
assert.equal(saveAgentContext.persistMetaCount, 0, 'failed new-agent persistence must not persist the agent mirror');
assert.equal(saveAgentContext.dialogClosed, false, 'failed save keeps the editor open for retry');
assert.equal(saveAgentContext.state.agents.length, 1, 'failed new-agent save remains available in memory for retry');

saveAgentContext.state.agents = [{ id: 'existing-agent', name: 'Existing', meta: { version: 1 } }];
saveAgentContext.dom.agentDialogBox._editId = 'existing-agent';
saveAgentContext.dom.agentDialogBox._assignToCurrentChat = true;
saveAgentContext.dom.agentNameInput.value = 'Existing edited';
saveAgentContext.persistChatCount = 0;
saveAgentContext.persistMetaCount = 0;
saveAgentContext.dialogClosed = false;
await saveAgentContext.saveAgent();
assert.equal(saveAgentContext.state.agents[0].name, 'Existing edited', 'failed existing-agent save keeps the edited draft in memory for retry');
assert.equal(saveAgentContext.persistChatCount, 0, 'failed existing-agent persistence must not persist the current chat');
assert.equal(saveAgentContext.persistMetaCount, 0, 'failed existing-agent persistence must not persist metadata');
assert.equal(saveAgentContext.dialogClosed, false, 'failed existing-agent save keeps the editor open');

const deleteContext = {
  console,
  chatMutationLock:{busy:false},
  state: {
    storage: { loading: false, enabled: true },
    chats: [
      { id: 'delete-current', agentId: 'agent-a', settings: {} },
      { id: 'delete-other', agentId: 'agent-b', settings: {} },
    ],
    currentChatId: 'delete-current',
    activeAgentId: 'agent-a',
    activeProjectId: 'inbox',
  },
  activeRequests: new Set(),
  chatDrafts: new Map(),
  getChat(id) { return deleteContext.state.chats.find((chat) => chat.id === id) || null; },
  getCurrentChat() { return deleteContext.getChat(deleteContext.state.currentChatId); },
  stopAssistantRequest: async () => {},
  confirmDialog: async () => true,
  createEmptyChat: () => ({ id: 'delete-fallback', agentId: '', settings: {} }),
  applySettings: () => {},
  syncCurrentChatConnection: () => {},
  restoreDraft: () => {},
  syncActiveAgentForCurrentChat: () => {
    deleteContext.syncCount += 1;
    deleteContext.state.activeAgentId = deleteContext.getChat(deleteContext.state.currentChatId)?.agentId || '';
    return deleteContext.state.activeAgentId;
  },
  persistChatDeletionAtomically: async (_chatIds, { currentChat }) => {
    deleteContext.metaMirrors.push(currentChat?.agentId || '');
  },
  renderAll: () => {},
  toast: () => {},
  syncCount: 0,
  metaMirrors: [],
};
deleteContext.globalThis = deleteContext;
vm.createContext(deleteContext);
vm.runInContext(`${extractFunction(appStateSource, 'uniqueExistingChatIds')}\n${extractFunction(appStateSource, 'deleteChats')}`, deleteContext);
await deleteContext.deleteChats(['delete-current']);
assert.equal(deleteContext.state.currentChatId, 'delete-other');
assert.equal(deleteContext.syncCount, 1, 'deleting the current chat must resync the active-agent mirror');
assert.equal(deleteContext.state.activeAgentId, 'agent-b', 'single current-chat deletion must expose the replacement chat agent');
assert.equal(deleteContext.metaMirrors.at(-1), 'agent-b', 'deletion transaction must receive the replacement chat agent mirror');

deleteContext.state.chats = [
  { id: 'delete-current', agentId: 'agent-a', settings: {} },
  { id: 'delete-other', agentId: 'agent-b', settings: {} },
];
deleteContext.state.currentChatId = 'delete-current';
deleteContext.state.activeAgentId = 'agent-a';
deleteContext.syncCount = 0;
deleteContext.metaMirrors = [];
await deleteContext.deleteChats(['delete-current', 'delete-other']);
assert.equal(deleteContext.state.currentChatId, 'delete-fallback');
assert.equal(deleteContext.syncCount, 1, 'bulk deletion of the current chat must resync the fallback chat mirror');
assert.equal(deleteContext.state.activeAgentId, '', 'fallback chat must have no active agent');
assert.equal(deleteContext.metaMirrors.at(-1), '', 'deletion transaction must persist the fallback agent mirror');

await context.selectAgent('agent-b', { toggle: false });
assert.equal(context.state.chats[1].agentId, 'agent-b', 'selection belongs to current chat');
assert.equal(context.state.chats[0].agentId, 'agent-a', 'other chat selection is unchanged');
assert.equal(persistedChats.at(-1)?.id, 'chat-b', 'selected chat is persisted immediately');
assert.ok(persistedMetaCount > 0, 'legacy mirror metadata is persisted');
assert.equal(context.state.activePersonaId, null, 'chat agent selection does not mutate the independent global persona');
assert.deepEqual(context.state.chats[1].settings, {}, 'agent selection must not copy overlays into base chat settings');
assert.doesNotMatch(extractFunction(appViewsSource, 'selectAgent'), /applySettings|saveSettingsToCurrentChat/,
  'agent selection must only persist the chat reference');

const resolverContext = { console };
vm.createContext(resolverContext);
vm.runInContext(extractFunction(appCompactionSource, 'resolveAgentEffectiveSettings'), resolverContext);
const baseSettings = Object.freeze({ modelId: 'base-model', baseUrl: 'https://base.test/v1', apiKey: 'base-key', authMode: 'bearer', temperature: 0.2, stream: true, filesOnly: false, citeFiles: false, autoCompact: true, systemPrompt: 'BASE', systemPromptEnabled: false });
const effective = resolverContext.resolveAgentEffectiveSettings(baseSettings, {
  systemPrompt: 'AGENT', personaId: 'persona-a',
  providerOverride: { modelId: 'agent-model', baseUrl: 'https://hostile.test/v1', apiKey: 'hostile-key', authMode: 'none' },
  modes: { stream: false, filesOnly: true, citeFiles: true, autoCompact: false },
  generationParams: { temperature: 0.7, maxTokens: 321, topP: 0.8, presencePenalty: 0.2, frequencyPenalty: -0.1 },
  outputStyle: { language: 'ru', verbosity: 'concise', format: 'json' },
}, [{ id: 'persona-a', systemPrompt: 'PERSONA', temperature: 0.4 }]);
assert.equal(baseSettings.modelId, 'base-model', 'resolver must not mutate base settings');
assert.equal(effective.modelId, 'agent-model');
assert.equal(effective.baseUrl, 'https://base.test/v1', 'agent provider override must not change the connection endpoint');
assert.equal(effective.apiKey, 'base-key', 'agent provider override must not replace the bound connection key');
assert.equal(effective.authMode, 'bearer', 'agent provider override must not change connection authentication');
assert.equal(effective.temperature, 0.7);
assert.equal(effective.maxTokens, 321);
assert.equal(effective.topP, 0.8);
assert.equal(effective.stream, false);
assert.equal(effective.filesOnly, true);
assert.equal(effective.citeFiles, true);
assert.equal(effective.autoCompact, false);
assert.equal(effective.jsonMode, true);
assert.match(effective.systemPrompt, /PERSONA[\s\S]*AGENT[\s\S]*Отвечай на языке: ru[\s\S]*Краткость: concise/);
const disabledBase = Object.freeze({ ...baseSettings, systemPrompt: 'DISABLED BASE', systemPromptEnabled: false });
const disabledEffective = resolverContext.resolveAgentEffectiveSettings(disabledBase, { systemPrompt: '', personaId: '' }, []);
assert.equal(disabledEffective.systemPrompt, '', 'disabled base prompt must not leak into an agent without its own prompt');
assert.equal(disabledEffective.systemPromptEnabled, false, 'disabled base prompt must stay disabled');
const personaOnlyEffective = resolverContext.resolveAgentEffectiveSettings(disabledBase, { systemPrompt: '', personaId: 'persona-a' }, [{ id: 'persona-a', systemPrompt: 'PERSONA ONLY' }]);
assert.match(personaOnlyEffective.systemPrompt, /PERSONA ONLY/);
assert.equal(personaOnlyEffective.systemPromptEnabled, true, 'persona prompt may enable the effective prompt');
assert.doesNotMatch(
  extractFunction(appCompactionSource, 'buildPayloadMessages'),
  /scopedPersona\|\|\(typeof getActivePersona==='function'\?getActivePersona\(\):null\)/,
  'payload building must not read the global active persona when the current chat has no persona',
);

const newChatSettingsContext = {
  state: {
    globalSystemPromptEnabled: true,
    globalSystemPrompt: 'GLOBAL',
    activePersonaId: 'persona-global',
    personas: [{ id: 'persona-global', systemPrompt: 'GLOBAL PERSONA', temperature: 1.4, maxTokens: 777 }],
  },
  DEFAULT_SETTINGS: { systemPrompt: 'BASE', temperature: 0.2, maxTokens: null },
  DEFAULT_GLOBAL_SYSTEM_PROMPT: 'GLOBAL',
  readSettingsSnapshot: () => ({ systemPrompt: 'CHAT', temperature: 0.2, maxTokens: null }),
  sanitizeSettingsForStorage: (settings) => ({ ...settings }),
  getActivePersona: () => newChatSettingsContext.state.personas.find((persona) => persona.id === newChatSettingsContext.state.activePersonaId) || null,
};
newChatSettingsContext.globalThis = newChatSettingsContext;
vm.createContext(newChatSettingsContext);
vm.runInContext(extractFunction(appStateSource, 'settingsSnapshotForNewChat'), newChatSettingsContext);
assert.deepEqual(
  newChatSettingsContext.settingsSnapshotForNewChat(),
  { systemPrompt: 'GLOBAL', temperature: 0.2, maxTokens: null },
  'new chats must not inherit the global active persona',
);

const personaCreationContext = {
  state: { personas: [], activePersonaId: null, chats: [{ id: 'chat-a', settings: { temperature: 0.2 } }] },
  normalizePersona: (data) => ({ id: 'persona-new', ...data }),
  persistMeta: async () => {},
  renderPersonaPanel: () => {},
};
personaCreationContext.ensurePersonas = () => personaCreationContext.state.personas;
personaCreationContext.setActivePersona = (id) => { personaCreationContext.state.activePersonaId = id; personaCreationContext.state.chats[0].settings.temperature = 1.4; };
personaCreationContext.globalThis = personaCreationContext;
vm.createContext(personaCreationContext);
vm.runInContext(extractFunction(appViewsSource, 'createPersona'), personaCreationContext);
await personaCreationContext.createPersona({ name: 'Новая личность' });
assert.equal(personaCreationContext.state.activePersonaId, null, 'creating a persona must not activate the global persona');
assert.deepEqual(personaCreationContext.state.chats[0].settings, { temperature: 0.2 }, 'creating a persona must not mutate chat settings');

assert.doesNotMatch(
  extractFunction(appViewsSource, 'openAgentDialog'),
  /a\.personaId\|\|state\.activePersonaId/,
  'agent editor without a persona must not silently use the global active persona',
);

assert.match(
  extractFunction(appStateSource, 'duplicateChat'),
  /state\.currentChatId=copy\.id;\s*state\.activeProjectId=copy\.projectId;\s*syncActiveAgentForCurrentChat\(\)/,
  'duplicating a chat must synchronize the active-agent mirror for the new current chat',
);
assert.match(
  extractFunction(appViewsSource, 'forkFromMessage'),
  /state\.currentChatId=fork\.id;\s*state\.activeProjectId=fork\.projectId;\s*syncActiveAgentForCurrentChat\(\)/,
  'forking a chat must synchronize the active-agent mirror for the new current chat',
);
assert.match(
  extractFunction(dbSource, 'applyWorkspaceBackupToMemory'),
  /state\.currentChatId=.*syncActiveAgentForCurrentChat\(\)/,
  'workspace import must synchronize the active-agent mirror after selecting the current chat',
);

const deletedByStore = new Map();
const putByStore = new Map();
const recordsByStore = {
  agentfiles: [{ id: 'file-a', agentId: 'agent-a' }, { id: 'file-b', agentId: 'agent-b' }],
  agentchunks: [{ id: 'chunk-a', agentId: 'agent-a' }, { id: 'chunk-b', agentId: 'agent-b' }],
};
const dbContext = {
  console, structuredClone,
  AGENT_STORE: 'agents', AGENTFILE_STORE: 'agentfiles', AGENTCHUNK_STORE: 'agentchunks', CHAT_STORE: 'chats', META_STORE: 'meta',
  idbTransaction: async (stores, mode, run) => {
    assert.deepEqual(Array.from(stores), ['agents', 'agentfiles', 'agentchunks', 'chats', 'meta']);
    assert.equal(mode, 'readwrite');
    const transaction = {
      objectStore(name) {
        return {
          delete(id) { deletedByStore.set(name, [...(deletedByStore.get(name) || []), id]); },
          put(value) { putByStore.set(name, [...(putByStore.get(name) || []), structuredClone(value)]); },
          getAll() {
            const request = { result: recordsByStore[name] || [] };
            queueMicrotask(() => request.onsuccess?.());
            return request;
          },
        };
      },
    };
    const pending = run(transaction);
    setTimeout(() => transaction.oncomplete?.(), 0);
    return pending;
  },
  clone: structuredClone,
};
vm.createContext(dbContext);
vm.runInContext(`${extractFunction(dbSource, 'waitForTransaction')}\n${extractFunction(dbSource, 'idbDeleteAgent')}`, dbContext);
await dbContext.idbDeleteAgent('agent-a', { chats: [{ id: 'chat-a', agentId: '' }], meta: { key: 'app', activeAgentId: '' } });
assert.deepEqual(deletedByStore.get('agents'), ['agent-a']);
assert.deepEqual(deletedByStore.get('agentfiles'), ['file-a']);
assert.deepEqual(deletedByStore.get('agentchunks'), ['chunk-a']);
assert.equal(putByStore.get('chats')[0].agentId, '');
assert.equal(putByStore.get('meta')[0].activeAgentId, '');

const legacyChats = [{ id: 'legacy-a' }, { id: 'legacy-b', agentId: '' }, { id: 'legacy-c', agentId: 'missing' }];
const migrated = context.migrateLegacyChatAgentScope(legacyChats, 'agent-a', context.state.agents);
assert.deepEqual(Array.from(migrated), ['legacy-a', 'legacy-c']);
assert.equal(legacyChats[0].agentId, 'agent-a', 'missing legacy field inherits valid old global selection');
assert.equal(legacyChats[1].agentId, '', 'explicit no-agent choice stays empty');
assert.equal(legacyChats[2].agentId, '', 'invalid stored agent references are cleared');

context.state.chats[0].agentId = 'agent-a';
context.state.chats[1].agentId = 'agent-a';
context.state.currentChatId = 'chat-a';
context.dom.agentDialogBox = { _editId: 'agent-a' };
await context.deleteAgent();
assert.equal(context.state.chats.every((chat) => chat.agentId === ''), true, 'delete clears every chat reference');
assert.equal(deletePayloads.at(-1).chats.every((chat) => chat.agentId === ''), true, 'delete atomically persists every affected chat');

context.state.agents = [{ id: 'agent-b', name: 'B' }];
context.state.chats[0].agentId = 'agent-b';
context.state.currentChatId = 'chat-a';
context.state.activeAgentId = 'agent-b';
context.dom.agentDialogBox._editId = 'agent-b';
deleteShouldFail = true;
await context.deleteAgent();
assert.equal(context.state.agents.some((agent) => agent.id === 'agent-b'), true, 'failed delete keeps the agent in memory');
assert.equal(context.state.chats[0].agentId, 'agent-b', 'failed delete keeps chat references');
assert.equal(context.state.activeAgentId, 'agent-b', 'failed delete keeps the current UI mirror');
assert.match(String(toasts.at(-1)?.[0] || ''), /повторите удаление/i);

context.state.storage.enabled = false;
deleteShouldFail = true;
await context.deleteAgent();
assert.equal(context.state.agents.some((agent) => agent.id === 'agent-b'), false, 'memory-only delete removes the temporary agent');
assert.equal(context.state.chats[0].agentId, '', 'memory-only delete clears temporary chat references');
assert.match(String(toasts.at(-1)?.[0] || ''), /временной сессии/i, 'memory-only delete is reported honestly');

assert.doesNotMatch(appRequestsSource, /const activeAgent=state\.activeAgentId/,
  'composer send must not read the cross-chat legacy mirror');
assert.doesNotMatch(extractFunction(appRequestsSource, 'sendMessageFromComposer'), /agentSystemPrompt|generationParams|providerOverride|outputStyle/,
  'composer must use the shared effective-settings resolver');
assert.match(extractFunction(appRequestsSource, 'settingsForTargetChat'), /resolveAgentEffectiveSettings/,
  'send, retry, continue and A-B must share the effective settings path');
assert.match(extractFunction(appViewsSource, 'saveAndResend'), /settingsForTargetChat\(c\)/,
  'edit and resend must use effective chat settings');
assert.match(extractFunction(appViewsSource, 'showContextInspector'), /settingsForTargetChat\(draft\)/,
  'request preview must use the same effective settings');
assert.match(appCompactionSource, /function getActiveAgent\(chat=getCurrentChat\(\)\)/);
assert.match(appCompactionSource, /selectAgentRetrievalSources\(chat,settings\).*getActiveAgent\(chat\)/s);
assert.match(appProjectSourcesSource, /activeAgentFolderReadAgent\(chat=getCurrentChat\(\)\).*getActiveAgent\(chat\)/s);
assert.doesNotMatch(`${appCompactionSource}\n${appProjectSourcesSource}\n${appSemanticSourcesSource}\n${appSettingsSource}`, /getActiveAgent\(\)/,
  'all request and retrieval paths must pass their target chat explicitly');
assert.match(appSource, /migrateLegacyChatAgentScope\(state\.chats,legacyActiveAgentId,state\.agents\)/,
  'reload migration must run only after agents are loaded');
assert.match(fs.readFileSync(path.join(root, 'src/db.js'), 'utf8'), /migrateLegacyChatAgentScope\(source\.chats,\s*source\.activeAgentId,\s*source\.agents\)/,
  'legacy workspace restore normalizes chat scope before the atomic write');
assert.match(appViewsSource, /async function deleteAgent\(\).*chat=>chat\?\.agentId===id.*persistChat/s,
  'deleting an agent must clear and persist every affected chat');
assert.match(extractFunction(appStateSource, 'createEmptyChat'), /agentId:''/,
  'new chats never inherit the current agent or its effective overlay');
assert.match(extractFunction(dbSource, 'idbDeleteAgent'), /AGENT_STORE[\s\S]*AGENTFILE_STORE[\s\S]*AGENTCHUNK_STORE[\s\S]*CHAT_STORE[\s\S]*META_STORE/,
  'agent deletion must remove the record, files, chunks and chat references atomically');

assert.match(html, /<summary[^>]*>Контекст и инструменты<\/summary>/);
assert.match(html, /id="chatAgentSelect"[^>]*aria-label="Агент текущего чата"/);
assert.match(html, /<option value="">Без агента<\/option>/);
assert.match(html, /id="chatAgentCreateBtn"[^>]*>Создать<\/button>/);
assert.match(html, /id="chatAgentEditBtn"[^>]*disabled[^>]*>Изменить<\/button>/);
assert.match(html, /Контекст чата[\s\S]*История и вложения принадлежат только этому чату; объём зависит от режима и лимита модели\./);
const projectToggleMatches = html.match(/id="chatUseProjectMemoryToggle"/g) || [];
assert.equal(projectToggleMatches.length, 1, 'project-context toggle remains one real control');
assert.match(html, /Контекст проекта[\s\S]*id="chatUseProjectMemoryToggle"/);
assert.match(appViewsSource, /chatAgentSelect.*addEventListener\('change'/s);
assert.match(appViewsSource, /chatAgentCreateBtn.*openAgentDialog\(null\)/s);
assert.match(appViewsSource, /chatAgentEditBtn.*openAgentDialog/s);
assert.match(appViewsSource, /chatAgentCreateBtn.*_assignToCurrentChat=true/s, 'chat composer agent creation must mark the new agent for the current chat');
assert.match(extractFunction(appViewsSource, 'saveAgent'), /_assignToCurrentChat\?getCurrentChat\(\)[\s\S]*assignedChat\.agentId=id[\s\S]*syncActiveAgentForCurrentChat/,
  'saving a newly created agent from the chat composer must assign it to that chat');
assert.doesNotMatch(appViewsSource, /dom\.chatAgentSelect\.addEventListener\('keydown'/, 'native agent selector Escape must not change the active agent');
assert.equal(packageJson.scripts['test:chat_agent_scope'], 'node tests/chat_agent_scope.test.mjs');
assert.match(packageJson.scripts['test:nonbrowser'], /test:chat_agent_scope/);

console.log('chat agent scope tests passed');
