import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import vm from 'node:vm';

const root = resolve(import.meta.dirname, '..');

function loadSettings() {
  const window = { LocalChatAI: {} };
  const context = vm.createContext({ window });
  new vm.Script(readFileSync(resolve(root, 'src/app_settings.js'), 'utf8'), {
    filename: 'src/app_settings.js',
  }).runInContext(context);
  return context;
}

const settings = loadSettings();
const thinkingUiState = settings.thinkingUiState;

assert.equal(typeof thinkingUiState, 'function',
  'thinkingUiState helper must be declared in app_settings.js');

// Marked unsupported: the model already proved (HTTP 400) that it cannot reason.
{
  const result = thinkingUiState('model_marked_unsupported', true);
  assert.equal(result.state, 'unavailable');
  assert.equal(result.label, 'недоступны');
  assert.match(result.title, /не поддерживаются/,
    'unavailable title must state the model does not support reasoning');
}

// Unknown provider: we do not KNOW how to send reasoning — "не определено", not "недоступны".
for (const checked of [true, false]) {
  const result = thinkingUiState('unsafe_or_unknown_provider', checked);
  assert.equal(result.state, 'unknown');
  assert.equal(result.label, 'не определено');
  assert.match(result.title, new RegExp(`Предпочтение ${checked ? 'включено' : 'выключено'}`),
    'unknown title must reflect the saved preference');
  assert.match(result.title, /не определён|не определено/,
    'unknown title must honestly explain the send path is undetermined');
  assert.match(result.title, /не попадёт/,
    'unknown title must state the field is omitted from requests');
}

// Known provider with reasoning support: plain on/off states.
{
  const on = thinkingUiState(null, true);
  assert.equal(on.state, 'on');
  assert.equal(on.label, 'включены');
  assert.match(on.title, /Предпочтение размышлений/);
  const off = thinkingUiState(null, false);
  assert.equal(off.state, 'off');
  assert.equal(off.label, 'выключены');
  assert.match(off.title, /Предпочтение размышлений/);
}

const settingsSource = readFileSync(resolve(root, 'src/app_settings.js'), 'utf8');

// The helper must drive status text, state and titles; effective semantics unchanged.
assert.match(settingsSource, /const thinking=thinkingUiState\(policy\?\.reason,effective\)/,
  'updateThinkingUi must consume the shared helper');
assert.match(settingsSource, /status\.textContent=thinking\.label/, 'status text must come from the helper');
assert.match(settingsSource, /status\.dataset\.state=thinking\.state/, 'status must expose data-state');
assert.match(settingsSource, /status\.dataset\.effective=String\(effective\)/,
  'effective semantics must stay Boolean(policy?.enabled)&&toggle.checked');
assert.match(settingsSource, /Boolean\(policy\?\.enabled\)&&toggle\.checked/,
  'effective must remain the requested preference AND provider support');
assert.match(settingsSource, /toggle\.title=thinking\.title/, 'toggle title must come from the helper');
assert.match(settingsSource, /status\.title=toggle\.title/, 'status title must stay in sync with toggle title');

const styles = readFileSync(resolve(root, 'src/styles.css'), 'utf8');
assert.match(styles, /\.composer-thinking small\[data-state="unavailable"\]\{color:var\(--warning\)\}/,
  'unavailable status must render with the warning color');
assert.match(styles, /\.composer-thinking small\[data-state="unknown"\]\{color:var\(--muted\)\}/,
  'undetermined status must render with the muted color');

console.log('thinking_status_contract: PASS');
