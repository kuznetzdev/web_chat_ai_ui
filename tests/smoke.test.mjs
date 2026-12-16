import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import assert from 'node:assert/strict';
import vm from 'node:vm';

const root = resolve(import.meta.dirname, '..');
const html = readFileSync(resolve(root, 'local_chat_ui.html'), 'utf8');
const styles = readFileSync(resolve(root, 'src/styles.css'), 'utf8');

// Load external JS files in dependency order
const jsFiles = [...html.matchAll(/<script\s+[^>]*src="([^"]+)"[^>]*>\s*<\/script>/g)]
  .map((match) => match[1].split(/[?#]/, 1)[0]);
const combinedJs = jsFiles.map(f => readFileSync(resolve(root, f), 'utf8')).join('\n');
const coreScriptOrder = [
  'src/constants.js',
  'src/core.js',
  'src/db.js',
  'src/context_window.js',
  'src/markdown.js',
  'src/file_parsers.js',
  'src/retrieval.js',
  'src/doc_sections.js',
  'src/doc_index.js',
  'src/doc_pdf.js',
  'src/documents.js',
  'src/doc_protocol.js',
  'src/doc_rag.js',
  'src/doc_chat.js',
  'src/semantic_index.js',
  'src/provider_adapter.js',
];
const appScriptOrder = [
  'src/app_connections.js',
  'src/app_settings.js',
    'src/app_project_sources.js',
    'src/app_web_sources.js',
  'src/app_state.js',
  'src/app_files.js',
  'src/app_compaction.js',
  'src/app_semantic_sources.js',
  'src/app_source_manifest.js',
  'src/app_requests.js',
  'src/app_view_markdown_preview.js',
  'src/app_view_dialogs.js',
  'src/app_insights.js',
  'src/app_view_export_import.js',
  'src/app_view_scroll.js',
  'src/app_documents_ui.js',
  'src/app_views.js',
  'assets/vendor/anime.umd.min.js',
  'src/app_motion.js',
  'src/app.js',
];

// Verify external JS files are referenced (not inline)
assert.ok(html.includes('src/constants.js'), 'HTML must load src/constants.js');
assert.ok(html.includes('src/app.js'), 'HTML must load src/app.js');
assert.deepEqual(jsFiles.slice(0, coreScriptOrder.length), coreScriptOrder, 'HTML must load core scripts before app modules');
assert.deepEqual(jsFiles.slice(coreScriptOrder.length), appScriptOrder, 'HTML must load app modules in dependency order and app.js last');
assert.doesNotMatch(html, /<script>\s*'use strict'/, 'No inline application script allowed');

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
  'id="favoriteHelpText"',
  'id="favoriteHelpDismissBtn"',
  'id="favoriteHelpPopover"',
  'id="chatTagFilterBar"',
  'id="chatTagEditor"',
  'id="chatTagInput"',
  'id="globalSystemPrompt"',
  'id="saveGlobalSystemPromptBtn"',
  'id="applyGlobalSystemPromptBtn"',
  'id="systemPromptDefaultStatus"',
  'id="personaPanel"',
  'class="persona-panel hidden"',
  'aria-hidden="true"',
  'id="personaList"',
  'id="newPersonaBtn"',
  'id="personaDialogBackdrop"',
  'id="personaNameInput"',
  'id="personaMemoryNotes"',
  'id="agentPersonaSelect"',
  'id="agentPersonaCreateBtn"',
  'id="agentPersonaEditBtn"',
  'id="agentPersonaDeleteBtn"',
  'id="agentPersonaResetBtn"',
  'id="operationModeHint"',
  'model-availability-dot',
  'id="commandMenuBtn"',
  'id="commandBackdrop"',
  'id="commandSearch"',
  'id="contextInspectorBtn"',
  'id="payloadIndicator"',
  'id="abBtn"',
  'id="tokenMeterFill"',
  'function buildPayload(',
  'function buildPayloadMessages(',
  'function readSettingsSnapshot(',
  'function forkFromMessage',
  'function duplicateChat',
  'function continueFromAssistant',
  'generateAB=async function',
  'function exportCurrentChatMarkdown',
  'function importJsonChat',
  'function normalizeImportedChat',
  'function toggleFavoriteMessage',
  'favorite-chat-hint',
  'favorite-help-popover',
  'favoriteHintsHidden',
  'chatListExpanded',
  'CHAT_LIST_COLLAPSED_LIMIT',
  'data-chat-list-toggle',
  'Показать больше',
  'Показать меньше',
  'visualViewport',
  'positionChatMenu',
  'maxHeight',
  'overflowY',
  'hideFavoriteHints',
  'data-hide-favorite-hint',
  'data-scroll-favorite',
  'renderStreamingMarkdown',
  '// === ФИЧА 1: ТЕГИ ДЛЯ ЧАТОВ ===',
  '// === ФИЧА 2: ГЛОБАЛЬНЫЙ ДЕФОЛТНЫЙ СИСТЕМНЫЙ ПРОМПТ ===',
  '// === ФИЧА 3: PERSONA ===',
  'function renderChatTagFilterBar',
  'function toggleChatTagEditor',
  'function renderPersonaPanel',
  'function renderAgentPersonaControl',
  'function applyPersonaToAgentEditor',
  'function requestModelAvailability',
  'function checkModelAvailabilityOnce',
  'function openPersonaDialog',
  'streaming mode ON',
  'streaming mode OFF',
  't°',
  '0.20°',
  'function commandDefinitions',
  'function openCommandMenu',
  'function createChatFromTemplate',
  'function showChatStatistics',
  'function buildJsonSchemaResponseFormat',
  'runCompareRequest=async function',
  'function runStreamRequest',
  'function runNonStreamRequest',
  'function parseFile',
  'function showContextInspector',
  'AbortController',
  'getReader()',
  'response_format',
  'Ctrl+Shift+K — команды',
  'MAX_FILES=15',
  "APP_VERSION='0.24.1'",
  'Продуктовый аналитик',
  'Новый чат: код-ревью',
  // Stage 10
  'id="thinkingToggle"',
  'id="thinkingBudget"',
  'id="promptProfileSelect"',
  'id="deleteProjectBtn"',
  'function deleteProjectFromPrompt',
  'function saveCurrentPromptProfile',
  'function applyPromptProfile',
  'function deleteCurrentPromptProfile',
  'function renderPromptProfileSelect',
  'function stripThinkTags',
  'thinking_unsupported',
  'thinkingUnsupportedModels',
  'data-download-file',
  'ai-file-card',
  'promptProfiles',
];

for (const snippet of requiredSnippets) {
  assert.ok(html.includes(snippet) || combinedJs.includes(snippet), `Required fragment is missing: ${snippet}`);
}

assert.match(html, /Local Chat AI UI|Local Chat Adapter AI/);
const allSources = html + combinedJs;
assert.doesNotMatch(allSources, /\blocalStorage\b/, 'localStorage must not be used');
assert.doesNotMatch(allSources, /\bsessionStorage\b/, 'sessionStorage must not be used');

assert.ok(combinedJs.includes("['chat','image','embeddings']"), 'UI operation modes must accept chat/image/embeddings');
assert.ok(combinedJs.includes("const OPERATION_LABELS={chat:'\\u0427\\u0430\\u0442',image:'\\u0418\\u0437\\u043e\\u0431\\u0440\\u0430\\u0436\\u0435\\u043d\\u0438\\u0435',embeddings:'\\u0412\\u0435\\u043a\\u0442\\u043e\\u0440\\u044b'}"), 'operation labels must include chat/image/embeddings');
assert.ok(combinedJs.includes("const modes=['chat','image','embeddings']"), 'capability grid must include chat/image/embeddings');
assert.ok(combinedJs.includes('operationMode:[\'chat\',\'image\',\'embeddings\'].includes(raw.operationMode)'), 'chat drafts must preserve supported operation modes');
assert.ok(html.includes('id="semanticEmbeddingModelInput"'), 'settings must expose semantic embedding model input');
assert.ok(html.includes('id="semanticSearchStatus"'), 'settings must expose semantic search status');
assert.ok(html.includes('id="semanticMaxBackgroundProjectFilesInput"'), 'settings must expose semantic background project file cap');
assert.ok(html.includes('id="semanticMaxCacheRecordsInput"'), 'settings must expose semantic cache size cap');
assert.ok(html.includes('id="semanticProjectIndexBtn"'), 'settings must expose manual semantic project indexing');
assert.ok(html.includes('id="semanticProjectPauseBtn"'), 'settings must expose semantic project pause control');
assert.ok(html.includes('id="semanticProjectCancelBtn"'), 'settings must expose semantic project cancel control');
assert.ok(html.includes('id="semanticProjectRetryBtn"'), 'settings must expose semantic project retry control');
assert.ok(combinedJs.includes('semanticSearchStatusSnapshot'), 'app must expose semantic search runtime status to inspector/UI');
assert.ok(combinedJs.includes('startSemanticProjectIndex'), 'app must expose semantic project background indexing runtime');
assert.ok(combinedJs.includes('pauseSemanticProjectIndexing'), 'app must expose semantic project indexing pause runtime');
assert.ok(combinedJs.includes('cancelSemanticProjectIndexing'), 'app must expose semantic project indexing cancel runtime');
assert.ok(combinedJs.includes('retrySemanticProjectIndexing'), 'app must expose semantic project indexing retry runtime');
assert.ok(combinedJs.includes('semanticSearch:semanticSearchStatusSnapshot()'), 'context inspector must expose semantic search source diagnostics');

assert.ok(combinedJs.includes('const indicator=dom.systemPromptDefaultStatus'), 'system prompt indicator must use systemPromptDefaultStatus');
assert.ok(combinedJs.includes("'✓ Глобальный':'• Переопределён'"), 'system prompt indicator must use expected Russian labels');

if (combinedJs.includes('syncStreamingComposerUi(')) {
  assert.match(
    combinedJs,
    /\b(?:function\s+syncStreamingComposerUi|const\s+syncStreamingComposerUi\s*=|let\s+syncStreamingComposerUi\s*=|var\s+syncStreamingComposerUi\s*=)/,
    'syncStreamingComposerUi must be defined when referenced in request/render hot paths'
  );
}

const payloadGlyphRuleMatch = styles.match(/\.payload-pill::before\{([^}]*)\}/);
assert.ok(payloadGlyphRuleMatch, 'payload compact glyph rule must exist');
const payloadGlyphRule = payloadGlyphRuleMatch[1];
assert.ok(
  payloadGlyphRule.includes('content:"\\2248"') ||
    payloadGlyphRule.includes("content:'\\2248'") ||
    payloadGlyphRule.includes('content:"≈"') ||
    payloadGlyphRule.includes("content:'≈'"),
  'payload compact glyph must use the clean approximately-equal sign'
);
assert.ok(!payloadGlyphRule.includes('в‰€'), 'payload compact glyph must not contain mojibake');

const ids = [...html.matchAll(/\bid="([^"]+)"/g)].map((match) => match[1]);
const duplicateIds = ids.filter((id, index) => ids.indexOf(id) !== index);
assert.deepEqual([...new Set(duplicateIds)], [], 'Duplicate DOM ids are not allowed');

// Syntax-check combined external scripts
new vm.Script(combinedJs, { filename: 'local_chat_ui.combined.js' });

const collectDomMatch = combinedJs.match(/\[([^\]]+)\]\.forEach\(id=>\{dom\[id\]/);
assert.ok(collectDomMatch, 'collectDom registry was not found');
const collectDomRefs = [...collectDomMatch[1].matchAll(/'([^']+)'/g)].map((match) => match[1]);
const missingDomRefs = collectDomRefs.filter((id) => !ids.includes(id));
assert.deepEqual(missingDomRefs, [], 'Every collectDom reference must exist in HTML');

const centralPayloadOnly = [
  'function buildPayload(chat,settings,useStream)',
  'function buildPayloadMessages(chat,settings)',
];
for (const snippet of centralPayloadOnly) {
  assert.ok(combinedJs.includes(snippet), `Central payload path is missing: ${snippet}`);
}

const buildPayloadMessagesSource = combinedJs.match(/function buildPayloadMessages\(chat,settings\)\{[\s\S]*?\nfunction buildJsonSchemaResponseFormat/)?.[0] || '';
assert.ok(buildPayloadMessagesSource.includes('formatProjectSourcesForModel'), 'Repository sources must be included in payload messages');
assert.ok(
  buildPayloadMessagesSource.indexOf('Project Memory') < buildPayloadMessagesSource.indexOf('formatProjectSourcesForModel') &&
  buildPayloadMessagesSource.indexOf('formatProjectSourcesForModel') < buildPayloadMessagesSource.indexOf('let history=') &&
  buildPayloadMessagesSource.indexOf('let history=') >= 0,
  'Repository sources must be inserted before chat history'
);

const legacyRequestPaths = [
  'const controller=new AbortController();activeRequests.set(chatId,{controller})',
  'const controller=new AbortController();activeRequests.set(c.id,{controller})',
  'async function runImageGenerationRequest(',
  'async function runEmbeddingRequest(',
  'async function runCompareRequest(',
  'async function generateAB(',
];
for (const snippet of legacyRequestPaths) {
  assert.ok(!combinedJs.includes(snippet), `Legacy request path must be removed: ${snippet}`);
}
for (const snippet of ['beginAssistantRequest', 'isActiveRequest', 'finishAssistantRequest']) {
  assert.ok(combinedJs.includes(snippet), `Request lifecycle helper is missing: ${snippet}`);
}

console.log(JSON.stringify({
  ok: true,
  htmlBytes: Buffer.byteLength(html),
  jsBytes: Buffer.byteLength(combinedJs),
  jsFiles: jsFiles.length,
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
