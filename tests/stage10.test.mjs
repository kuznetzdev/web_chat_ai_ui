import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const root = resolve(import.meta.dirname, '..');
const html = readFileSync(resolve(root, 'local_chat_ui.html'), 'utf8');
const scriptSources = [...html.matchAll(/<script\s+[^>]*src="([^"]+)"[^>]*>\s*<\/script>/g)].map((match) => match[1]);
const scripts = new Map(scriptSources.map((source) => [source, readFileSync(resolve(root, source), 'utf8')]));
const appScriptSources = scriptSources.filter((source) => source === 'src/app.js' || /^src\/app_[^/]+\.js$/.test(source));
const appJs = appScriptSources.map((source) => scripts.get(source)).join('\n');
const allSource = [html, ...scripts.values()].join('\n');

function requireText(source, text, label = text) {
  assert.ok(source.includes(text), `Missing required fragment: ${label}`);
}

function requireAnyText(source, candidates, label) {
  assert.ok(candidates.some((candidate) => source.includes(candidate)), `Missing required fragment group: ${label}`);
}

const coreScriptOrder = [
  'src/constants.js',
  'src/core.js',
  'src/db.js',
  'src/markdown.js',
  'src/file_parsers.js',
  'src/retrieval.js',
  'src/provider_adapter.js',
];
const appScriptOrder = [
  'src/app_settings.js',
  'src/app_project_sources.js',
  'src/app_state.js',
  'src/app_files.js',
  'src/app_compaction.js',
  'src/app_requests.js',
  'src/app_views.js',
  'src/app.js',
];
assert.deepEqual(scriptSources, [
  ...coreScriptOrder,
  ...appScriptOrder,
], 'HTML must load constants/core/db/markdown/file_parsers/retrieval/app in dependency order');

const thinkingDomIds = [
  'thinkingToggle',
  'thinkingBudget',
];
const aiBuilderDomIds = [
  'agentList',
  'newAgentBtn',
  'agentBuilderBtn',
  'agentDialogBackdrop',
  'agentNameInput',
  'agentSystemPrompt',
  'agentDialogSave',
  'builderBackdrop',
  'builderMessages',
  'builderInput',
  'builderSendBtn',
  'builderCloseBtn',
  'builderApplyBtn',
];
const fileParserDomIds = [
  'fileInput',
  'fileRegistryBtn',
  'fileRegistryBackdrop',
  'fileRegistrySearchInput',
  'fileRegistryList',
  'fileRegistryCount',
  'fileRegistryEmpty',
  'pendingFiles',
  'filesOnlyToggle',
  'citeFilesToggle',
  'autoCompactToggle',
  'chatUseProjectMemoryToggle',
  'systemPromptToggle',
  'contextInspectorBtn',
  'operationChatRadio',
  'operationImageRadio',
  'operationEmbeddingsRadio',
  'operationModeHelp',
  'operationModeHint',
  'favoriteHelpText',
  'favoriteHelpDismissBtn',
  'favoriteHelpPopover',
  'chatTagFilterBar',
  'chatTagEditor',
  'chatTagInput',
  'globalSystemPrompt',
  'saveGlobalSystemPromptBtn',
  'applyGlobalSystemPromptBtn',
  'systemPromptDefaultStatus',
  'personaPanel',
  'personaList',
  'newPersonaBtn',
  'personaDialogBackdrop',
  'personaNameInput',
  'personaMemoryNotes',
  'agentPersonaSelect',
  'agentPersonaCreateBtn',
  'agentPersonaEditBtn',
  'agentPersonaDeleteBtn',
  'agentPersonaResetBtn',
  'operationWebRadio',
  'fileGenerationActions',
  'websitePreviewBackdrop',
  'modelCapabilityBadge',
  'capabilityHelp',
  'capabilityGrid',
  'imageSizeSelect',
  'imageCountInput',
  'embeddingsIncludeFilesToggle',
  'unsupportedNotice',
  'modelSearchInput',
  'modelSearchCount',
  'modelSearchResults',
  'topModelSearchInput',
  'topModelSearchResults',
  'compareModelSearchInput',
  'projectActionBackdrop',
  'projectActionList',
  'projectFilesToggleBtn',
  'projectFilesToggleCount',
  'projectFilesPanel',
  'projectFilesStatus',
  'projectFilesRefreshRootsBtn',
  'projectSelectRootBtn',
  'projectPathInput',
  'projectRootOptions',
  'projectIndexBtn',
  'projectSearchInput',
  'projectSearchBtn',
  'projectSourcesList',
];
const artifactDomIds = [
  'messageList',
  'exportMdBtn',
  'exportJsonBtn',
  'importJsonBtn',
  'importJsonInput',
];

for (const id of [...thinkingDomIds, ...aiBuilderDomIds, ...fileParserDomIds, ...artifactDomIds]) {
  requireText(html, `id="${id}"`, `${id} DOM id`);
}

const appFunctions = [
  'readSettingsSnapshot',
  'validateForSend',
  'buildPayloadMessages',
  'formatGeneratedArtifactsForModel',
  'buildPayload',
  'buildEndpointUrl',
  'getOperationMode',
  'setOperationMode',
  'updateCapabilityUi',
  'runImageGenerationRequest',
  'runEmbeddingRequest',
  'runStreamRequest',
  'runNonStreamRequest',
  'setBusy',
  'sendMessageFromComposer',
  'handleComposerKeydown',
  'insertComposerNewline',
  'startAssistantRequest',
  'stopGeneration',
  'retryAssistant',
  'continueFromAssistant',
  'editUserMessage',
  'forkFromMessage',
  'duplicateChat',
  'generateAB',
  'runCompareRequest',
  'parseFile',
  'normalizeFileRecord',
  'addFilesToRegistry',
  'renderFileRegistry',
  'searchFileRegistry',
  'addRegistryFileToPending',
  'deleteRegistryFile',
  'migrateLegacyAttachments',
  'formatAttachmentsForModel',
  'collectFileSources',
  'showContextInspector',
  'exportCurrentChat',
  'exportCurrentChatMarkdown',
  'importJsonChat',
  'normalizeImportedChat',
  'toggleFavoriteMessage',
  'hideFavoriteHints',
  'setFavoriteHintsHidden',
  'commandDefinitions',
  'openCommandMenu',
  'renderCommandMenu',
  'createChatFromTemplate',
  'showChatStatistics',
  'openAiBuilder',
  'closeAiBuilder',
  'sendAiBuilderMessage',
  'retryAiBuilderRequest',
  'stopAiBuilderRequest',
  'prefillAgentEditorFromBuilder',
  'renderAiBuilderMessages',
  'normalizeAgentRecord',
  'saveAgent',
  'applySelectedAgent',
  'renderAgentOptions',
  'renderComparePanel',
  'openProjectActionDialog',
  'autoTitleFromText',
];
for (const fn of appFunctions) {
  requireAnyText(appJs, [`function ${fn}`, `${fn}=async function`, `${fn}=function`], `${fn} function`);
}

const moduleMarkers = [
  "APP_VERSION='0.15.10'",
  'FILE_STORE',
  'DEFAULT_SETTINGS_STAGE11',
  'AGENT_BUILDER_SYSTEM_PROMPT',
  'DEFAULT_AGENT',
  'parseAgentConfigBlock',
  'validateAgentConfig',
  'buildAgentEditorPrefill',
  'retryPolicy',
  'outputStyle',
  'stripSecretFields',
  'stripThinkTags',
  'parseFileToText',
  'trimTextByLimits',
  'htmlToSafeText',
  'buildBackupPayload',
  'normalizeImportPayload',
];
for (const marker of moduleMarkers) {
  requireText(allSource, marker, marker);
}

const uiAlignmentMarkers = [
  'data-ui-align="project-context-toolbar"',
  'data-ui-align="operation-mode-switcher"',
  'composer-toolbar',
  'project-context-toggle',
  'composer-mode-switch',
  'operation-choice',
  'closeSidebarBtn',
  'modelSearchResults',
  'topModelSearchResults',
];
for (const marker of uiAlignmentMarkers) {
  requireText(allSource, marker, `UI alignment marker ${marker}`);
}

const thinkingMarkers = [
  'thinkingMode',
  'thinkingBudget',
  'thinkingUnsupportedModels',
  'thinkingPayloadPolicy',
  'reasoning_effort',
  'max_tokens',
  'thinking_unsupported',
  'stripThinkTags',
];
for (const marker of thinkingMarkers) {
  requireText(allSource, marker, `Thinking marker ${marker}`);
}

const aiBuilderMarkers = [
  'builderBackdrop',
  'agentBuilderBtn',
  'AI Builder',
  '<agent-config>',
  'AGENT_BUILDER_SYSTEM_PROMPT',
  'parseAgentConfigBlock',
  'validateAgentConfig',
];
for (const marker of aiBuilderMarkers) {
  requireText(allSource, marker, `AI Builder marker ${marker}`);
}

const fileMarkers = [
  'MAX_FILES',
  'MAX_FILE_CHARS',
  'MAX_TOTAL_FILE_CHARS',
  'SUPPORTED_TEXT_EXTENSIONS',
  'SUPPORTED_CODE_EXTENSIONS',
  'SUPPORTED_CODE_FILENAMES',
  'SUPPORTED_OFFICE_EXTENSIONS',
  'SUPPORTED_BINARY_DOC_EXTENSIONS',
  'sourceId',
  'extractor',
  'filesOnly',
  'citeFiles',
  '[F1]',
  '[End file sources]',
];
for (const marker of fileMarkers) {
  requireText(allSource, marker, `file parser marker ${marker}`);
}

const retrievalMarkers = [
  'chunkAgentFiles',
  'selectAgentChunks',
  'formatAgentSourcesForModel',
  'selectAgentRetrievalSources',
  'agentSources',
  '[Agent retrieval sources',
  '[End agent retrieval sources]',
];
for (const marker of retrievalMarkers) {
  requireText(allSource, marker, `retrieval marker ${marker}`);
}

const projectFileMarkers = [
  '/api/project-roots',
  '/api/project-roots/select',
  '/api/project-index',
  '/api/project-search',
  'projectIndex',
  'panelOpen',
  'selectedProjectSources',
  'formatProjectSourcesForModel',
  '[Repository sources',
  '[End repository sources]',
  '[P1]',
  'data-project-files-panel',
  'aria-controls="projectFilesPanel"',
  'projectRepoEnabledToggle',
  'projectDisconnectBtn',
  'fileResults',
];
for (const marker of projectFileMarkers) {
  requireText(allSource, marker, `project files marker ${marker}`);
}

const providerAdapterMarkers = [
  'inferModelCapabilities',
  'operationSupport',
  'buildImagePayload',
  'buildEmbeddingPayload',
  'parseImageGenerationResponse',
  'parseEmbeddingResponse',
  'providerAdapter',
];
for (const marker of providerAdapterMarkers) {
  requireText(allSource, marker, `provider adapter marker ${marker}`);
}

const chatMenuMarkers = [
  'chat-row',
  'chat-main',
  'chat-name',
  'chat-meta',
  'data-chat-switch',
  'data-chat-menu',
  'openChatMenu',
  'positionChatMenu',
  'visualViewport',
  'maxHeight',
  'overflowY',
  'closeChatMenu',
  'aria-haspopup="menu"',
  'data-chat-menu-action',
  'data-project-id',
];
for (const marker of chatMenuMarkers) {
  requireText(appJs, marker, `chat menu marker ${marker}`);
}
requireAnyText(appJs, ['role="menu"', "setAttribute('role','menu')", 'setAttribute("role","menu")'], 'chat menu role marker');
requireAnyText(appJs, ['role="menuitem"', "setAttribute('role','menuitem')", 'setAttribute("role","menuitem")'], 'chat menuitem role marker');

for (const action of ['pin', 'rename', 'compact', 'move', 'delete']) {
  requireText(appJs, `data-chat-menu-action="${action}"`, `chat menu ${action} action`);
}
requireAnyText(appJs, [
  'data-chat-menu-action="copy"',
  'data-chat-menu-action="clone"',
  'duplicateChat(chatId,item.dataset.projectId)',
], 'chat menu copy/clone action');

requireAnyText(appJs, ['function formatChatListTime', 'formatDateShort(c.updatedAt)', 'formatTime('], 'formatChatListTime/current chat time marker');
requireAnyText(appJs, ['function getLastMessageAt', 'updatedAt:ts', 'String(b.updatedAt||\'\').localeCompare'], 'getLastMessageAt/current updatedAt marker');

const compactMarkers = [
  'compact:',
  'buildLocalCompactSummary',
  'maybeUpdateCompactMemory',
  'buildCompactSource',
  'buildLlmCompactPayload',
  'runLlmCompactRequest',
  'applyCompactSummary',
  'llm-compact',
  'MAX_COMPACT_CHARS',
  'compaction-banner',
  'showCompactSummary',
  'beforeTokens',
  'afterTokens',
  'reductionPercent',
  'getCompactState',
  'COMPACT_CAN_NEW_TOKENS',
  'COMPACT_RECOMMENDED_NEW_TOKENS',
  'can-compact',
  'recommended',
  'setCompactStatus',
  'isCompacting',
];
for (const marker of compactMarkers) {
  requireText(allSource, marker, `compact marker ${marker}`);
}
requireAnyText(appJs, ['function manualCompactContext', 'function maybeUpdateCompactMemory'], 'manualCompactContext/current compact action marker');
requireText(appJs, 'updatePayloadIndicator();await persistChat', 'manual compact payload indicator refresh marker');
for (const marker of ["chat:'/chat/completions'", "images:'/images/generations'", "embeddings:'/embeddings'", 'buildEndpointUrl']) {
  requireText(appJs, marker, `endpoint compatibility marker ${marker}`);
}

const contextInspectorCompactMarkers = [
  'systemPrompt:',
  'projectContext:',
  'buildProjectContext',
  'fileSources:sources.map',
  'projectSources:projectSources.map',
  'agentSources:agentSources.map',
  'payload',
];
for (const marker of contextInspectorCompactMarkers) {
  requireText(appJs, marker, `Context Inspector compact marker ${marker}`);
}
requireAnyText(appJs, ['const compact=draft.compact?', 'compact:draft.compact||null', 'compact:{summary:compactSummary'], 'Context Inspector compact payload marker');
requireText(appJs, 'includedInPayload', 'Context Inspector compact includedInPayload marker');

const artifactMarkers = [
  'data-copy-code',
  'data-copy-message',
  'data-retry-message',
  'data-edit-message',
  'data-fork-message',
  'data-continue-message',
  'data-favorite-message',
  'data-scroll-favorite',
  'data-remove-message-file',
  'data-edit-generated-file',
  'exportCurrentChatMarkdown',
  'buildBackupPayload',
  'normalizeImportPayload',
];
for (const marker of artifactMarkers) {
  requireText(allSource, marker, `artifact marker ${marker}`);
}

const requestLifecycleMarkers = [
  'AbortController',
  'controller.abort()',
  'getReader()',
  'TextDecoder',
  'data:',
  '[DONE]',
  'setBusy(false',
  'streaming_unsupported',
  'streaming mode ON',
  'streaming mode OFF',
  't°',
  'favorite-chat-hint',
  'favoriteHintsHidden',
  'data-hide-favorite-hint',
  'chatListExpanded',
  'CHAT_LIST_COLLAPSED_LIMIT',
  'data-chat-list-toggle',
  'Показать больше',
  'Показать меньше',
  'полный JSON XLSX',
  'полный JSON PPTX',
  'полный JSON DOCX',
  'renderStreamingMarkdown',
  '// === ФИЧА 1: ТЕГИ ДЛЯ ЧАТОВ ===',
  '// === ФИЧА 2: ГЛОБАЛЬНЫЙ ДЕФОЛТНЫЙ СИСТЕМНЫЙ ПРОМПТ ===',
  '// === ФИЧА 3: PERSONA ===',
  '// === ФИЧА 4: ГЕНЕРАЦИЯ ФАЙЛОВ ===',
  '// === ФИЧА 5: ВЕБ-СБОРЩИК ===',
  'renderChatTagFilterBar',
  'toggleChatTagEditor',
  'renderPersonaPanel',
  'renderAgentPersonaControl',
  'applyPersonaToAgentEditor',
  'model-availability-dot',
  'requestModelAvailability',
  'checkModelAvailabilityOnce',
  'openPersonaDialog',
  'insertFileGenerationPrompt',
  'handleAssistantGeneratedArtifacts',
  'invalid generated file JSON',
  'renderGeneratedArtifacts',
  'downloadGeneratedFile',
  'downloadWebsiteZip',
  'openWebsitePreview',
  'file-generation-card',
  'status failed',
  'status ready',
  'website-result-card',
  'Кнопка «Избранное» в боковой панели покажет только чаты со звёздочками',
  'Размер и количество изображения отправляются явно',
  'Текст файлов можно включить прямо здесь',
  'fallback',
  'response_format',
  'max_tokens',
];
for (const marker of requestLifecycleMarkers) {
  requireText(appJs, marker, `request lifecycle marker ${marker}`);
}
const uxMarkupMarkers = [
  'favorite-help-popover',
  'file-generation-title',
  'id="fileGenerationHint"',
  'data-file-intent-active',
  'function setFileGenerationIntent',
  'function buildFileIntentSystemInstruction',
  'data-file-kind="xlsx"',
  'data-file-kind="pptx"',
  'data-file-kind="docx"',
];
for (const marker of uxMarkupMarkers) {
  requireText(allSource, marker, `UX markup marker ${marker}`);
}
requireText(allSource, '0.20°', 'temperature value with degree marker');

const actionAttributes = [
  'data-chat-switch',
  'data-chat-menu',
  'data-chat-menu-action',
  'data-command-id',
];
for (const attr of actionAttributes) {
  requireText(appJs, attr, `${attr} action`);
}

assert.doesNotMatch(allSource, /\blocalStorage\b/, 'localStorage must not be used');
assert.doesNotMatch(allSource, /\bsessionStorage\b/, 'sessionStorage must not be used');

console.log(JSON.stringify({
  ok: true,
  checks: [
    'Thinking DOM ids/functions/markers',
    'AI Builder DOM ids/functions/markers',
    'file parser DOM ids/functions/markers',
    'composer toolbar and model picker UI markers',
    'retrieval markers and script order',
    'chat menu, time, compact, and Context Inspector markers',
    'artifact actions and backup markers',
    'request lifecycle markers',
    'no forbidden browser storage',
  ],
}, null, 2));
