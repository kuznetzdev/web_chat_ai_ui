import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';

const source = await readFile(new URL('../src/app_state.js', import.meta.url), 'utf8');
const viewsSource = await readFile(new URL('../src/app_views.js', import.meta.url), 'utf8');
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
const editorAttributes = new Map();
const editorContainer = {
  dataset: { profileEditorMode: 'create' },
  setAttribute: (name, value) => editorAttributes.set(name, String(value)),
  getAttribute: (name) => editorAttributes.get(name) ?? null,
};
const control = (value = '') => ({ value, disabled: false, focus: () => {} });
const resultAttributes = new Map();
const modelResultButton = {
  ...control(),
  dataset: { modelPick: 'model-b' },
  classList: { contains: (name) => name === 'active', toggle: () => {} },
  scrollIntoView: () => {},
};
const modelSearchResults = {
  inert: false,
  setAttribute: (name, value) => resultAttributes.set(name, String(value)),
  getAttribute: (name) => resultAttributes.get(name) ?? null,
  querySelectorAll: () => [modelResultButton],
  querySelector: () => modelResultButton,
};
const dom = {
  baseUrl: control('https://a.example/v1'),
  modelInput: control('model-a'),
  apiKey: { ...control('key-a'), closest: () => null },
  profileSaveKeyToggle: { checked: true, disabled: false },
  profileName: { ...control(), focus: () => {} },
  profileSelect: { ...control('profile-a'), closest: () => editorContainer },
  profileEditorSaveBtn: { ...control(), textContent: '' },
  profileEditorCancelBtn: control(),
  createProfileBtn: control(),
  editProfileBtn: control(),
  renameProfileBtn: control(),
  deleteProfileBtn: control(),
  loadModelsBtn: control(),
  checkSelectedModelsBtn: { ...control(), dataset: {} },
  modelSearchInput: control(),
  modelSearchResults,
  topModelSelect: null,
  topModelSearchInput: null,
  topModelSearchResults: null,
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
  uid: (prefix) => `${prefix}-created`,
  normalizeBaseUrl: (value) => String(value),
  requestAnimationFrame: (callback) => callback(),
});
new vm.Script(source, { filename: 'src/app_state.js' }).runInContext(context);
const pickerFunctions = viewsSource.slice(
  viewsSource.indexOf('function setPickerActive('),
  viewsSource.indexOf('function formatCapabilities(', viewsSource.indexOf('function setPickerActive(')),
);
new vm.Script(pickerFunctions, { filename: 'src/app_views.js#model-picker' }).runInContext(context);

let persistCalls = 0;
let attemptedChat = null;
let renderProfileOptionsCalls = 0;
let availabilityTargets = [];
let availabilityChecking = false;
let saveSettingsCalls = 0;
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
  renderProfileOptions: () => { renderProfileOptionsCalls += 1; },
  renderModelOptions: () => {
    modelResultButton.disabled = false;
    context.updateModelAvailabilityPanel();
  },
  updateModelAvailabilityPanel: () => {
    dom.checkSelectedModelsBtn.disabled = availabilityTargets.length === 0 || availabilityChecking;
  },
  renderModelCatalogUi: () => {},
  setConnectionStatus: () => {},
  setConnectionProfileCheckStatus: () => {},
  setProfileEditorStatus: () => {},
  syncModelSelectToInput: () => {},
  updateTopMeta: () => {},
  updatePayloadIndicator: () => {},
  toast: () => {},
  checkConnection: async () => {},
  saveSettingsToCurrentChat: () => { saveSettingsCalls += 1; },
  renderCompareSelection: () => {},
  updateCapabilityUi: () => {},
  applySettings: (settings) => {
    dom.baseUrl.value = settings.baseUrl || '';
    dom.modelInput.value = settings.modelId || '';
    dom.apiKey.value = settings.apiKey || '';
  },
});

context.persistProfileAndCurrentChatAtomically = async () => {};
chat.connectionProfileId = 'profile-a';
chat.connectionRecipientRevision = 0;
chat.messages = [];
chat.settings.modelId = 'custom';
dom.modelInput.value = 'custom';
await vm.runInContext("applyProfile('profile-a')", context);
assert.equal(chat.settings.modelId, 'custom');
assert.equal(dom.modelInput.value, 'custom');
state.profiles[1].modelId = '';
await vm.runInContext("applyProfile('profile-b')", context);
assert.equal(chat.settings.modelId, '');
assert.equal(dom.modelInput.value, '');
const connections = await readFile(new URL('../src/app_connections.js', import.meta.url), 'utf8');
Object.assign(context, { URL, getChat: id => state.chats.find(item => item.id === id) });
new vm.Script(connections).runInContext(context);
assert.equal(context.normalizeConnectionBaseUrl('localhost:1234/v1'), 'http://localhost:1234/v1');
assert.equal(context.normalizeConnectionBaseUrl('api.example.com/v1'), 'https://api.example.com/v1');
state.profiles[1].recipientRevision = 2;
chat.connectionRecipientRevision = 0;
context.resolveRequestConnection({ chatId: chat.id });
assert.equal(chat.connectionRecipientRevision, 2);
context.confirmDialog = async () => true;
const before = state.profiles;
context.persistProfileAndCurrentChatAtomically = async () => { throw new Error('write failed'); };
await assert.rejects(context.deleteUnusedProfile('profile-a'), /write failed/);
assert.equal(state.profiles, before);
assert.equal(state.currentProfileId, 'profile-b');
assert.equal(await context.deleteUnusedProfile('profile-b'), false);
context.persistProfileAndCurrentChatAtomically = async chatArg => assert.equal(chatArg, null);
assert.equal(await context.deleteUnusedProfile('profile-a'), true);
assert.equal(state.profiles.length, 1);
assert.equal(state.currentProfileId, 'profile-b');

// Rotating an in-memory credential must evict the previous account's model list.
const profile = state.profiles[0];
profile.saveKey = false;
profile.apiKey = '';
profile.authMode = 'bearer';
dom.profileSaveKeyToggle.checked = false;
dom.apiKey.value = 'fixture-new';
context.setSessionConnectionKey(profile.id, profile.baseUrl, 'fixture-old');
context.persistProfileAndCurrentChatAtomically = async () => {};
let invalidations = 0;
context.invalidateModelCatalogForConnectionChange = () => { invalidations++; };
await context.saveConnectionProfile();
assert.equal(invalidations, 1, 'session key rotation invalidates the catalog');
dom.authModeSelect = control('none');
dom.apiKey.value = '';
await context.saveConnectionProfile();
assert.equal(invalidations, 2, 'switching auth invalidates the catalog');

// A file waiting for the first message is already recipient-sensitive.
chat.messages = [];
state.pendingFiles = [{name:'draft.txt'}];
const revisionBefore = chat.connectionRecipientRevision;
assert.throws(() => context.resolveRequestConnection({chatId:chat.id}), /подключение/);
assert.equal(chat.connectionRecipientRevision, revisionBefore);
const other = {id:'other',name:'Other',baseUrl:'https://other.example/v1',authMode:'none'};
state.profiles.push(other);
let confirmations = 0;
context.confirmDialog = async () => { confirmations++; return false; };
assert.equal(await context.applyProfile(other.id), false);
assert.equal(confirmations, 1);
assert.equal(chat.connectionProfileId, profile.id);
assert.equal(state.pendingFiles[0].name, 'draft.txt');
chat.draft = {pendingFiles:state.pendingFiles};
state.pendingFiles = [];
state.currentChatId = 'different-chat';
assert.throws(() => context.resolveRequestConnection({chatId:chat.id}), /подключение/);
