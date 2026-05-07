import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';

const file = process.argv[2] || 'local_chat_ui.html';
const html = readFileSync(file, 'utf8');

// Load external JS files referenced by the HTML shell
const root = dirname(fileURLToPath(import.meta.url)).replace(/[/\\]tools$/, '');
const jsSources = ['src/constants.js', 'src/core.js', 'src/db.js', 'src/markdown.js', 'src/app.js'];
const combinedJs = jsSources.map((p) => readFileSync(join(root, p), 'utf8')).join('\n');

function fail(message) {
  throw new Error(message);
}

function requireText(text, label = text) {
  if (!html.includes(text) && !combinedJs.includes(text))
    fail(`Missing required fragment: ${label}`);
}

// Syntax check combined JS
new vm.Script(`'use strict';\n${combinedJs}`, { filename: 'combined.js' });

const ids = [...html.matchAll(/\bid="([^"]+)"/g)].map((m) => m[1]);
const duplicateIds = ids.filter((id, index) => ids.indexOf(id) !== index);
if (duplicateIds.length) fail(`Duplicate DOM ids: ${[...new Set(duplicateIds)].join(', ')}`);

const collectDomMatch = combinedJs.match(/\[([^\]]+)\]\.forEach\(id=>\{dom\[id\]/);
if (!collectDomMatch) fail('collectDom id registry not found');
const collectDomRefs = [...collectDomMatch[1].matchAll(/'([^']+)'/g)].map((m) => m[1]);
const missingDomRefs = collectDomRefs.filter((id) => !ids.includes(id));
if (missingDomRefs.length) fail(`Missing DOM ids referenced by collectDom: ${missingDomRefs.join(', ')}`);

for (const forbidden of ['localStorage', 'sessionStorage']) {
  if (new RegExp(`\\b${forbidden}\\b`).test(html + combinedJs)) fail(`Forbidden ${forbidden} reference found`);
}

const requiredDomIds = [
  'chatList', 'messageList', 'messageInput', 'sendBtn', 'stopBtn', 'abBtn',
  'profileSelect', 'baseUrl', 'apiKey', 'modelSelect', 'modelInput', 'compareToggle',
  'filesOnlyToggle', 'citeFilesToggle', 'autoCompactToggle', 'contextInspectorBtn',
  'payloadIndicator', 'tokenMeterFill', 'settingsPanel', 'overlay',
  'importJsonBtn', 'importJsonInput', 'favoriteFilterBtn', 'favoriteCount',
  'commandMenuBtn', 'commandBackdrop', 'commandSearch', 'commandList',
  // Stage 10
  'thinkingToggle', 'thinkingBudget', 'promptProfileSelect',
  'deleteProjectBtn', 'savePromptProfileBtn', 'deletePromptProfileBtn',
];
for (const id of requiredDomIds) {
  if (!ids.includes(id)) fail(`Required DOM id is missing: ${id}`);
}

const requiredFunctions = [
  'readSettingsSnapshot', 'validateForSend', 'buildPayloadMessages', 'buildPayload',
  'runStreamRequest', 'runNonStreamRequest', 'setBusy', 'sendMessageFromComposer',
  'startAssistantRequest', 'stopGeneration', 'retryAssistant', 'continueFromAssistant',
  'editUserMessage', 'forkFromMessage', 'duplicateChat', 'generateAB', 'runCompareRequest',
  'parseFile', 'formatAttachmentsForModel', 'collectFileSources', 'showContextInspector',
  'exportCurrentChat', 'exportCurrentChatMarkdown', 'importJsonChat', 'normalizeImportedChat',
  'toggleFavoriteMessage', 'commandDefinitions', 'openCommandMenu', 'renderCommandMenu',
  'createChatFromTemplate', 'showChatStatistics',
  // Stage 10
  'deleteProjectFromPrompt', 'saveCurrentPromptProfile', 'applyPromptProfile',
  'deleteCurrentPromptProfile', 'renderPromptProfileSelect', 'stripThinkTags',
];
for (const fn of requiredFunctions) requireText(`function ${fn}`, `${fn} function`);

const requiredActionAttributes = [
  'data-chat-switch', 'data-copy-message', 'data-retry-message', 'data-edit-message',
  'data-fork-message', 'data-continue-message', 'data-remove-message-file', 'data-copy-code',
  'data-favorite-message', 'data-command-id',
  // Stage 10
  'data-download-file',
];
for (const attr of requiredActionAttributes) requireText(attr, `${attr} action`);

// Chat actions are now available via single kebab menu (data-chat-menu + data-action)
// but we keep backward-compatible verification for legacy inline action buttons.
const hasLegacyChatActions = ['data-chat-duplicate', 'data-chat-pin', 'data-chat-rename', 'data-chat-delete']
  .every((attr) => html.includes(attr) || combinedJs.includes(attr));
const hasMenuChatActions = (html.includes('data-chat-menu') || combinedJs.includes('data-chat-menu'))
  && (html.includes('data-action') || combinedJs.includes('data-action'));
if (!hasLegacyChatActions && !hasMenuChatActions) {
  fail('Missing chat action controls: expected legacy inline buttons or kebab menu actions');
}

const requiredLifecycleFragments = [
  'AbortController', 'controller.abort()', 'getReader()', 'TextDecoder', 'data:', '[DONE]',
  'finally', 'setBusy(false', 'streaming_unsupported', 'fallback', 'response_format',
  'max_tokens', 'apiKey:{exported:false', 'tokens ≈ chars / 4',
  // Stage 10
  'thinking_unsupported', 'thinkingUnsupportedModels', 'promptProfiles', 'ai-file-card',
];
for (const fragment of requiredLifecycleFragments) requireText(fragment, fragment);

const stage6Fragments = [
  'version:\'0.7.0\'',
  'favoriteOnly',
  'aria-pressed',
  'Ctrl+Shift+K — команды',
  'role="listbox"',
  'accept="application/json,.json"',
  'MAX_FILES=15',
  'Новый чат: код-ревью',
  'Статистика текущего чата',
  'Продуктовый аналитик',
];
for (const fragment of stage6Fragments) requireText(fragment, fragment);

const payloadFunctionStart = combinedJs.indexOf('function buildPayload(');
const sendFunctionStart = combinedJs.indexOf('function sendMessageFromComposer(');
if (payloadFunctionStart === -1 || sendFunctionStart === -1) fail('Payload/send functions are missing');

console.log(JSON.stringify({
  ok: true,
  file,
  htmlBytes: Buffer.byteLength(html),
  domIds: new Set(ids).size,
  collectDomRefs: collectDomRefs.length,
  checks: [
    'external JavaScript syntax (combined)',
    'duplicate DOM ids',
    'collectDom references',
    'forbidden browser storage',
    'required DOM ids',
    'core functions',
    'message/chat action attributes',
    'request lifecycle fragments',
    'stage 6/7 fragments',
    'central payload path markers'
  ]
}, null, 2));
