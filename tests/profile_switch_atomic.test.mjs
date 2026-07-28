import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';

const source = await readFile(new URL('../src/app_state.js', import.meta.url), 'utf8');
const chat = {
  id: 'chat-1',
  updatedAt: 'before',
  settings: { baseUrl: 'https://a.example/v1', modelId: 'model-a', apiKey: 'key-a' },
};
const state = {
  chats: [chat],
  currentChatId: chat.id,
  profiles: [
    { id: 'profile-a', name: 'A', baseUrl: 'https://a.example/v1', modelId: 'model-a', apiKey: 'key-a', saveKey: true },
    { id: 'profile-b', name: 'B', baseUrl: 'https://b.example/v1', modelId: 'model-b', apiKey: 'key-b', saveKey: true },
  ],
  currentProfileId: 'profile-a',
  models: ['model-a'],
  modelDetails: { 'model-a': { owner: 'a' } },
  modelCatalog: { providerKey: 'a' },
  modelAvailability: { items: { 'model-a': { status: 'ok' } } },
  modelCatalogUi: { status: 'ready' },
};
const dom = {
  baseUrl: { value: 'https://a.example/v1' },
  modelInput: { value: 'model-a' },
  apiKey: { value: 'key-a' },
  profileSaveKeyToggle: { checked: true },
  topModelSelect: null,
};
const context = vm.createContext({
  state,
  dom,
  console,
  document: undefined,
  getCurrentChat: () => chat,
  readSettingsSnapshot: () => ({
    baseUrl: dom.baseUrl.value,
    modelId: dom.modelInput.value,
    apiKey: dom.apiKey.value,
  }),
  sanitizeSettingsForStorage: (settings) => JSON.parse(JSON.stringify(settings)),
  nowIso: () => 'after',
});
new vm.Script(source, { filename: 'src/app_state.js' }).runInContext(context);

let persistCalls = 0;
let attemptedChat = null;
Object.assign(context, {
  persistProfileAndCurrentChatAtomically: async (currentChat) => {
    persistCalls += 1;
    attemptedChat = JSON.parse(JSON.stringify(currentChat));
    throw new Error('second-stage chat write aborted');
  },
  resetModelCatalogState: () => {
    state.models = [];
    state.modelDetails = {};
    state.modelCatalog = null;
    state.modelAvailability = { items: {} };
    state.modelCatalogUi = { status: 'idle' };
  },
  renderConnectionProfileEditor: () => {},
  renderProfileOptions: () => {},
  renderModelOptions: () => {},
  renderModelCatalogUi: () => {},
  setConnectionStatus: () => {},
  setConnectionProfileCheckStatus: () => {},
  setProfileEditorStatus: () => {},
  syncModelSelectToInput: () => {},
  updateTopMeta: () => {},
  updatePayloadIndicator: () => {},
  applySettings: (settings) => {
    dom.baseUrl.value = settings.baseUrl || '';
    dom.modelInput.value = settings.modelId || '';
    dom.apiKey.value = settings.apiKey || '';
  },
});

await assert.rejects(
  vm.runInContext("applyProfile('profile-b')", context),
  /second-stage chat write aborted/,
);

assert.equal(persistCalls, 1, 'profile switch must attempt one atomic write');
assert.equal(attemptedChat.settings.baseUrl, 'https://b.example/v1');
assert.equal(attemptedChat.settings.modelId, 'model-b');
assert.equal(state.currentProfileId, 'profile-a');
assert.equal(chat.settings.baseUrl, 'https://a.example/v1');
assert.equal(chat.settings.modelId, 'model-a');
assert.equal(dom.baseUrl.value, 'https://a.example/v1');
assert.equal(dom.modelInput.value, 'model-a');

console.log('profile switch atomic rollback: PASS');
