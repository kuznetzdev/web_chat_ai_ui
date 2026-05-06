import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import assert from 'node:assert/strict';
import vm from 'node:vm';

const root = resolve(import.meta.dirname, '..');
const html = readFileSync(resolve(root, 'local_chat_ui.html'), 'utf8');

const requiredSnippets = [
  'id="profileSelect"',
  'id="projectSelect"',
  'id="promptTemplateSelect"',
  'id="structuredToggle"',
  'id="jsonSchemaEditor"',
  'id="compareToggle"',
  'id="compareModels"',
  'id="importJsonBtn"',
  'id="importJsonInput"',
  'id="favoriteFilterBtn"',
  'id="favoriteCount"',
  'id="commandMenuBtn"',
  'id="commandBackdrop"',
  'id="commandSearch"',
  'id="contextInspectorBtn"',
  'id="payloadIndicator"',
  'id="continueBtn"',
  'id="abBtn"',
  'id="tokenMeterFill"',
  'function buildPayload(',
  'function buildPayloadMessages(',
  'function readSettingsSnapshot(',
  'function forkFromMessage',
  'function duplicateChat',
  'function continueFromAssistant',
  'function generateAB',
  'function exportCurrentChatMarkdown',
  'function importJsonChat',
  'function normalizeImportedChat',
  'function toggleFavoriteMessage',
  'function commandDefinitions',
  'function openCommandMenu',
  'function createChatFromTemplate',
  'function showChatStatistics',
  'function buildJsonSchemaResponseFormat',
  'function runCompareRequest',
  'function runStreamRequest',
  'function runNonStreamRequest',
  'function parseFile',
  'function showContextInspector',
  'AbortController',
  'getReader()',
  'response_format',
  'Ctrl/Cmd+Shift+K',
  'MAX_FILES=15',
  'Продуктовый аналитик',
  'Новый чат: код-ревью',
];

for (const snippet of requiredSnippets) {
  assert.ok(html.includes(snippet), `Required fragment is missing: ${snippet}`);
}

assert.match(html, /Local Chat AI UI|Local Chat Adapter AI/);
assert.doesNotMatch(html, /\blocalStorage\b/, 'localStorage must not be used');
assert.doesNotMatch(html, /\bsessionStorage\b/, 'sessionStorage must not be used');

const ids = [...html.matchAll(/\bid="([^"]+)"/g)].map((match) => match[1]);
const duplicateIds = ids.filter((id, index) => ids.indexOf(id) !== index);
assert.deepEqual([...new Set(duplicateIds)], [], 'Duplicate DOM ids are not allowed');

const scriptMatch = html.match(/<script>\s*'use strict';([\s\S]*?)<\/script>/);
assert.ok(scriptMatch, 'Main inline application script was not found');
const scriptBody = `'use strict';${scriptMatch[1]}`;
new vm.Script(scriptBody, { filename: 'local_chat_ui.inline.js' });

const collectDomMatch = scriptBody.match(/\[([^\]]+)\]\.forEach\(id=>\{dom\[id\]/);
assert.ok(collectDomMatch, 'collectDom registry was not found');
const collectDomRefs = [...collectDomMatch[1].matchAll(/'([^']+)'/g)].map((match) => match[1]);
const missingDomRefs = collectDomRefs.filter((id) => !ids.includes(id));
assert.deepEqual(missingDomRefs, [], 'Every collectDom reference must exist in HTML');

const centralPayloadOnly = [
  'function buildPayload(chat,settings,useStream)',
  'function buildPayloadMessages(chat,settings)',
];
for (const snippet of centralPayloadOnly) {
  assert.ok(html.includes(snippet), `Central payload path is missing: ${snippet}`);
}

console.log(JSON.stringify({
  ok: true,
  htmlBytes: Buffer.byteLength(html),
  domIds: new Set(ids).size,
  collectDomRefs: collectDomRefs.length,
  checks: [
    'required feature snippets',
    'stage 6 feature snippets',
    'stage 7 feature snippets',
    'no forbidden browser storage',
    'no duplicate DOM ids',
    'inline JavaScript syntax',
    'collectDom references',
    'central payload path'
  ]
}, null, 2));
