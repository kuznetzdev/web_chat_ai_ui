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

const originalProfiles = JSON.parse(JSON.stringify(state.profiles));
const originalProfileId = state.currentProfileId;
dom.profileName.value = 'Delayed profile';
dom.baseUrl.value = 'https://delayed.example/v1';
dom.modelInput.value = 'model-delayed';
dom.apiKey.value = 'key-delayed';
dom.profileSaveKeyToggle.checked = true;
renderProfileOptionsCalls = 0;
vm.runInContext("connectionProfileEditorMode='create'", context);

let releaseCreatePersistence;
context.persistProfileAndCurrentChatAtomically = () => new Promise((resolve) => {
  releaseCreatePersistence = resolve;
});
const delayedCreate = vm.runInContext('submitConnectionProfileEdit()', context);
await Promise.resolve();

assert.equal(vm.runInContext('connectionProfileEditorMode', context), 'create', 'create editor must remain open while persistence is pending');
assert.equal(dom.profileEditorSaveBtn.disabled, true, 'pending create must disable duplicate submit');
for (const key of ['profileName', 'baseUrl', 'apiKey', 'modelInput', 'profileSaveKeyToggle', 'profileSelect', 'createProfileBtn', 'editProfileBtn', 'renameProfileBtn', 'deleteProfileBtn', 'profileEditorCancelBtn']) {
  assert.equal(dom[key].disabled, true, `pending create must lock ${key}`);
}
assert.equal(dom.loadModelsBtn.disabled, true, 'pending profile mutation must block catalog loading');
assert.equal(dom.checkSelectedModelsBtn.disabled, true, 'pending profile mutation must block availability checks');
assert.equal(modelSearchResults.inert, true, 'pending profile mutation must make catalog results inert');
assert.equal(modelSearchResults.getAttribute('aria-disabled'), 'true');
assert.equal(modelResultButton.disabled, true, 'pending profile mutation must disable rendered model choices');
assert.equal(editorContainer.getAttribute('aria-busy'), 'true', 'pending profile mutation must expose aria-busy');
const lockedDraft = { name: dom.profileName.value, baseUrl: dom.baseUrl.value, modelId: dom.modelInput.value };
if (!dom.profileName.disabled) dom.profileName.value = 'lost edit';
if (!dom.baseUrl.disabled) dom.baseUrl.value = 'https://lost.example/v1';
assert.deepEqual({ name: dom.profileName.value, baseUrl: dom.baseUrl.value, modelId: dom.modelInput.value }, lockedDraft, 'disabled fields must preserve the pending draft');
dom.profileSelect.value = 'profile-b';
const pendingProfileId = state.currentProfileId;
assert.equal(await vm.runInContext("applyProfile('profile-b')", context), false, 'pending mutation must reject a competing profile apply');
assert.equal(dom.profileSelect.value, originalProfileId, 'rejected profile apply must restore the locked selection');
assert.equal(state.currentProfileId, pendingProfileId, 'rejected profile apply must not change the pending transaction state');
const pendingChatSettings = JSON.parse(JSON.stringify(chat.settings));
assert.equal(vm.runInContext("selectModelById('model-b')", context), false, 'direct model selection must fail closed while profile persistence is pending');
let keyboardPrevented = 0;
context.pendingPickerEvent = { key: 'Enter', preventDefault: () => { keyboardPrevented += 1; } };
assert.equal(vm.runInContext('handleModelPickerKeydown(pendingPickerEvent, dom.modelSearchResults)', context), false, 'keyboard model selection must fail closed while profile persistence is pending');
assert.equal(dom.modelInput.value, lockedDraft.modelId, 'blocked model selection must preserve the editor draft');
assert.deepEqual(JSON.parse(JSON.stringify(chat.settings)), pendingChatSettings, 'blocked model selection must preserve chat settings');
assert.equal(saveSettingsCalls, 0, 'blocked model selection must not persist chat settings');
assert.equal(keyboardPrevented, 0, 'blocked keyboard path must stop before picker behavior');
assert.equal(renderProfileOptionsCalls, 0, 'pending create must not publish the optimistic profile list');

releaseCreatePersistence();
await delayedCreate;
assert.equal(vm.runInContext('connectionProfileEditorMode', context), 'view', 'successful create must transition once after persistence');
assert.equal(dom.profileEditorSaveBtn.disabled, false, 'successful create must restore submit availability');
assert.equal(editorContainer.getAttribute('aria-busy'), 'false');
assert.equal(modelSearchResults.inert, false);
assert.equal(modelResultButton.disabled, false, 'catalog owner render must restore result button state');
assert.equal(dom.checkSelectedModelsBtn.disabled, true, 'no-target availability state must remain disabled after unlock');
assert.equal(renderProfileOptionsCalls, 1, 'successful create must publish profiles once');

state.profiles = JSON.parse(JSON.stringify(originalProfiles));
state.currentProfileId = originalProfileId;
dom.profileName.value = 'Rejected profile';
dom.baseUrl.value = 'https://rejected.example/v1';
dom.modelInput.value = 'model-rejected';
dom.apiKey.value = 'key-rejected';
dom.profileSaveKeyToggle.checked = true;
renderProfileOptionsCalls = 0;
vm.runInContext("connectionProfileEditorMode='create'", context);
context.persistProfileAndCurrentChatAtomically = async () => { throw new Error('create persistence rejected'); };

await assert.rejects(vm.runInContext('submitConnectionProfileEdit()', context), /create persistence rejected/);
assert.deepEqual(JSON.parse(JSON.stringify(state.profiles)), originalProfiles, 'failed create must roll back the optimistic profile');
assert.equal(state.currentProfileId, originalProfileId, 'failed create must restore the previous current profile');
assert.equal(vm.runInContext('connectionProfileEditorMode', context), 'create');
assert.equal(dom.profileEditorSaveBtn.disabled, false, 'failed create must allow a corrected resubmit');
assert.equal(dom.profileName.value, 'Rejected profile', 'failed create must preserve the entered name');
assert.equal(dom.baseUrl.value, 'https://rejected.example/v1', 'failed create must preserve the entered endpoint');
assert.equal(renderProfileOptionsCalls, 0, 'failed create must not publish an intermediate profile list');

state.profiles = JSON.parse(JSON.stringify(originalProfiles));
state.currentProfileId = originalProfileId;
dom.profileSelect.value = originalProfileId;
vm.runInContext("connectionProfileEditorMode='view'", context);
vm.runInContext('beginConnectionProfileEdit()', context);
assert.equal(dom.loadModelsBtn.disabled, true, 'edit mode must keep catalog loading disabled');
assert.equal(dom.checkSelectedModelsBtn.disabled, true, 'edit mode must keep availability checks disabled');
vm.runInContext('cancelConnectionProfileEdit()', context);
availabilityTargets = ['model-a'];
availabilityChecking = true;
dom.checkSelectedModelsBtn.disabled = true;
let confirmCalls = 0;
let resolveDeleteConfirm;
context.confirmDialog = () => {
  confirmCalls += 1;
  return new Promise((resolve) => { resolveDeleteConfirm = resolve; });
};
const firstDelete = vm.runInContext('deleteConnectionProfile()', context);
const secondDelete = vm.runInContext('deleteConnectionProfile()', context);
await Promise.resolve();
assert.equal(confirmCalls, 1, 'double delete activation must open one confirmation dialog');
assert.equal(dom.deleteProfileBtn.disabled, true);
assert.equal(dom.profileSelect.disabled, true);
assert.equal(editorContainer.getAttribute('aria-busy'), 'true');
resolveDeleteConfirm(false);
await Promise.all([firstDelete, secondDelete]);
assert.equal(dom.deleteProfileBtn.disabled, false, 'cancelled delete must release the mutation lock');
assert.equal(dom.profileSelect.disabled, false);
assert.equal(editorContainer.getAttribute('aria-busy'), 'false');
assert.equal(dom.checkSelectedModelsBtn.disabled, true, 'checking availability state must remain disabled after unlock');

console.log('profile switch atomic rollback: PASS');
