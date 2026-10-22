import assert from 'node:assert/strict';
import test from 'node:test';
import vm from 'node:vm';
import { readFile } from 'node:fs/promises';

const settingsSource = await readFile(new URL('../src/app_settings.js', import.meta.url), 'utf8');
const viewsSource = await readFile(new URL('../src/app_views.js', import.meta.url), 'utf8');
const requestsSource = await readFile(new URL('../src/app_requests.js', import.meta.url), 'utf8');
const html = await readFile(new URL('../local_chat_ui.html', import.meta.url), 'utf8');

const input = value => ({ value: String(value), validity: { badInput: false } });
function fixture() {
  const dom = {
    temperature: input('0.2'), maxTokens: input(''), baseUrl: input('https://example.test/v1'),
    apiKey: input(''), modelInput: input('model-id'), systemPrompt: input(''),
    streamToggle: { checked: true }, jsonToggle: { checked: false },
    structuredToggle: { checked: false }, jsonSchemaEditor: input(''),
    compareToggle: { checked: false }, compareModels: input(''),
    filesOnlyToggle: { checked: false }, citeFilesToggle: { checked: true },
    autoCompactToggle: { checked: true }, thinkingToggle: { checked: false },
    thinkingBudget: input('8000'), semanticSearchEnabled: { checked: false },
    semanticTopKInput: input('6'), semanticMaxIndexBatchInput: input('48'),
    semanticMaxProjectFilesInput: input('80'), semanticMaxBackgroundProjectFilesInput: input('400'),
    semanticMaxCacheRecordsInput: input('3000'), webSearchToggle: { checked: false },
    webSearchResultCount: input('5'),
  };
  const state = { mode: 'chat' };
  const context = vm.createContext({
    dom, state, DEFAULT_SETTINGS: { webSearchResultCount: 5, semanticEmbeddingModelId: '' },
    clamp: (value, min, max) => Math.max(min, Math.min(max, value)),
    normalizeBaseUrl: value => value,
    normalizeSourceContextMode: value => value,
    getOperationMode: () => state.mode,
  });
  const start = settingsSource.indexOf('const THINKING_BUDGET_MIN=');
  const end = settingsSource.indexOf('\nfunction readSettingsSnapshot(', start);
  assert.ok(start >= 0 && end > start);
  vm.runInContext(settingsSource.slice(start, end), context);
  return { dom, state, snapshot: () => vm.runInContext('readSettingsFormSnapshot()', context) };
}

test('disabled web search and semantic search do not block an ordinary chat', () => {
  const f = fixture();
  f.dom.webSearchResultCount.value = '999';
  f.dom.semanticTopKInput.value = '999';
  assert.deepEqual(Array.from(f.snapshot().numericErrors), []);
  f.dom.webSearchToggle.checked = true;
  assert.match(f.snapshot().numericErrors.join(' '), /результатов поиска|web/i);
  f.dom.webSearchToggle.checked = false;
  f.dom.semanticSearchEnabled.checked = true;
  assert.match(f.snapshot().numericErrors.join(' '), /фрагментов/i);
});

test('image and embeddings requests ignore invalid chat-only settings', () => {
  const f = fixture();
  f.dom.maxTokens.value = '-4';
  f.dom.thinkingToggle.checked = true;
  f.dom.thinkingBudget.value = '100001';
  f.dom.webSearchToggle.checked = true;
  f.dom.webSearchResultCount.value = '99';
  f.dom.semanticSearchEnabled.checked = true;
  f.dom.semanticTopKInput.value = '999';
  f.state.mode = 'image';
  assert.deepEqual(Array.from(f.snapshot().numericErrors), []);
  f.state.mode = 'embeddings';
  assert.deepEqual(Array.from(f.snapshot().numericErrors), []);
  f.state.mode = 'chat';
  assert.ok(f.snapshot().numericErrors.length >= 4);
});

test('numeric rules match visible HTML maximums and reject malformed inputs', () => {
  const f = fixture();
  f.dom.semanticSearchEnabled.checked = true;
  for (const [id, maximum] of [
    ['semanticTopKInput', 12],
    ['semanticMaxIndexBatchInput', 128],
    ['semanticMaxProjectFilesInput', 400],
    ['semanticMaxBackgroundProjectFilesInput', 5000],
    ['semanticMaxCacheRecordsInput', 50000],
  ]) {
    f.dom[id].value = String(maximum + 1);
    assert.ok(f.snapshot().numericErrors.length, id + ' must respect visible HTML bound');
    f.dom[id].value = String(maximum);
    assert.deepEqual(Array.from(f.snapshot().numericErrors), [], id + ' accepts visible maximum');
  }
  f.dom.webSearchToggle.checked = true;
  f.dom.webSearchResultCount.value = 'not-a-number';
  assert.ok(f.snapshot().numericErrors.length);
});

test('numeric errors have a discoverable field target and are exposed during failed send', () => {
  assert.match(settingsSource, /function renderNumericSettingsErrors\(/);
  assert.match(requestsSource, /renderNumericSettingsErrors\(\{focusFirst:true\}\)/);
  assert.match(viewsSource, /renderNumericSettingsErrors\(\)/);
});

test('number input steps align with integer validation', () => {
  for (const id of ['maxTokens', 'thinkingBudget', 'semanticMaxBackgroundProjectFilesInput', 'semanticMaxCacheRecordsInput']) {
    const match = html.match(new RegExp('<input[^>]*id="' + id + '"[^>]*>'));
    assert.ok(match, id + ' exists');
    assert.match(match[0], /step="1"/, id + ' must accept any valid integer in range');
  }
});

test('inline error exposes reason, opens advanced settings, focuses the field and clears after correction', () => {
  const f = fixture();
  const nodes = new Map();
  let opened = 0, focused = 0, switched = null, scrolled = 0;
  const details = { open: false, parentElement: null };
  const parent = {
    appendChild(node) { nodes.set(node.id, node); node.remove = () => nodes.delete(node.id); },
  };
  const attrs = new Map([['aria-describedby', 'existing-help']]);
  const target = f.dom.maxTokens;
  target.value = '-5';
  target.parentElement = parent;
  target.getAttribute = name => attrs.get(name) || null;
  target.setAttribute = (name, value) => attrs.set(name, value);
  target.removeAttribute = name => attrs.delete(name);
  target.closest = selector => selector === '.field' ? parent : selector === 'details' ? details : null;
  target.focus = () => focused++;
  target.scrollIntoView = () => scrolled++;
  const document = {
    getElementById: id => nodes.get(id) || null,
    createElement: () => ({ setAttribute(name, value) { this[name] = value; } }),
  };
  // All other numeric controls need the same minimal accessibility interface.
  for (const id of ['temperature', 'semanticTopKInput', 'semanticMaxIndexBatchInput', 'semanticMaxProjectFilesInput', 'semanticMaxBackgroundProjectFilesInput', 'semanticMaxCacheRecordsInput', 'webSearchResultCount', 'thinkingBudget']) {
    const control = f.dom[id];
    control.getAttribute = () => null;
    control.removeAttribute = () => {};
    control.setAttribute = () => {};
  }
  f.dom.settingsPanel = { classList: { contains: () => false } };
  f.dom.sendBtn = {};
  const context = vm.createContext({
    dom: f.dom, state: f.state, document, openSettings: () => opened++,
    setSettingsViewMode: mode => { switched = mode; },
    DEFAULT_SETTINGS: { webSearchResultCount: 5, semanticEmbeddingModelId: '' },
    clamp: (v, a, b) => Math.max(a, Math.min(b, v)),
    normalizeBaseUrl: v => v, normalizeSourceContextMode: v => v,
    getOperationMode: () => f.state.mode,
  });
  const start = settingsSource.indexOf('const THINKING_BUDGET_MIN=');
  const end = settingsSource.indexOf('\nfunction readSettingsSnapshot(', start);
  vm.runInContext(settingsSource.slice(start, end), context);
  vm.runInContext('renderNumericSettingsErrors({focusFirst:true})', context);
  assert.equal(opened, 1);
  assert.equal(switched, 'advanced');
  assert.equal(focused, 1);
  assert.equal(scrolled, 1);
  assert.equal(details.open, true);
  assert.equal(attrs.get('aria-invalid'), 'true');
  assert.match(nodes.get('settings-error-maxTokens').textContent, /Max tokens/);
  assert.equal(attrs.get('aria-describedby'), 'existing-help settings-error-maxTokens');
  target.value = '256';
  vm.runInContext('renderNumericSettingsErrors()', context);
  assert.equal(nodes.has('settings-error-maxTokens'), false);
  assert.equal(attrs.has('aria-invalid'), false);
  assert.equal(attrs.get('aria-describedby'), 'existing-help');
});
