import assert from 'node:assert/strict';
import test from 'node:test';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';

const stateSource = await readFile(new URL('../src/app_state.js', import.meta.url), 'utf8');
const settingsSource = await readFile(new URL('../src/app_settings.js', import.meta.url), 'utf8');
const viewsSource = await readFile(new URL('../src/app_views.js', import.meta.url), 'utf8');

function extract(source, start, end) {
  const first = source.indexOf(start);
  const last = source.indexOf(end, first + start.length);
  assert.ok(first >= 0 && last > first, 'Missing production function: ' + start);
  return source.slice(first, last);
}

test('new chat does not bypass unsaved connection editor', async () => {
  const state = { storage: { loading: false }, chats: [], currentChatId: 'old', activeProjectId: null };
  let prompts = 0;
  let saves = 0;
  const context = vm.createContext({ chatMutationLock:{busy:false},
    state,
    isConnectionProfileViewMode: () => false,
    requestConnectionProfileClose: async () => { prompts++; return false; },
    toast: () => {},
    saveSettingsToCurrentChat: () => { saves++; },
    saveDraft: () => {},
    getCurrentChat: () => null,
    createEmptyChat: () => ({ id: 'new', projectId: 'project', settings: null }),
    syncActiveAgentForCurrentChat: () => {},
    restoreDraft: () => {},
    renderAll: () => {},
    persistChat: async () => {},
    persistMeta: async () => {},
  });
  vm.runInContext(extract(stateSource, 'async function createChat(', '\nfunction cleanTitleInput('), context);
  const result = await vm.runInContext('createChat()', context);
  assert.equal(result, null);
  assert.equal(prompts, 1);
  assert.equal(saves, 0);
  assert.equal(state.chats.length, 0);
  assert.equal(state.currentChatId, 'old');
});

test('new chat waits for discard confirmation before mutating state', async () => {
  const state = { storage: { loading: false, enabled: true }, chats: [], currentChatId: 'old' };
  let resolveDecision;
  let persistCalls = 0;
  const context = vm.createContext({ chatMutationLock:{busy:false},
    state,
    isConnectionProfileViewMode: () => false,
    requestConnectionProfileClose: () => new Promise(resolve => { resolveDecision = resolve; }),
    toast: () => {},
    saveSettingsToCurrentChat: () => {},
    saveDraft: () => {},
    getCurrentChat: () => null,
    createEmptyChat: () => ({ id: 'new', projectId: 'project', settings: null }),
    syncActiveAgentForCurrentChat: () => {},
    restoreDraft: () => {},
    renderAll: () => {},
    persistChatCreationAtomically: async () => { persistCalls++; },
    persistMeta: async () => {},
  });
  vm.runInContext(extract(stateSource, 'async function createChat(', '\nfunction cleanTitleInput('), context);
  const pending = vm.runInContext('createChat()', context);
  await Promise.resolve();
  assert.equal(state.chats.length, 0);
  assert.equal(persistCalls, 0);
  resolveDecision(true);
  await pending;
  assert.equal(state.chats.length, 1);
  assert.equal(state.currentChatId, 'new');
  assert.equal(persistCalls, 1);
});

test('failed global instruction save retains draft, restores previous state and never reports success', async () => {
  const state = { storage: { enabled: true }, globalSystemPrompt: 'previous', globalSystemPromptEnabled: false };
  const dom = { globalSystemPrompt: { value: 'new draft' } };
  const toastCalls = [];
  const context = vm.createContext({ chatMutationLock:{busy:false},
    state, dom,
    DEFAULT_GLOBAL_SYSTEM_PROMPT: 'default',
    persistMeta: async () => { throw new Error('IndexedDB rejected write'); },
    updateSystemPromptGlobalIndicator: () => {},
    toast: (...args) => toastCalls.push(args),
  });
  vm.runInContext(extract(settingsSource, 'async function saveGlobalSystemPrompt(', '\nfunction applyGlobalSystemPromptToCurrentChat('), context);
  await assert.rejects(vm.runInContext("saveGlobalSystemPrompt('new draft')", context), /IndexedDB rejected write/);
  assert.equal(state.globalSystemPrompt, 'previous');
  assert.equal(state.globalSystemPromptEnabled, false);
  assert.equal(dom.globalSystemPrompt.value, 'new draft');
  assert.equal(toastCalls.some(call => call[1] === 'success'), false);
});

test('global instruction has one business-logic owner', () => {
  assert.equal((settingsSource.match(/function saveGlobalSystemPrompt\(/g) || []).length, 1);
  assert.equal((viewsSource.match(/function saveGlobalSystemPrompt\(/g) || []).length, 0);
  assert.equal((settingsSource.match(/function applyGlobalSystemPromptToCurrentChat\(/g) || []).length, 1);
  assert.equal((viewsSource.match(/function applyGlobalSystemPromptToCurrentChat\(/g) || []).length, 0);
});

test('thinking budget rejects values above the visible limit only when enabled', () => {
  const control = value => ({ value: String(value) });
  const dom = {
    maxTokens: control(''), temperature: control('0.7'), baseUrl: control('https://example.test'),
    apiKey: control(''), modelInput: control('model'), systemPrompt: control(''),
    streamToggle: { checked: true }, jsonToggle: { checked: false },
    structuredToggle: { checked: false }, jsonSchemaEditor: control(''),
    compareToggle: { checked: false }, compareModels: control(''),
    filesOnlyToggle: { checked: false }, citeFilesToggle: { checked: true },
    autoCompactToggle: { checked: true }, thinkingToggle: { checked: true },
    thinkingBudget: control(100001),
  };
  const context = vm.createContext({ chatMutationLock:{busy:false},
    dom, state: {}, DEFAULT_SETTINGS: { webSearchResultCount: 4, semanticEmbeddingModelId: '' },
    clamp: (value, min, max) => Math.max(min, Math.min(max, value)),
    normalizeBaseUrl: value => value,
    normalizeSourceContextMode: value => value,
    getOperationMode: () => 'chat', THINKING_BUDGET_MIN: 1024, THINKING_BUDGET_MAX: 100000,
  });
  vm.runInContext(extract(settingsSource, 'const THINKING_BUDGET_MIN=', '\nfunction readSettingsSnapshot('), context);
  const invalid = vm.runInContext('readSettingsFormSnapshot()', context);
  assert.ok(invalid.numericErrors.some(message => message.includes('100000')));
  assert.ok(invalid.thinkingBudget <= 100000);
  dom.thinkingToggle.checked = false;
  const disabled = vm.runInContext('readSettingsFormSnapshot()', context);
  assert.equal(disabled.numericErrors.some(message => message.includes('Бюджет размышлений')), false);
});

test('clearing chat leaves messages untouched when storage rejects the write', async () => {
  const chat = { id: 'c1', messages: [{ id: 'm1', content: 'Keep me' }], compact: { summary: 'keep' }, updatedAt: 'before' };
  const messages = chat.messages;
  const state = { storage: { enabled: true } };
  const notifications = [];
  const context = vm.createContext({ chatMutationLock:{busy:false},
    state,
    getCurrentChat: () => chat,
    activeRequests: new Map(),
    confirmDialog: async () => true,
    persistChat: async () => { throw new Error('quota exceeded'); },
    nowIso: () => 'after',
    markChatSearchDirty: () => {},
    renderAll: () => {},
    toast: (...args) => notifications.push(args),
    console,
  });
  vm.runInContext(extract(stateSource, 'const pendingChatClearIds=new Set();', '\nfunction cloneChatMessagesWithIdMap('), context);
  await vm.runInContext('clearCurrentChat()', context);
  assert.equal(chat.messages, messages);
  assert.equal(chat.messages[0].content, 'Keep me');
  assert.equal(chat.compact.summary, 'keep');
  assert.equal(notifications.some(([message]) => message === 'Чат очищен'), false);
  assert.ok(notifications.some(([message]) => message.includes('Не удалось очистить')));
});

test('clearing chat does not report completion until the committed write', async () => {
  const chat = { id: 'c1', messages: [{ id: 'm1', content: 'Keep me' }], compact: { summary: 'keep' }, updatedAt: 'before' };
  const messages = chat.messages;
  let release;
  const notifications = [];
  const context = vm.createContext({ chatMutationLock:{busy:false},
    state: { storage: { enabled: true } },
    getCurrentChat: () => chat,
    activeRequests: new Map(),
    confirmDialog: async () => true,
    persistChat: (next, options) => new Promise(resolve => { release = () => { options.onCommitted(); resolve(); }; }),
    nowIso: () => 'after',
    markChatSearchDirty: () => {},
    renderAll: () => {},
    toast: (...args) => notifications.push(args),
    console,
  });
  vm.runInContext(extract(stateSource, 'const pendingChatClearIds=new Set();', '\nfunction cloneChatMessagesWithIdMap('), context);
  const pending = vm.runInContext('clearCurrentChat()', context);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(typeof release, 'function', 'storage transaction must start before releasing it');
  assert.equal(chat.messages, messages);
  assert.equal(notifications.length, 0);
  release();
  await pending;
  assert.equal(chat.messages.length, 0);
  assert.equal(chat.compact.summary, '');
  assert.equal(chat.updatedAt, 'after');
  assert.equal(notifications.filter(([message]) => message === 'Чат очищен').length, 1);
});

test('command menu never advertises unimplemented shortcuts', () => {
  const definitions = extract(viewsSource, 'function commandDefinitions(', '\nfunction commandVisual(');
  const advertised = [...definitions.matchAll(/kbd:'([^']+)'/g)].map(match => match[1]);
  assert.deepEqual(advertised, ['Ctrl+K']);
});

test('Escape closes model options without triggering the parent overlay', () => {
  const results = { hidden: false, querySelectorAll: () => [{ classList: { contains: () => true } }] };
  const attrs = new Map([['aria-expanded', 'true'], ['aria-activedescendant', 'option-1']]);
  const input = {
    setAttribute: (name, value) => attrs.set(name, value),
    removeAttribute: name => attrs.delete(name),
  };
  const context = vm.createContext({ chatMutationLock:{busy:false}, dom: { topModelSearchResults: results, topModelSearchInput: input }, console });
  const pickerFns = extract(viewsSource, 'function hideTopModelSearchResults(', '\nfunction selectModelById(');
  vm.runInContext(pickerFns, context);
  let preventDefault = 0;
  let stopPropagation = 0;
  context.event = { key: 'Escape', preventDefault: () => preventDefault++, stopPropagation: () => stopPropagation++ };
  vm.runInContext('handleModelPickerKeydown(event, dom.topModelSearchResults)', context);
  assert.equal(results.hidden, true);
  assert.equal(attrs.get('aria-expanded'), 'false');
  assert.equal(attrs.has('aria-activedescendant'), false);
  assert.equal(preventDefault, 1);
  assert.equal(stopPropagation, 1);
});

test('memory-only chat can be cleared with an explicit non-durable warning', async () => {
  const chat = { id: 'local', messages: [{ id: 'm1' }], compact: { summary: 'old' }, updatedAt: 'before' };
  let saved = false;
  const notifications = [];
  const context = vm.createContext({ chatMutationLock:{busy:false},
    state: { storage: { enabled: false } }, getCurrentChat: () => chat,
    activeRequests: new Map(), confirmDialog: async () => true,
    persistChat: async () => { saved = true; },
    nowIso: () => 'after', markChatSearchDirty: () => {}, renderAll: () => {},
    toast: (...args) => notifications.push(args), console,
  });
  vm.runInContext(extract(stateSource, 'const pendingChatClearIds=new Set();', '\nfunction cloneChatMessagesWithIdMap('), context);
  await vm.runInContext('clearCurrentChat()', context);
  assert.equal(chat.messages.length, 0);
  assert.equal(chat.compact.summary, '');
  assert.equal(saved, false);
  assert.ok(notifications.some(([text, kind]) => kind === 'warn' && /не сохранятся|текущем сеансе/i.test(text)));
  assert.equal(notifications.some(([text]) => text === 'Чат очищен'), false);
});

test('model picker never exposes an empty aria-activedescendant', () => {
  const source=extract(viewsSource,'function updatePickerActiveDescendant(','function setPickerActive(');
  const attrs=new Map();
  const input={
    setAttribute:(key,value)=>attrs.set(key,value),
    removeAttribute:key=>attrs.delete(key),
  };
  let active=null;
  const results={querySelector:()=>active};
  const context=vm.createContext({ chatMutationLock:{busy:false},dom:{topModelSearchResults:results,topModelSearchInput:input}});
  vm.runInContext(source,context);
  context.results=results;
  vm.runInContext('updatePickerActiveDescendant(results)',context);
  assert.equal(attrs.has('aria-activedescendant'),false,'empty lists must clear the invalid ARIA reference');
  active={id:'model-item-2'};
  vm.runInContext('updatePickerActiveDescendant(results)',context);
  assert.equal(attrs.get('aria-activedescendant'),'model-item-2');
  active=null;
  vm.runInContext('updatePickerActiveDescendant(results)',context);
  assert.equal(attrs.has('aria-activedescendant'),false,'list updates must remove a stale ARIA reference');
});
