import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import vm from 'node:vm';

const source = await readFile(new URL('../src/app_connections.js', import.meta.url), 'utf8').catch(error => {
  if (error.code === 'ENOENT') return '';
  throw error;
});
function fixture() {
  const profiles = [
    { id: 'a', name: 'A', baseUrl: 'https://same.example/api', modelId: 'default-a', authMode: 'bearer', saveKey: true, apiKey: 'synthetic-a', revision: 1 },
    { id: 'b', name: 'B', baseUrl: 'https://same.example/api', modelId: 'default-b', authMode: 'bearer', saveKey: false, apiKey: '', revision: 1 },
  ];
  const chats = [{ id: 'ca', connectionProfileId: 'a', connectionRevision: 1, settings: { modelId: 'manual-a' }, messages: [] }, { id: 'cb', connectionProfileId: 'b', connectionRevision: 1, settings: { modelId: 'manual-b' }, messages: [] }];
  const state = { profiles, chats, currentChatId: 'ca', currentProfileId: 'a' };
  const context = vm.createContext({ state, URL, Map, Object, Error, console, DEFAULT_SETTINGS: { modelId: 'default' }, getCurrentChat: () => chats.find(chat => chat.id === state.currentChatId), getChat: id => chats.find(chat => chat.id === id) });
  vm.runInContext(source, context);
  return { state, context, call: expression => vm.runInContext(expression, context) };
}
test('request receiver and credentials belong to target chat, including identical URLs', () => {
  const f = fixture();
  f.call("setSessionConnectionKey('b','https://same.example/api','synthetic-b')");
  const a = f.call("resolveRequestConnection({chatId:'ca',operation:'chat'})");
  const b = f.call("resolveRequestConnection({chatId:'cb',operation:'chat'})");
  assert.equal(a.apiKey, 'synthetic-a'); assert.equal(b.apiKey, 'synthetic-b');
  assert.equal(a.modelId, 'manual-a'); assert.equal(b.modelId, 'manual-b');
  assert.ok(Object.isFrozen(a)); assert.notEqual(a.authRevision, b.authRevision);
});
test('session key never crosses an endpoint, a tab reload, or no-auth', () => {
  const f = fixture();
  f.call("setSessionConnectionKey('b','https://same.example/api','synthetic-b')");
  f.state.profiles[1].baseUrl = 'https://new.example/api';
  assert.equal(f.call("resolveRequestConnection({chatId:'cb'})").apiKey, '');
  f.state.profiles[0].authMode = 'none';
  assert.equal(f.call("resolveRequestConnection({chatId:'ca'})").apiKey, '');
  assert.equal(fixture().call("resolveRequestConnection({chatId:'cb'})").apiKey, '');
});
test('URL validation preserves custom API paths and rejects credentials, query and fragment', () => {
  const f = fixture();
  assert.equal(f.call("normalizeConnectionBaseUrl('https://example.test/custom/api/')"), 'https://example.test/custom/api');
  for (const url of ['javascript:alert(1)', 'ftp://example.test', 'https://u:p@example.test', 'https://example.test?q=x', 'https://example.test/#x']) assert.throws(() => f.call(`normalizeConnectionBaseUrl(${JSON.stringify(url)})`));
});
test('legacy binding is exact, idempotent and fails closed for shared or unknown endpoints', () => {
  const f = fixture();
  f.state.chats.push({ id: 'legacy', settings: { baseUrl: 'https://same.example/api', modelId: 'keep-me' }, messages: [{ id: 'm', attachments: [{ sourceId: 's' }] }] });
  f.call('migrateConnectionBindings(state.chats,state.profiles)');
  const chat = f.state.chats.at(-1);
  assert.equal(chat.connectionProfileId, null); assert.equal(chat.connectionBindingStatus, 'choice-required');
  assert.equal(chat.settings.modelId, 'keep-me'); assert.equal(chat.messages[0].attachments[0].sourceId, 's');
  const once = JSON.stringify(chat); f.call('migrateConnectionBindings(state.chats,state.profiles)'); assert.equal(JSON.stringify(chat), once);
  assert.throws(() => f.call("resolveRequestConnection({chatId:'legacy'})"), /подключени/i);
});
test('legacy unique exact URL binds while retaining chat model and messages', () => {
  const f = fixture(); f.state.profiles[1].baseUrl = 'https://other.example/v2';
  f.state.chats.push({ id: 'legacy', settings: { baseUrl: 'https://other.example/v2', modelId: 'manual' }, messages: [{ id: 'm', content: 'kept' }] });
  f.call('migrateConnectionBindings(state.chats,state.profiles)');
  assert.equal(f.state.chats.at(-1).connectionProfileId, 'b'); assert.equal(f.state.chats.at(-1).settings.modelId, 'manual');
});
test('imported chat explicitly requires binding even when profile IDs match', () => {
  const f = fixture(); const chat = f.call('markImportedConnectionBinding(state.chats[0])');
  assert.equal(chat.connectionProfileId, null); assert.equal(chat.connectionBindingStatus, 'choice-required');
  assert.equal(chat.messages.length, 0); assert.equal(chat.settings.modelId, 'manual-a');
});
test('mixed legacy key material never authorizes automatic binding', () => {
  const f = fixture(); f.state.profiles.pop();
  f.state.chats.push({ id: 'mixed', settings: { baseUrl: 'https://same.example/api', apiKey: 'foreign-key', modelId: 'manual' }, messages: [] });
  f.call('migrateConnectionBindings(state.chats,state.profiles)');
  assert.equal(f.state.chats.at(-1).connectionProfileId, null);
  assert.equal('apiKey' in f.state.chats.at(-1).settings, false);
});
test('saved endpoint or account change requires recipient acknowledgment before sending history', () => {
  const f = fixture(); f.state.chats[0].messages.push({ role: 'user', content: 'private history' });
  f.state.profiles[0].recipientRevision = 1;
  assert.throws(() => f.call("resolveRequestConnection({chatId:'ca'})"));
  assert.equal(f.call("resolveRequestConnection({chatId:'ca',strict:false})").apiKey, '');
  f.state.chats[0].connectionRecipientRevision = 1;
  assert.equal(f.call("resolveRequestConnection({chatId:'ca'})").apiKey, 'synthetic-a');
});
test('saved profile returns its catalog while chat history awaits recipient acknowledgment', async () => {
  const f = fixture();
  const chat = f.state.chats[0];
  chat.messages.push({ role: 'user', content: 'private history' });
  Object.assign(f.state.profiles[0], { baseUrl: 'http://127.0.0.1:1234/v1', apiKey: 'synthetic-new', recipientRevision: 1 });
  const requests = [];
  Object.assign(f.context, {
    AbortController, TextDecoder, window: {}, normalizeBaseUrl: String, nowIso: () => new Date().toISOString(),
    stripSecretFields: value => value, persistMeta: async () => {}, setConnectionStatus: () => {},
    getActiveAgent: () => null,
  });
  vm.runInContext(await readFile(new URL('../src/app_settings.js', import.meta.url), 'utf8'), f.context);
  vm.runInContext(await readFile(new URL('../src/app_requests.js', import.meta.url), 'utf8'), f.context);
  Object.assign(f.context, {
    readSettingsFormSnapshot: () => ({ operationMode: 'chat' }),
    fetchWithTimeout: async (url, options) => {
      requests.push({ url, method: options.method, headers: options.headers, body: options.body });
      return new Response(JSON.stringify({ data: [{ id: 'local-model' }] }), { status: 200 });
    },
  });
  assert.throws(() => f.call('readRequestSettings()'), /подключени/iu);
  const catalog = await f.call('requestModels({force:true})');
  assert.deepEqual(Array.from(catalog.models), ['local-model']);
  assert.equal(requests.length, 1);
  assert.equal(requests[0].url, 'http://127.0.0.1:1234/v1/models');
  assert.equal(requests[0].method, 'GET');
  assert.equal(requests[0].headers.Authorization, 'Bearer synthetic-new');
  assert.equal(requests[0].body, undefined);
  assert.throws(() => f.call('readRequestSettings()'), /подключени/iu);
  const errors = f.call("validateForSend(settingsForTargetChat(getCurrentChat()),'follow-up',[],getCurrentChat())");
  assert.match(errors[0], /Выбрать подключение/u);
  assert.ok(!errors.some(error => /Base URL|Введите ключ/u.test(error)));

  Object.assign(f.context, {
    connectionProfileEditorMode: 'edit',
    dom: { baseUrl: { value: 'https://unsaved.invalid/v1' }, apiKey: { value: 'synthetic-draft' } },
  });
  assert.equal(f.call('readSettingsSnapshot()').baseUrl, 'https://unsaved.invalid/v1');
  await f.call('requestModels({force:true})');
  assert.equal(requests[1].url, requests[0].url, 'catalog must use the committed endpoint even with an unsaved edit');
  assert.equal(requests[1].headers.Authorization, requests[0].headers.Authorization);
});
test('echoed saved and session secrets are redacted from diagnostic text', () => {
  const f = fixture(); f.call("setSessionConnectionKey('b','https://same.example/api','synthetic-b')");
  const text = f.call("redactConnectionDiagnosticText('rejected synthetic-a and synthetic-b')");
  assert.equal(text.includes('synthetic-a'), false); assert.equal(text.includes('synthetic-b'), false);
  assert.ok(text.includes('rejected'));
});

const stateSource = await readFile(new URL('../src/app_state.js', import.meta.url), 'utf8');
test('a key explicitly re-entered for a changed endpoint is retained without forwarding an untouched key', () => {
  const f = fixture();
  Object.assign(f.context, {
    dom: {baseUrl:{value:'https://new.example/v1'},apiKey:{value:'synthetic-a'},modelInput:{value:'model'},authModeSelect:{value:'bearer'},profileSaveKeyToggle:{checked:true}},
    nowIso: () => 'now', normalizeBaseUrl: value => value,
  });
  vm.runInContext(stateSource, f.context);
  f.call("connectionProfileEditorSnapshot={settings:{baseUrl:'https://same.example/api',apiKey:'synthetic-a'}}");
  assert.throws(() => f.call('connectionProfileDraft()'), /Введите ключ заново/, 'unchanged secret must not move to a new endpoint');
  f.call("connectionProfileKeyInputUrl='https://new.example/v1'");
  assert.equal(f.call('connectionProfileDraft().apiKey'), 'synthetic-a', 'explicit re-entry must be retained');
  f.call("rememberConnectionDraftKey({id:'a',baseUrl:'https://new.example/v1',authMode:'bearer'})");
  assert.equal(f.call("connectionKeyForProfile({id:'a',baseUrl:'https://new.example/v1',authMode:'bearer'})"), 'synthetic-a');
  f.context.dom.baseUrl.value='https://third.example/v1';
  assert.throws(() => f.call('connectionProfileDraft()'), /Введите ключ заново/, 're-entry for another endpoint must not authorize this endpoint');
  f.context.dom.apiKey.value='new-key-for-second-endpoint';
  assert.throws(() => f.call('connectionProfileDraft()'), /Введите ключ заново/, 'a new key entered for another endpoint must not follow the address');
  f.context.dom.baseUrl.value='https://same.example/api';
  assert.throws(() => f.call('connectionProfileDraft()'), /Введите ключ заново/, 'a key entered for another endpoint must not return to the original endpoint');
  f.context.dom.baseUrl.value='https://new.example/v1';
  assert.equal(f.call('connectionProfileDraft().apiKey'), 'new-key-for-second-endpoint');
  f.context.dom.baseUrl.value='https://third.example/v1';
  f.context.dom.apiKey.value='';
  assert.equal(f.call('connectionProfileDraft().apiKey'), '', 'explicitly clearing the key permits saving the new endpoint');
});
test('failed profile write rolls back original chat after navigation and preserves concurrent profile deletion', async () => {
  const f = fixture(); f.state.models = []; f.state.modelDetails = {}; f.state.modelCatalog = null;
  let rejectWrite;
  Object.assign(f.context, { dom: {}, nowIso: () => 'after', persistProfileAndCurrentChatAtomically: () => new Promise((resolve, reject) => { rejectWrite = reject; }) });
  vm.runInContext(stateSource, f.context);
  const original = JSON.stringify(f.state.chats[0].settings);
  const pending = f.call("persistConnectionProfileTransaction(()=>{state.profiles=[...state.profiles];getCurrentChat().settings={modelId:'changed'}})");
  f.state.currentChatId = 'cb'; f.state.profiles = [f.state.profiles[1]];
  rejectWrite(new Error('quota'));
  await assert.rejects(pending, /quota/);
  assert.equal(JSON.stringify(f.state.chats[0].settings), original); assert.equal(f.state.chats[1].settings.modelId, 'manual-b');
  assert.equal(f.state.profiles.length, 1); assert.equal(f.state.profiles[0].id, 'b');
});
test('failed write never resurrects deleted source chat or overwrites a newer revision', async () => {
  for (const remove of [true, false]) {
    const f = fixture(); let rejectWrite;
    Object.assign(f.context, { dom: {}, nowIso: () => 'after', persistProfileAndCurrentChatAtomically: () => new Promise((resolve, reject) => { rejectWrite = reject; }) });
    vm.runInContext(stateSource, f.context);
    const pending = f.call("persistConnectionProfileTransaction(()=>{getCurrentChat().settings={modelId:'pending'}})");
    if (remove) f.state.chats.splice(0, 1);
    else { f.state.chats[0].connectionRevision += 1; f.state.chats[0].settings.modelId = 'newer'; }
    rejectWrite(new Error('write failure')); await assert.rejects(pending);
    if (remove) assert.equal(f.state.chats.some(chat => chat.id === 'ca'), false);
    else assert.equal(f.state.chats[0].settings.modelId, 'newer');
  }
});
test('synchronous post-apply error restores the local transaction', async () => {
  const f = fixture(); Object.assign(f.context, { dom: {}, nowIso: () => 'after', persistProfileAndCurrentChatAtomically: async () => {} }); vm.runInContext(stateSource, f.context);
  await assert.rejects(f.call("persistConnectionProfileTransaction(()=>{getCurrentChat().settings={modelId:'pending'}},{onApplied:()=>{throw new Error('render failed')}})"), /render failed/);
  assert.equal(f.state.chats[0].settings.modelId, 'manual-a');
});
