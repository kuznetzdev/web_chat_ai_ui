import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const file = process.argv[2] || 'local_chat_ui.html';
const html = readFileSync(file, 'utf8');

function fail(message) {
  throw new Error(message);
}

function requireText(text, label = text) {
  if (!html.includes(text)) fail(`Missing required fragment: ${label}`);
}

const scriptMatch = html.match(/<script>\s*'use strict';([\s\S]*?)<\/script>\s*<\/body>/);
if (!scriptMatch) fail('Main inline script not found');
const script = `'use strict';${scriptMatch[1]}`;
new vm.Script(script, { filename: 'local_chat_ui.inline.js' });

const ids = [...html.matchAll(/\bid="([^"]+)"/g)].map((m) => m[1]);
const duplicateIds = ids.filter((id, index) => ids.indexOf(id) !== index);
if (duplicateIds.length) fail(`Duplicate DOM ids: ${[...new Set(duplicateIds)].join(', ')}`);

const collectDomMatch = script.match(/\[([^\]]+)\]\.forEach\(id=>\{dom\[id\]/);
if (!collectDomMatch) fail('collectDom id registry not found');
const collectDomRefs = [...collectDomMatch[1].matchAll(/'([^']+)'/g)].map((m) => m[1]);
const missingDomRefs = collectDomRefs.filter((id) => !ids.includes(id));
if (missingDomRefs.length) fail(`Missing DOM ids referenced by collectDom: ${missingDomRefs.join(', ')}`);

for (const forbidden of ['localStorage', 'sessionStorage']) {
  if (new RegExp(`\\b${forbidden}\\b`).test(html)) fail(`Forbidden ${forbidden} reference found`);
}

const requiredDomIds = [
  'chatList', 'messageList', 'messageInput', 'sendBtn', 'stopBtn', 'continueBtn', 'abBtn',
  'profileSelect', 'baseUrl', 'apiKey', 'modelSelect', 'modelInput', 'compareToggle',
  'filesOnlyToggle', 'citeFilesToggle', 'autoCompactToggle', 'contextInspectorBtn',
  'payloadIndicator', 'tokenMeterFill', 'settingsPanel', 'overlay'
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
  'exportCurrentChat', 'exportCurrentChatMarkdown'
];
for (const fn of requiredFunctions) requireText(`function ${fn}`, `${fn} function`);

const requiredActionAttributes = [
  'data-chat-switch', 'data-chat-duplicate', 'data-chat-pin', 'data-chat-rename',
  'data-chat-delete', 'data-copy-message', 'data-retry-message', 'data-edit-message',
  'data-fork-message', 'data-continue-message', 'data-remove-message-file', 'data-copy-code'
];
for (const attr of requiredActionAttributes) requireText(attr, `${attr} action`);

const requiredLifecycleFragments = [
  'AbortController', 'controller.abort()', 'getReader()', 'TextDecoder', 'data:', '[DONE]',
  'finally', 'setBusy(false', 'streaming_unsupported', 'fallback', 'response_format',
  'max_tokens', 'apiKey:{exported:false', 'tokens ≈ chars / 4'
];
for (const fragment of requiredLifecycleFragments) requireText(fragment, fragment);

const payloadFunctionStart = html.indexOf('function buildPayload(');
const sendFunctionStart = html.indexOf('function sendMessageFromComposer(');
if (payloadFunctionStart === -1 || sendFunctionStart === -1) fail('Payload/send functions are missing');

console.log(JSON.stringify({
  ok: true,
  file,
  htmlBytes: Buffer.byteLength(html),
  domIds: new Set(ids).size,
  collectDomRefs: collectDomRefs.length,
  checks: [
    'inline JavaScript syntax',
    'duplicate DOM ids',
    'collectDom references',
    'forbidden browser storage',
    'required DOM ids',
    'core functions',
    'message/chat action attributes',
    'request lifecycle fragments',
    'central payload path markers'
  ]
}, null, 2));
