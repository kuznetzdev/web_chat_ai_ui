import { existsSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import vm from 'node:vm';

const file = process.argv[2] || 'local_chat_ui.html';
const html = readFileSync(file, 'utf8');
const root = dirname(resolve(file));

function fail(message) {
  throw new Error(message);
}

let searchText = html;
function requireText(text, label = text) {
  if (!searchText.includes(text)) fail(`Missing required fragment: ${label}`);
}

const scriptSources = [...html.matchAll(/<script\s+[^>]*src="([^"]+)"[^>]*>\s*<\/script>/g)]
  .map((match) => match[1].split(/[?#]/, 1)[0]);
const expectedScriptSources = [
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
if (JSON.stringify(scriptSources) !== JSON.stringify(expectedScriptSources)) {
  fail(`Unexpected external script order: ${scriptSources.join(', ')}`);
}
if (/<script(?!\s+[^>]*src=)[^>]*>[\s\S]*?<\/script>/i.test(html)) fail('Inline application script found');

const scripts = new Map();
for (const scriptSource of scriptSources) {
  const scriptPath = resolve(root, scriptSource);
  if (!existsSync(scriptPath)) fail(`Missing external script file: ${scriptSource}`);
  const scriptText = readFileSync(scriptPath, 'utf8');
  new vm.Script(scriptText, { filename: scriptSource });
  scripts.set(scriptSource, scriptText);
}
const appScriptSources = scriptSources.filter((scriptSource) => scriptSource === 'src/app.js' || /^src\/app_[^/]+\.js$/.test(scriptSource));
const appScript = appScriptSources.map((scriptSource) => scripts.get(scriptSource) || '').join('\n');
const providerAdapterScript = scripts.get('src/provider_adapter.js') || '';
const retrievalScript = scripts.get('src/retrieval.js') || '';
const stylesheetSources = [...html.matchAll(/<link\s+[^>]*rel="stylesheet"[^>]*href="([^"]+)"[^>]*>/g)].map((match) => match[1]);
const stylesheets = new Map();
for (const stylesheetSource of stylesheetSources) {
  const stylesheetLocalSource = stylesheetSource.split(/[?#]/, 1)[0];
  const stylesheetPath = resolve(root, stylesheetLocalSource);
  if (existsSync(stylesheetPath)) stylesheets.set(stylesheetSource, readFileSync(stylesheetPath, 'utf8'));
}
searchText = [html, ...scripts.values(), ...stylesheets.values()].join('\n');

const ids = [...html.matchAll(/\bid="([^"]+)"/g)].map((match) => match[1]);
const duplicateIds = ids.filter((id, index) => ids.indexOf(id) !== index);
if (duplicateIds.length) fail(`Duplicate DOM ids: ${[...new Set(duplicateIds)].join(', ')}`);

const collectDomMatch = appScript.match(/\[([^\]]+)\]\.forEach\(id=>\{dom\[id\]/);
if (!collectDomMatch) fail('collectDom id registry not found');
const collectDomRefs = [...collectDomMatch[1].matchAll(/'([^']+)'/g)].map((match) => match[1]);
const missingDomRefs = collectDomRefs.filter((id) => !ids.includes(id));
if (missingDomRefs.length) fail(`Missing DOM ids referenced by collectDom: ${missingDomRefs.join(', ')}`);

for (const forbidden of ['localStorage', 'sessionStorage']) {
  if (new RegExp(`\\b${forbidden}\\b`).test(html)) fail(`Forbidden ${forbidden} reference found`);
  for (const [scriptSource, scriptText] of scripts) {
    if (new RegExp(`\\b${forbidden}\\b`).test(scriptText)) fail(`Forbidden ${forbidden} reference found in ${scriptSource}`);
  }
}

const requiredDomIds = [
  'chatList', 'messageList', 'messageInput', 'sendBtn', 'stopBtn', 'abBtn',
  'profileSelect', 'baseUrl', 'apiKey', 'modelSelect', 'modelInput', 'compareToggle',
  'modelSearchInput', 'modelSearchCount', 'modelSearchResults', 'topModelSearchInput', 'topModelSearchResults', 'compareModelSearchInput',
  'filesOnlyToggle', 'citeFilesToggle', 'autoCompactToggle', 'chatUseProjectMemoryToggle', 'systemPromptToggle', 'contextInspectorBtn',
  'fileRegistryBtn', 'fileRegistryBackdrop', 'fileRegistrySearchInput', 'fileRegistryList', 'fileRegistryCount', 'fileRegistryEmpty',
  'payloadIndicator', 'tokenMeterFill', 'settingsPanel', 'overlay',
  'importJsonBtn', 'importJsonInput', 'favoriteFilterBtn', 'favoriteCount',
  'favoriteHelpText',
  'commandMenuBtn', 'commandBackdrop', 'commandSearch', 'commandList',
  'thinkingToggle', 'thinkingBudget', 'agentList', 'newAgentBtn', 'agentBuilderBtn',
  'agentDialogBackdrop', 'agentNameInput', 'agentSystemPrompt', 'agentDialogSave',
  'agentPersonaSelect', 'agentPersonaCreateBtn', 'agentPersonaEditBtn', 'agentPersonaDeleteBtn', 'agentPersonaResetBtn',
  'closePreviewBtn',
  'operationChatRadio', 'operationImageRadio', 'operationEmbeddingsRadio', 'operationModeHelp', 'operationModeHint',
  'modelCapabilityBadge', 'capabilityHelp', 'capabilityGrid',
  'imageSizeSelect', 'imageCountInput', 'embeddingsIncludeFilesToggle', 'unsupportedNotice',
  'semanticEmbeddingModelInput', 'semanticTopKInput', 'semanticMaxIndexBatchInput', 'semanticMaxProjectFilesInput', 'semanticMaxBackgroundProjectFilesInput', 'semanticMaxCacheRecordsInput', 'semanticSearchStatus', 'semanticProjectIndexBtn', 'semanticProjectPauseBtn', 'semanticProjectCancelBtn', 'semanticProjectRetryBtn',
  'builderBackdrop', 'builderMessages', 'builderInput', 'builderSendBtn',
  'builderCloseBtn', 'builderApplyBtn',
  'projectActionBackdrop', 'projectActionList',
  'projectFilesToggleBtn', 'projectFilesToggleCount', 'projectFilesPanel', 'projectFilesStatus', 'projectFilesRefreshRootsBtn', 'projectSelectRootBtn', 'projectPathInput',
  'projectRootOptions', 'projectIndexBtn', 'projectRepoEnabledToggle', 'projectDisconnectBtn', 'projectSearchInput', 'projectSearchBtn', 'projectSourcesList',
];
for (const id of requiredDomIds) {
  if (!ids.includes(id)) fail(`Required DOM id is missing: ${id}`);
}

const requiredFunctions = [
  'readSettingsSnapshot', 'validateForSend', 'buildPayloadMessages', 'buildPayload',
  'buildEndpointUrl',
  'getOperationMode', 'setOperationMode', 'updateCapabilityUi',
  'runImageGenerationRequest', 'runEmbeddingRequest',
  'runStreamRequest', 'runNonStreamRequest', 'setBusy', 'sendMessageFromComposer',
  'handleComposerKeydown', 'insertComposerNewline',
  'startAssistantRequest', 'stopGeneration', 'retryAssistant', 'continueFromAssistant',
  'editUserMessage', 'forkFromMessage', 'duplicateChat', 'generateAB', 'runCompareRequest',
  'parseFile', 'formatAttachmentsForModel', 'collectFileSources', 'showContextInspector',
  'normalizeFileRecord', 'addFilesToRegistry', 'renderFileRegistry', 'searchFileRegistry', 'addRegistryFileToPending', 'deleteRegistryFile', 'migrateLegacyAttachments',
  'exportCurrentChat', 'exportCurrentChatMarkdown', 'importJsonChat', 'normalizeImportedChat',
  'toggleFavoriteMessage', 'commandDefinitions', 'openCommandMenu', 'renderCommandMenu',
  'createChatFromTemplate', 'showChatStatistics', 'openAiBuilder', 'closeAiBuilder',
  'sendAiBuilderMessage', 'retryAiBuilderRequest', 'stopAiBuilderRequest',
  'prefillAgentEditorFromBuilder', 'renderAiBuilderMessages', 'normalizeAgentRecord',
  'saveAgent', 'applySelectedAgent', 'renderAgentOptions',
  'renderAgentPersonaControl', 'applyPersonaToAgentEditor',
  'requestModelAvailability', 'checkModelAvailabilityOnce',
  'renderComparePanel', 'openProjectActionDialog', 'autoTitleFromText',
];
for (const fn of requiredFunctions) requireText(`function ${fn}`, `${fn} function`);

const requiredRetrievalFunctions = [
  'chunkAgentFiles',
  'selectAgentChunks',
  'formatAgentSourcesForModel',
];
for (const fn of requiredRetrievalFunctions) {
  if (!retrievalScript.includes(`function ${fn}`)) fail(`Missing retrieval function: ${fn}`);
}
for (const fn of ['inferModelCapabilities','operationSupport','buildImagePayload','buildEmbeddingPayload','parseImageGenerationResponse','parseEmbeddingResponse','describeCapabilities']) {
  if (!providerAdapterScript.includes(`function ${fn}`)) fail(`Missing provider adapter function: ${fn}`);
}

function requireAnyText(candidates, label) {
  if (!candidates.some((candidate) => searchText.includes(candidate))) {
    fail(`Missing required fragment group: ${label}`);
  }
}

const requiredActionAttributes = [
  'data-chat-switch', 'data-copy-message', 'data-retry-message', 'data-edit-message',
  'data-fork-message', 'data-continue-message', 'data-copy-code',
  'data-favorite-message', 'data-command-id',
];
for (const attr of requiredActionAttributes) requireText(attr, `${attr} action`);
if (searchText.includes('data-project-source-toggle')) {
  fail('Project source manual toggles must not return; code folder sources are selected automatically.');
}
if (!searchText.includes('Кодовая папка')) {
  fail('Code folder UI label is missing.');
}

const chatMenuMarkers = [
  'data-chat-menu',
  'openChatMenu',
  'closeChatMenu',
  'aria-haspopup="menu"',
  'data-chat-menu-action',
  'data-project-id',
];
for (const marker of chatMenuMarkers) requireText(marker, `chat dropdown menu marker ${marker}`);
requireAnyText(['role="menu"', "setAttribute('role','menu')", 'setAttribute("role","menu")'], 'chat menu role marker');
requireAnyText(['role="menuitem"', "setAttribute('role','menuitem')", 'setAttribute("role","menuitem")'], 'chat menuitem role marker');

for (const action of ['pin', 'rename', 'compact', 'move', 'delete']) {
  requireText(`data-chat-menu-action="${action}"`, `chat menu ${action} action`);
}
requireAnyText([
  'data-chat-menu-action="copy"',
  'data-chat-menu-action="clone"',
  'duplicateChat(chatId,item.dataset.projectId)',
], 'chat menu copy/clone action');

const requiredLifecycleFragments = [
  'AbortController', 'controller.abort()', 'getReader()', 'TextDecoder', 'data:', '[DONE]',
  'finally', 'setBusy(false', 'streaming_unsupported', 'fallback', 'response_format',
  'max_tokens',
];
for (const fragment of requiredLifecycleFragments) requireText(fragment, fragment);

const stage11Fragments = [
  "APP_VERSION='0.24.1'",
  'FILE_STORE',
  'DEFAULT_SETTINGS_STAGE11',
  'AGENT_BUILDER_SYSTEM_PROMPT',
  'DEFAULT_AGENT',
  'favoriteOnly',
  'favorite-chat-hint',
  'data-scroll-favorite',
  'streaming mode ON',
  'streaming mode OFF',
  't°',
  '0.20°',
  'Кнопка «Избранное» в боковой панели покажет только чаты со звёздочками',
  'Размер и количество изображения отправляются явно',
  'Текст файлов можно включить прямо здесь',
  'aria-pressed',
  'Ctrl+Shift+K',
  'role="listbox"',
  'accept="application/json,.json"',
  'MAX_FILES',
  'thinkingMode',
  'thinkingBudget',
  'thinkingPayloadPolicy',
  'reasoning_effort',
  'max_tokens',
  'thinking_unsupported',
  '<agent-config>',
  'parseAgentConfigBlock',
  'validateAgentConfig',
  'SUPPORTED_CODE_EXTENSIONS',
  'parseFileToText',
  'trimTextByLimits',
  'htmlToSafeText',
  'buildBackupPayload',
  'normalizeImportPayload',
];
for (const fragment of stage11Fragments) requireText(fragment, fragment);
requireAnyText(['version:APP_VERSION', 'version: appVersion', 'version:appVersion'], 'export version marker');

const uiAlignmentFragments = [
  'data-ui-align="project-context-toolbar"',
  'data-ui-align="operation-mode-switcher"',
  'composer-toolbar',
  'project-context-toggle',
  'composer-mode-switch',
  'operation-choice',
  'closeSidebarBtn',
  'modelSearchResults',
  'model-availability-dot',
  'topModelSearchResults',
  "modelPickerMatches(q,top?'all':modelAvailabilityFilterValue())",
];
for (const fragment of uiAlignmentFragments) requireText(fragment, `UI alignment marker ${fragment}`);

const stage12Fragments = [
  'LocalChatAI?.retrieval',
  'selectAgentRetrievalSources',
  'agentSources',
  'formatAgentSourcesForModel',
  'data-show-compact',
  'compactStatusRail',
];
for (const fragment of stage12Fragments) requireText(fragment, fragment);

const releaseAuditFragments = [
  "autocomplete=\"off\"",
  "id=\"renameTopBtn\" title=\"Переименовать чат\" aria-label=\"Переименовать чат\"",
  "id=\"attachBtn\" type=\"button\" title=\"Добавить файлы\" aria-label=\"Добавить файлы\"",
  "id=\"previewToggleBtn\" type=\"button\" title=\"Предпросмотр\" aria-label=\"Показать предпросмотр Markdown\"",
  "id=\"sendBtn\" type=\"button\" title=\"Отправить\" aria-label=\"Отправить сообщение\"",
  "id=\"closePreviewBtn\" type=\"button\" aria-label=\"Закрыть предпросмотр Markdown\"",
  "id=\"agentDialogCloseBtn\" type=\"button\" aria-label=\"Закрыть диалог агента\"",
  "aria-controls=\"commandList\"",
  "aria-activedescendant",
  "aria-labelledby",
  "setSettingsPanelOpen(false,{keepOverlay:true,returnFocus:false})",
  "dom.settingsPanel.inert=true",
  ".toggle input:focus-visible+span",
  "closeMarkdownPreview",
  "closeAgentDialog",
  "closeFileSearch",
  "closeComparePanel",
  "closeAiBuilder",
];
for (const fragment of releaseAuditFragments) requireText(fragment, `release audit marker ${fragment}`);
requireAnyText(['const compact=draft.compact?', 'compact:draft.compact||null', 'compact:{summary:compactSummary'], 'Context Inspector compact payload marker');
requireText('includedInPayload', 'Context Inspector compact includedInPayload marker');
requireText('buildProjectContext', 'project context builder marker');
requireText('projectContext:', 'Context Inspector project context marker');
requireText('systemPrompt:', 'Context Inspector system prompt marker');
for (const marker of ['/api/project-roots', '/api/project-index', '/api/project-search', 'projectIndex', 'panelOpen', 'selectedProjectSources', 'formatProjectSourcesForModel', '[Repository sources', '[End repository sources]', 'projectSources:projectSources.map', 'projectRepoEnabledToggle', 'projectDisconnectBtn', 'fileResults', 'aria-controls="projectFilesPanel"']) {
  requireText(marker, `project files marker ${marker}`);
}

requireAnyText(['function formatChatListTime', 'formatDateShort(c.updatedAt)', 'formatTime('], 'chat list time marker');
requireAnyText(['function getLastMessageAt', 'updatedAt:ts', 'String(b.updatedAt||\'\').localeCompare'], 'last message timestamp marker');
requireAnyText(['function manualCompactContext', 'function maybeUpdateCompactMemory', 'function buildLocalCompactSummary'], 'manual/auto compact marker');

const mojibakeFragments = [
  String.fromCodePoint(0x0432,0x2013,0x00ae),
  String.fromCodePoint(0x0432,0x2030,0x20ac),
  String.fromCodePoint(0x0420,0x0406,0x0432,0x0402),
  String.fromCodePoint(0x0413,0x2014),
  String.fromCodePoint(0x0432,0x045a,0x2022),
  String.fromCodePoint(0x0432,0x045a,0x201c),
];
const streamCursorRule = [...stylesheets.values()].find((text) => text.includes('.stream-cursor:after')) || '';
if (!streamCursorRule.includes("content:'|'") && !streamCursorRule.includes('content:"|"')) fail('Stream cursor must use a plain vertical bar.');
const payloadGlyphRule = [...stylesheets.values()].find((text) => text.includes('.payload-pill::before')) || '';
if (
  !payloadGlyphRule.includes("content:'≈'") &&
  !payloadGlyphRule.includes('content:"≈"') &&
  !payloadGlyphRule.includes("content:'\\2248'") &&
  !payloadGlyphRule.includes('content:"\\2248"')
) fail('Payload compact glyph must use the clean approximately-equal sign.');
for (const fragment of mojibakeFragments) {
  if (streamCursorRule.includes(fragment)) fail(`Stream cursor CSS contains mojibake fragment: ${fragment}`);
  if (payloadGlyphRule.includes(fragment)) fail(`Payload glyph CSS contains mojibake fragment: ${fragment}`);
}

for (const marker of ['buildCompactSource', 'buildLlmCompactPayload', 'runLlmCompactRequest', 'applyCompactSummary']) {
  requireText(marker, `LLM compact marker ${marker}`);
}
for (const marker of ['compact.metrics', 'beforeTokens', 'afterTokens', 'reductionPercent', 'getCompactState', 'COMPACT_CAN_NEW_TOKENS', 'COMPACT_RECOMMENDED_NEW_TOKENS', 'can-compact', 'recommended', 'setCompactStatus', 'isCompacting']) {
  requireText(marker, `compact metrics/status marker ${marker}`);
}
requireText('id="compactStatusRail" class="compact-status-rail" role="status" aria-live="polite" hidden', 'compact status rail live semantics');
requireText('rail.hidden=!status', 'compact status rail visibility follows current status');
requireText('await persistChat({...chat,compact:candidate,updatedAt},{sourceChat:chat,sourceRevision,onCommitted});if(chat.id===state.currentChatId)updatePayloadIndicator()', 'compact persists guarded candidate before refreshing current-chat payload indicator');
requireText('getChat(chat.id)!==chat||(sourceRevision!==null&&compactSourceRevision(chat)!==sourceRevision)', 'compact commit checks source identity and revision');
for (const marker of ["chat:'/chat/completions'", "images:'/images/generations'", "embeddings:'/embeddings'", 'buildEndpointUrl']) {
  requireText(marker, `endpoint compatibility marker ${marker}`);
}

const payloadFunctionStart = appScript.indexOf('function buildPayload(');
const sendFunctionStart = appScript.indexOf('function sendMessageFromComposer(');
if (payloadFunctionStart === -1 || sendFunctionStart === -1) fail('Payload/send functions are missing');

console.log(JSON.stringify({
  ok: true,
  file,
  htmlBytes: Buffer.byteLength(html),
  externalScripts: scriptSources,
  domIds: new Set(ids).size,
  collectDomRefs: collectDomRefs.length,
  checks: [
    'external JavaScript syntax',
    'duplicate DOM ids',
    'collectDom references',
    'forbidden browser storage',
    'required DOM ids',
    'core functions',
    'message/builder action attributes',
    'chat dropdown menu action markers',
    'request lifecycle fragments',
    'Stage 11 fragments',
    'composer toolbar, model picker, and sidebar close markers',
    'Stage 12 retrieval and compact markers',
    'central payload path markers',
  ],
}, null, 2));
