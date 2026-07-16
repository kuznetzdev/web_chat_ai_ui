import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import vm from 'node:vm';

const root = resolve(import.meta.dirname, '..');

function createBrowserSandbox() {
  const sandbox = { console };
  sandbox.window = sandbox;
  sandbox.globalThis = sandbox;
  return vm.createContext(sandbox);
}

function runBrowserScript(context, relativePath) {
  const code = readFileSync(resolve(root, relativePath), 'utf8');
  vm.runInContext(code, context, { filename: relativePath });
}

const context = createBrowserSandbox();
runBrowserScript(context, 'src/constants.js');
runBrowserScript(context, 'src/core.js');

const { buildContextInspectorHumanSummary } = context.LocalChatAI.core;
assert.equal(typeof buildContextInspectorHumanSummary, 'function');

const empty = buildContextInspectorHumanSummary({});
assert.match(empty, /Нет данных|сводк/i);

const summary = buildContextInspectorHumanSummary({
  estimated: { tokens: 1200, bytes: 4800 },
  payloadBudget: { applied: true, visionPreserved: true, trimmedTokens: 300 },
  compactState: { label: 'можно сжать', status: 'can' },
  mode: { filesOnly: true, citeFiles: true, autoCompact: false },
  systemPrompt: { enabled: true, chars: 80, includedInPayload: true },
  fileSources: [{ includedInPayload: true }, { includedInPayload: false }],
  projectSources: [{ includedInPayload: true }],
  agentSources: [],
  project: 'Inbox',
  webSearch: { enabled: true, resultCount: 5 },
});

assert.match(summary, /≈1[\s\u00a0]?200 ток/i);
assert.match(summary, /vision сохран/i);
assert.match(summary, /можно сжать/i);
assert.match(summary, /только по файлам/i);
assert.match(summary, /Системный промпт: в запросе/i);
assert.match(summary, /файлы 1\/2/);
assert.match(summary, /проект 1\/1/);
assert.match(summary, /агент 0\/0/);
assert.match(summary, /Inbox/);
assert.match(summary, /Интернет: включ/);

const html = readFileSync(resolve(root, 'local_chat_ui.html'), 'utf8');
const views = readFileSync(resolve(root, 'src/app_views.js'), 'utf8');
for (const id of [
  'agentModeStreamToggle',
  'agentModeFilesOnlyToggle',
  'agentModeCiteFilesToggle',
  'agentModeAutoCompactToggle',
]) {
  assert.match(html, new RegExp(`id="${id}"`));
  assert.match(views, new RegExp(`'${id}'|${id}`));
}
assert.match(views, /syncAgentModesToDom|applyAgentModesFromDom|readAgentModesFromDom/);
assert.match(views, /buildContextInspectorHumanSummary/);

console.log(JSON.stringify({
  ok: true,
  checks: [
    'context inspector human summary',
    'agent mode toggle DOM ids',
    'agent mode sync markers',
  ],
}, null, 2));
