import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import assert from 'node:assert/strict';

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
  'id="contextInspectorBtn"',
  'id="payloadIndicator"',
  'function forkFromMessage',
  'function exportCurrentChatMarkdown',
  'function buildJsonSchemaResponseFormat',
  'function runCompareRequest',
];

for (const snippet of requiredSnippets) {
  assert.ok(html.includes(snippet), `Не найден обязательный фрагмент: ${snippet}`);
}

assert.match(html, /Local Chat Adapter AI/);
assert.match(html, /response_format/);
