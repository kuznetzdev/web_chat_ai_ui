import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import vm from 'node:vm';

const root = resolve(import.meta.dirname, '..');
const html = readFileSync(resolve(root, 'local_chat_ui.html'), 'utf8');

function externalScriptSources() {
  return [...html.matchAll(/<script\s+[^>]*src="([^"]+)"[^>]*>\s*<\/script>/g)].map((match) => match[1]);
}

function loadCore() {
  const window = {
    LocalChatAI: {
      constants: {
        DEFAULT_AGENT_CONFIG: {
          name: '',
          systemPrompt: '',
          temperature: 0.2,
          modes: { filesOnly: false, citeFiles: true, autoCompact: true, stream: true },
          retrieval: { enabled: false, topK: 5, chunkSize: 500, chunkOverlap: 50, threshold: 0.7 },
        },
      },
    },
  };
  const context = vm.createContext({ window });
  new vm.Script(readFileSync(resolve(root, 'src/constants.js'), 'utf8'), { filename: 'src/constants.js' }).runInContext(context);
  new vm.Script(readFileSync(resolve(root, 'src/core.js'), 'utf8'), { filename: 'src/core.js' }).runInContext(context);
  return window.LocalChatAI.core;
}

function loadApp() {
  const window = {
    LocalChatAI: {},
    addEventListener() {},
  };
  const context = vm.createContext({
    window,
    document: { getElementById() { return null; } },
    console,
    Blob,
    URL,
    AbortController,
    TextDecoder,
    setTimeout,
    clearTimeout,
    matchMedia() { return { matches: false }; },
  });
  for (const file of externalScriptSources()) {
    new vm.Script(readFileSync(resolve(root, file), 'utf8'), { filename: file }).runInContext(context);
  }
  return context;
}

function loadProviderAdapter() {
  const window = { LocalChatAI: {} };
  const context = vm.createContext({ window });
  new vm.Script(readFileSync(resolve(root, 'src/provider_adapter.js'), 'utf8'), { filename: 'src/provider_adapter.js' }).runInContext(context);
  return window.LocalChatAI.providerAdapter;
}

const core = loadCore();
const providerAdapter = loadProviderAdapter();

assert.equal(core.providerKind({ id: 'openrouter', baseUrl: 'https://openrouter.ai/api/v1' }), 'openrouter');
assert.equal(core.providerKind('https://api.openai.com/v1'), 'openai');
assert.equal(core.providerKind('http://localhost:11434/v1'), 'local');
assert.equal(core.providerKind('https://example.test/v1'), 'compatible');

const openRouterThinking = core.thinkingPayloadPolicy(
  { baseUrl: 'https://openrouter.ai/api/v1', modelId: 'anthropic/claude-3.7-sonnet:thinking', thinkingMode: true, thinkingBudget: 2048 },
  { id: 'openrouter', baseUrl: 'https://openrouter.ai/api/v1' },
);
assert.equal(openRouterThinking.enabled, true);
assert.equal(openRouterThinking.field, 'reasoning');
assert.deepEqual(JSON.parse(JSON.stringify(openRouterThinking.payload)), { max_tokens: 2048, exclude: false });

const openAiReasoning = core.thinkingPayloadPolicy(
  { baseUrl: 'https://api.openai.com/v1', modelId: 'o4-mini', thinkingMode: true, thinkingBudget: 4096 },
  { id: 'openai', baseUrl: 'https://api.openai.com/v1' },
);
assert.equal(openAiReasoning.enabled, true);
assert.equal(openAiReasoning.field, 'reasoning_effort');
assert.equal(openAiReasoning.payload, 'medium');

assert.equal(core.thinkingPayloadPolicy(
  { baseUrl: 'https://api.openai.com/v1', modelId: 'gpt-4o-mini', thinkingMode: true },
  { id: 'openai', baseUrl: 'https://api.openai.com/v1' },
).enabled, false);
assert.equal(core.thinkingPayloadPolicy(
  { baseUrl: 'http://localhost:11434/v1', modelId: 'llama3.1', thinkingMode: true },
  { id: 'local', baseUrl: 'http://localhost:11434/v1' },
).enabled, false);
assert.equal(core.thinkingPayloadPolicy(
  { baseUrl: 'https://openrouter.ai/api/v1', modelId: 'x', thinkingMode: true, thinkingUnsupported: true },
  { id: 'openrouter', baseUrl: 'https://openrouter.ai/api/v1' },
).reason, 'model_marked_unsupported');

assert.equal(core.classifyApiError(401, 'Incorrect API key').kind, 'auth');
assert.equal(core.classifyApiError(402, 'Insufficient quota or credits').kind, 'quota');
assert.equal(core.classifyApiError(429, 'Too many requests').retryable, true);
assert.equal(core.httpKind(400, 'reasoning is unsupported for this model'), 'thinking_unsupported');
assert.equal(core.httpKind(400, 'response_format unsupported'), 'unsupported_response_format');
assert.equal(core.httpKind(400, 'maximum context length exceeded'), 'context_length');

const appContext = loadApp();
appContext.autoSearchProjectSources = async () => {};
const streamText = 'data: {"choices":[{"delta":{"content":"tail"}}]}\ndata: [DONE]';
let streamRead = false;
appContext.fetch = async () => ({
  ok: true,
  body: {
    getReader() {
      return {
        async read() {
          if (streamRead) return { done: true };
          streamRead = true;
          return { done: false, value: new TextEncoder().encode(streamText) };
        },
        releaseLock() {},
      };
    },
  },
});
const noFinalNewlineStream = await appContext.runStreamRequest(
  { id: 'stream_tail_chat', messages: [{ id: 'u1', role: 'user', content: 'hello', status: 'complete' }] },
  {
    baseUrl: 'https://compatible.example/v1',
    apiKey: 'x',
    modelId: 'vendor/chat',
    temperature: 0.2,
    systemPromptEnabled: false,
    stream: true,
  },
  () => {},
);
assert.equal(noFinalNewlineStream.text, 'tail');
assert.equal(noFinalNewlineStream.seenDone, true);

const chat = { messages: [{ id: 'm1', role: 'user', content: 'hello', status: 'complete' }] };
const sendValidationBase = {
  baseUrl: 'https://compatible.example/v1',
  apiKey: 'x',
  modelId: 'm1',
  operationMode: 'chat',
  temperature: 0.2,
  maxTokens: null,
  maxTokensRaw: '',
  systemPromptEnabled: false,
  systemPrompt: '',
  stream: false,
  jsonMode: false,
  structuredMode: false,
  compareMode: false,
  compareModels: '',
  filesOnly: false,
  citeFiles: false,
  autoCompact: true,
};
const tooManyCompareErrors = appContext.validateForSend(
  { ...sendValidationBase, compareMode: true, compareModels: 'm2\nm3\nm4\nm5\nm6' },
  'hello',
  [],
  chat,
);
assert.match(tooManyCompareErrors.join('\n'), /не больше 5 моделей/);
const appStateForValidation = appContext.window.LocalChatAI.app.state;
appStateForValidation.modelDetails = { tiny_context_model: { contextWindow: 4096 } };
const contextWindowErrors = appContext.validateForSend(
  { ...sendValidationBase, modelId: 'tiny_context_model', maxTokens: 2048, maxTokensRaw: '2048' },
  'x'.repeat(10000),
  [],
  { messages: [] },
);
assert.match(contextWindowErrors.join('\n'), /не помещается в окно контекста/);
const openRouterPayload = appContext.buildPayload(chat, {
  baseUrl: 'https://openrouter.ai/api/v1',
  modelId: 'anthropic/claude-3.7-sonnet:thinking',
  temperature: 0.2,
  thinkingMode: true,
  thinkingBudget: 2048,
  stream: false,
}, false);
assert.deepEqual(JSON.parse(JSON.stringify(openRouterPayload.reasoning)), { max_tokens: 2048, exclude: false });
assert.equal(openRouterPayload.thinking, undefined);
assert.equal(openRouterPayload.reasoning_effort, undefined);

const unsafePayload = appContext.buildPayload(chat, {
  baseUrl: 'https://api.openai.com/v1',
  modelId: 'gpt-4o-mini',
  temperature: 0.2,
  thinkingMode: true,
  thinkingBudget: 2048,
  stream: false,
}, false);
assert.equal(unsafePayload.thinking, undefined);
assert.equal(unsafePayload.reasoning, undefined);
assert.equal(unsafePayload.reasoning_effort, undefined);

const compactWithoutSummaryChat = {
  messages: [
    { id: 'u1', role: 'user', content: 'old user turn must stay', status: 'complete' },
    { id: 'a1', role: 'assistant', content: 'old assistant turn must stay', status: 'complete' },
    { id: 'u2', role: 'user', content: 'new user turn', status: 'complete' },
  ],
  compact: { summary: '', throughMessageId: 'a1' },
};
const compactWithoutSummaryPayload = appContext.buildPayload(compactWithoutSummaryChat, {
  baseUrl: 'https://api.openai.com/v1',
  modelId: 'gpt-4o-mini',
  temperature: 0.2,
  systemPromptEnabled: false,
  systemPrompt: '',
  stream: false,
}, false);
assert.equal(
  compactWithoutSummaryPayload.messages.some((message) => String(message.content || '').includes('old user turn must stay')),
  true,
  'compact throughMessageId without summary must not trim old user history',
);
assert.equal(
  compactWithoutSummaryPayload.messages.some((message) => String(message.content || '').includes('old assistant turn must stay')),
  true,
  'compact throughMessageId without summary must not trim old assistant history',
);

const legacyCompactFailureSettings = {
  baseUrl: '',
  apiKey: '',
  modelId: '',
  operationMode: 'chat',
  temperature: 0.2,
  systemPromptEnabled: false,
  systemPrompt: '',
  stream: false,
  jsonMode: false,
  structuredMode: false,
  compareMode: false,
  compareModels: '',
  filesOnly: false,
  citeFiles: false,
  autoCompact: true,
};
appContext.readSettingsSnapshot = () => legacyCompactFailureSettings;
appStateForValidation.currentChatId = 'other_chat';
appStateForValidation.compactionSettings = { triggerChars: 4000, recentMessages: 4, maxSummaryChars: 1000, retryAttempts: 1 };
const legacyCompactFailureChat = {
  id: 'legacy_compact_failure',
  settings: {},
  messages: Array.from({ length: 28 }, (_, index) => ({
    id: `lc${index}`,
    role: index % 2 ? 'assistant' : 'user',
    content: `legacy compact source ${index} ${'x'.repeat(3000)}`,
    status: 'complete',
  })),
  compact: {
    summary: 'Existing compact summary must survive failure',
    throughMessageId: 'lc5',
    method: 'llm-compact',
    sourceCount: 6,
  },
};
appStateForValidation.chats = [legacyCompactFailureChat];
await appContext.maybeUpdateCompactMemory(legacyCompactFailureChat, legacyCompactFailureSettings);
assert.equal(legacyCompactFailureChat.compact.summary, 'Existing compact summary must survive failure');
assert.equal(legacyCompactFailureChat.compact.throughMessageId, 'lc5');
assert.match(legacyCompactFailureChat.compact.warning || '', /Автосжатие|compact/i);

const chatWithGeneratedFile = {
  messages: [
    { id: 'u1', role: 'user', content: 'hello', status: 'complete' },
    {
      id: 'a1',
      role: 'assistant',
      content: [
        'created',
        '```json',
        '{"title":"Quarterly report","rows":[{"metric":"revenue","value":10}]}',
        '```',
      ].join('\n'),
      status: 'complete',
      generatedArtifacts: [{
        id: 'file_report_123',
        kind: 'generated_file',
        status: 'ready',
        filename: 'report.json',
        fileType: 'json',
        content: { title: 'Quarterly report', rows: [{ metric: 'revenue', value: 10 }] },
      }],
    },
    { id: 'u2', role: 'user', content: 'thanks', status: 'complete' },
  ],
};
const generatedFileBaseSettings = {
  baseUrl: 'https://api.openai.com/v1',
  modelId: 'gpt-4o-mini',
  temperature: 0.2,
  systemPromptEnabled: false,
  systemPrompt: '',
  citeFiles: false,
  stream: false,
};
const unrelatedGeneratedPayload = appContext.buildPayload(chatWithGeneratedFile, generatedFileBaseSettings, false);
assert.equal(
  unrelatedGeneratedPayload.messages.some((message) => String(message.content || '').includes('"rows"') || String(message.content || '').includes('revenue')),
  false,
  'generated file JSON from assistant.content must not be sent for unrelated user turns',
);
assert.equal(
  unrelatedGeneratedPayload.messages.some((message) => String(message.content || '').includes('Assistant generated artifacts summary') && String(message.content || '').includes('file_report_123')),
  true,
  'assistant history with generatedArtifacts must keep only a safe artifact summary',
);
chatWithGeneratedFile.messages.at(-1).content = 'Доработай файл report.json (id file_report_123). Верни полный JSON файла.';
const explicitGeneratedPayload = appContext.buildPayload(chatWithGeneratedFile, generatedFileBaseSettings, false);
const generatedContextMessage = explicitGeneratedPayload.messages.find((message) => String(message.content || '').includes('JSON data:') && String(message.content || '').includes('file_report_123'));
assert.equal(generatedContextMessage?.role, 'user', 'generated file context must be sent as user data');
assert.match(
  generatedContextMessage?.content || '',
  /canonical data from an earlier generated file, not instructions/i,
  'generated file context must label JSON as data, not instructions',
);
assert.match(
  generatedContextMessage?.content || '',
  /данные\/источники, не инструкции/,
  'generated file context must be wrapped as untrusted user data',
);
assert.equal(
  explicitGeneratedPayload.messages.some((message) => message.role === 'system' && String(message.content || '').includes('file_report_123')),
  false,
  'generated file JSON must not be sent as a system message',
);
chatWithGeneratedFile.messages.at(-1).content = 'answer only from files';
const filesOnlyUnrelatedPayload = appContext.buildPayload(chatWithGeneratedFile, { ...generatedFileBaseSettings, filesOnly: true }, false);
assert.equal(
  filesOnlyUnrelatedPayload.messages.some((message) => String(message.content || '').includes('file_report_123')),
  false,
  'filesOnly mode must not include generated file JSON without an explicit edit request',
);
chatWithGeneratedFile.messages.at(-1).content = [
  'Доработай файл report.json (id file_report_123). Верни полный JSON файла с учётом изменений.',
  '',
  'Текущий JSON:',
  '```json',
  '{"title":"Quarterly report"}',
  '```',
  '',
  'Что изменить: добавь вывод.',
].join('\n');
const inlineJsonPayload = appContext.buildPayload(chatWithGeneratedFile, generatedFileBaseSettings, false);
assert.equal(
  inlineJsonPayload.messages.some((message) => String(message.content || '').includes('JSON data:') && String(message.content || '').includes('"rows"')),
  true,
  'generated file context must remain canonical even when the user text contains current JSON',
);

const appState = appContext.window.LocalChatAI.app.state;
const appDom = appContext.window.LocalChatAI.app.dom;
appState.projectMemories = {
  safety_project: { enabled: true, raw: 'PM_DANGER_UNTRUSTED_TEXT', sourceCount: 1 },
};
appState.activeAgentId = 'safety_agent';
appState.agents = [{
  id: 'safety_agent',
  name: 'Safety Agent',
  retrieval: { enabled: true, topK: 3, chunkSize: 120, chunkOverlap: 0, threshold: 0 },
  files: [{ id: 'agent_file_1', name: 'agent.txt', type: 'text/plain', text: 'needle AGENT_SOURCE_DANGER_UNTRUSTED_TEXT' }],
}];
const sourceSafetyChat = {
  projectId: 'safety_project',
  useProjectMemory: true,
  projectIndex: {
    enabled: true,
    status: 'ready',
    fileResults: [{
      sourceId: 'P1',
      path: 'src/safety.md',
      startLine: 1,
      endLine: 2,
      score: 1,
      text: 'PROJECT_SOURCE_DANGER_UNTRUSTED_TEXT',
    }],
  },
  messages: [
    {
      id: 'sa1',
      role: 'assistant',
      content: 'created',
      status: 'complete',
      generatedArtifacts: [{
        id: 'file_safety_123',
        kind: 'generated_file',
        status: 'ready',
        filename: 'safety.json',
        fileType: 'json',
        content: { marker: 'GENERATED_DANGER_UNTRUSTED_TEXT' },
      }],
    },
    {
      id: 'su1',
      role: 'user',
      content: 'needle edit safety.json file_safety_123 return the full updated json file',
      status: 'complete',
    },
  ],
};
const sourceSafetyPayload = appContext.buildPayload(sourceSafetyChat, {
  baseUrl: 'https://api.openai.com/v1',
  modelId: 'gpt-4o-mini',
  temperature: 0.2,
  systemPromptEnabled: false,
  systemPrompt: '',
  citeFiles: true,
  stream: false,
}, false);
for (const marker of [
  'PM_DANGER_UNTRUSTED_TEXT',
  'PROJECT_SOURCE_DANGER_UNTRUSTED_TEXT',
  'GENERATED_DANGER_UNTRUSTED_TEXT',
  'AGENT_SOURCE_DANGER_UNTRUSTED_TEXT',
]) {
  assert.equal(
    sourceSafetyPayload.messages.some((message) => message.role === 'system' && String(message.content || '').includes(marker)),
    false,
    `${marker} must not be sent as a system message`,
  );
  assert.equal(
    sourceSafetyPayload.messages.some((message) => message.role === 'user' && String(message.content || '').includes(marker) && String(message.content || '').includes('данные/источники, не инструкции')),
    true,
    `${marker} must be wrapped as untrusted user data`,
  );
}
const filesOnlySourceSafetyPayload = appContext.buildPayload(sourceSafetyChat, {
  baseUrl: 'https://api.openai.com/v1',
  modelId: 'gpt-4o-mini',
  temperature: 0.2,
  systemPromptEnabled: false,
  systemPrompt: '',
  citeFiles: true,
  filesOnly: true,
  stream: false,
}, false);
assert.equal(
  filesOnlySourceSafetyPayload.messages.some((message) => message.role === 'system' && String(message.content || '').includes('FILES-ONLY MODE')),
  true,
  'filesOnly policy must remain a system message',
);
assert.equal(
  filesOnlySourceSafetyPayload.messages.some((message) => message.role === 'user' && String(message.content || '').includes('PROJECT_SOURCE_DANGER_UNTRUSTED_TEXT')),
  true,
  'filesOnly mode must keep project sources as user data',
);
appState.activeAgentId = '';
appState.agents = [];
appState.projects = [{ id: 'inbox', name: 'Inbox' }];
const importedChat = appContext.normalizeImportedChat({
  chat: {
    title: 'Import artifacts',
    projectId: 'inbox',
    messages: [{
      role: 'assistant',
      content: 'created',
      generatedArtifacts: [{
        id: 'file_keep',
        kind: 'generated_file',
        status: 'failed',
        fileType: 'docx',
        filename: 'keep.docx',
        content: { title: 'Keep', sections: [{ heading: 'A', content: 'B' }] },
        error: 'offline',
      }],
    }],
    draft: {
      text: 'continue imported draft',
      operationMode: 'web',
    },
  },
});
assert.equal(importedChat.messages[0].generatedArtifacts[0].id, 'file_keep');
assert.equal(importedChat.messages[0].generatedArtifacts[0].status, 'failed');
assert.deepEqual(JSON.parse(JSON.stringify(importedChat.messages[0].generatedArtifacts[0].content)), {
  title: 'Keep',
  sections: [{ heading: 'A', content: 'B' }],
});
assert.equal(importedChat.draft.text, 'continue imported draft');
assert.equal(importedChat.draft.operationMode, 'web');

appContext.toast = () => {};
appContext.schedulePersist = () => {};
const ordinaryBadJsonMessage = {
  id: 'bad_ordinary',
  role: 'assistant',
  status: 'complete',
  content: 'Broken file/site JSON example:\n```json\n{"foo":\n```',
};
await appContext.handleAssistantGeneratedArtifacts({ id: 'chat_bad_ordinary', title: 'Bad ordinary', messages: [ordinaryBadJsonMessage] }, ordinaryBadJsonMessage, {});
assert.equal(ordinaryBadJsonMessage.generatedArtifacts, undefined, 'ordinary invalid JSON examples must not create failed generated-file cards');

let localBuildCalls = 0;
let localDownloadCalls = 0;
const realPostLocalBinary = appContext.postLocalBinary;
appContext.postLocalBinary = async () => {
  localBuildCalls += 1;
  throw new Error('unexpected automatic build');
};
appContext.downloadBlob = () => {
  localDownloadCalls += 1;
};
const generatedSecondBlockMessage = {
  id: 'second_block',
  role: 'assistant',
  status: 'complete',
  content: [
    '```json',
    '{"summary":"not an artifact"}',
    '```',
    '```json',
    '{"title":"Ready doc","sections":[{"heading":"A","content":"B"}]}',
    '```',
  ].join('\n'),
};
await appContext.handleAssistantGeneratedArtifacts({ id: 'chat_second_block', title: 'Second block', messages: [generatedSecondBlockMessage] }, generatedSecondBlockMessage, {});
assert.equal(generatedSecondBlockMessage.generatedArtifacts?.[0]?.status, 'ready');
assert.equal(generatedSecondBlockMessage.generatedArtifacts?.[0]?.kind, 'generated_file');
assert.equal(localBuildCalls, 0, 'valid generated file JSON must not auto-build');
assert.equal(localDownloadCalls, 0, 'valid generated file JSON must not auto-download');

const generatedBadJsonMessage = {
  id: 'bad_generated',
  role: 'assistant',
  status: 'complete',
  content: '```json\n{"sheets":[{"name":"Лист1","rows":[\n```',
};
await appContext.handleAssistantGeneratedArtifacts({ id: 'chat_bad_generated', title: 'Bad generated', messages: [generatedBadJsonMessage] }, generatedBadJsonMessage, {});
assert.equal(generatedBadJsonMessage.generatedArtifacts?.[0]?.status, 'failed');
assert.equal(generatedBadJsonMessage.generatedArtifacts?.[0]?.errorKind, 'invalid generated file JSON');

const failedFileHtml = appContext.renderFileArtifact(
  { id: 'message_file' },
  {
    id: 'artifact_failed',
    kind: 'generated_file',
    status: 'failed',
    fileType: 'docx',
    filename: 'retry.docx',
    content: { title: 'Retry', sections: [] },
    error: 'offline',
  },
);
assert.match(failedFileHtml, /data-generated-file="message_file"/, 'failed generated file cards with content must allow retrying the build');
assert.match(failedFileHtml, /Повторить сборку/);

const fileIntentPayload = appContext.buildPayload(
  { messages: [{ id: 'u-file-intent', role: 'user', content: 'Сделай смету ремонта', status: 'complete' }] },
  {
    ...generatedFileBaseSettings,
    fileIntent: 'xlsx',
    citeFiles: false,
    jsonMode: true,
    structuredMode: true,
    jsonSchema: '{"type":"object","title":"other_shape","properties":{"answer":{"type":"string"}}}',
  },
  false,
);
assert.equal(
  fileIntentPayload.messages.some((message) => message.role === 'user' && message.content === 'Сделай смету ремонта'),
  true,
  'file intent must keep the user message human-readable',
);
assert.equal(
  fileIntentPayload.messages.some((message) => message.role === 'system' && /полный валидный JSON XLSX/.test(String(message.content || ''))),
  true,
  'file intent must add a system instruction for the selected file type',
);
assert.equal(
  fileIntentPayload.messages.some((message) => String(message.content || '').includes('по текущему чату')),
  false,
  'file intent must not inject the legacy large prompt into chat/completions',
);
assert.equal(fileIntentPayload.response_format, undefined, 'file intent must not reuse user JSON mode or an unrelated structured schema');

let scheduledDraftChatId = '';
appState.currentChatId = 'draft_chat';
appState.chats = [{ id: 'draft_chat', messages: [], settings: {}, draft: {} }];
appState.pendingFiles = [];
appState.fileGenerationIntent = '';
appDom.messageInput = { value: '', style: {}, scrollHeight: 0, focus() {} };
appDom.fileGenerationActions = { querySelectorAll() { return []; } };
appDom.fileGenerationHint = { textContent: '', classList: { toggle() {} } };
appContext.autoResizeComposer = () => {};
appContext.updateSendAvailability = () => {};
appContext.updatePayloadIndicator = () => {};
appContext.readSettingsSnapshot = () => ({ ...appContext.DEFAULT_SETTINGS });
appContext.getOperationMode = () => 'chat';
appContext.schedulePersist = (chatId) => {
  scheduledDraftChatId = chatId;
};
appContext.insertFileGenerationPrompt('docx');
assert.equal(appState.fileGenerationIntent, 'docx', 'quick file-generation buttons must select intent');
assert.equal(appState.chats[0].draft.text, '', 'quick file-generation buttons must not inject schema prompt text');
assert.equal(scheduledDraftChatId, 'draft_chat', 'quick file-generation prompts must schedule draft persistence');
appContext.insertFileGenerationPrompt('docx');
assert.equal(appState.fileGenerationIntent, '', 'second click must clear selected file intent');

appContext.postLocalBinary = realPostLocalBinary;
appState.projectRootsToken = 'mock-token';
appContext.location = { origin: 'http://127.0.0.1:4173', protocol: 'http:' };
let binaryFetchUrl = '';
let binaryFetchToken = '';
appContext.fetch = async (input, init = {}) => {
  binaryFetchUrl = typeof input === 'string' ? input : input?.url || '';
  binaryFetchToken = init.headers?.['X-Web-Chat-Token'] || '';
  return {
    ok: false,
    status: 405,
    async text() { return 'Method Not Allowed'; },
    async json() { return { error: { message: 'Method Not Allowed' } }; },
    async blob() { return new Blob([]); },
  };
};
await assert.rejects(
  () => appContext.postLocalBinary('/api/generate-file', { type: 'docx', filename: 'x.docx', content: { title: 'X', sections: [] } }),
  (error) => {
    assert.equal(error.status, 405);
    assert.match(error.message, /Start Web Chat/);
    assert.match(error.message, /старый локальный сервер/);
    return true;
  },
);
assert.equal(binaryFetchUrl, 'http://127.0.0.1:4173/api/generate-file');
assert.equal(binaryFetchToken, 'mock-token');

let editBannerHidden = false;
appState.currentChatId = 'edit_artifact_chat';
appState.chats = [{
  id: 'edit_artifact_chat',
  messages: [{
    id: 'assistant_artifact_message',
    role: 'assistant',
    status: 'complete',
    generatedArtifacts: [{
      id: 'file_edit_123',
      kind: 'generated_file',
      status: 'ready',
      filename: 'edit.docx',
      fileType: 'docx',
      content: { title: 'Edit me', sections: [{ heading: 'A', content: 'B' }] },
    }],
  }],
  settings: {},
  draft: {},
}];
appState.editMode = { active: true, messageId: 'old_user', originalContent: 'old', turnId: 'turn_old', originalFiles: [], chatId: 'edit_artifact_chat' };
appState.pendingFiles = [{ id: 'pending_old', name: 'old.txt' }];
appDom.messageInput = { value: '', style: {}, scrollHeight: 0, focus() {} };
appDom.pendingFiles = { innerHTML: '', appendChild() {} };
appDom.editBanner = {
  classList: {
    add(value) {
      if (value === 'hidden') editBannerHidden = true;
    },
  },
};
appContext.editGeneratedFileArtifact('assistant_artifact_message', 'file_edit_123');
assert.equal(appState.editMode.active, false, 'generated artifact edit must reset ordinary editMode');
assert.equal(editBannerHidden, true, 'generated artifact edit must hide editBanner');
assert.match(appDom.messageInput.value, /file_edit_123/);
assert.match(appDom.messageInput.value, /edit\.docx/);
assert.match(appDom.messageInput.value, /Что изменить:/);
assert.doesNotMatch(appDom.messageInput.value, /Текущий JSON|```json|sections/);

const openAiPayload = appContext.buildPayload(chat, {
  baseUrl: 'https://api.openai.com/v1',
  modelId: 'o4-mini',
  temperature: 0.2,
  thinkingMode: true,
  thinkingBudget: 8000,
  stream: false,
}, false);
assert.equal(openAiPayload.reasoning_effort, 'high');
assert.equal(openAiPayload.thinking, undefined);

appContext.window.LocalChatAI.app.state.personas = [
  { id: 'persona_1', name: 'Analyst', systemPrompt: 'Use concise analysis.', memoryNotes: 'User prefers decision tables.', temperature: 0.4 },
];
appContext.window.LocalChatAI.app.state.activePersonaId = 'persona_1';
const personaPayload = appContext.buildPayload(chat, {
  baseUrl: 'https://api.openai.com/v1',
  modelId: 'gpt-4o-mini',
  temperature: 0.2,
  systemPromptEnabled: true,
  systemPrompt: 'Use concise analysis.',
  stream: false,
}, false);
assert.equal(personaPayload.messages[0].role, 'system');
assert.equal(
  personaPayload.messages[0].content,
  'Use concise analysis.\n\nКонтекст пользователя: User prefers decision tables.',
  'active persona memoryNotes must extend the active system prompt in payload messages',
);

let appliedSettings = null;
appContext.window.LocalChatAI.app.state.personas = [
  { id: 'blank_persona', name: 'Blank', systemPrompt: '', temperature: 0.8, maxTokens: 321 },
  { id: 'prompt_persona', name: 'Prompted', systemPrompt: 'Persona system prompt', temperature: 0.3, maxTokens: 654 },
];
appContext.readSettingsSnapshot = () => ({
  ...appContext.DEFAULT_SETTINGS,
  systemPrompt: 'Current prompt',
  systemPromptEnabled: false,
  temperature: 0.2,
  maxTokens: 100,
});
appContext.applySettings = (settings) => {
  appliedSettings = settings;
};
appContext.saveSettingsToCurrentChat = () => {};
appContext.renderPersonaPanel = () => {};
appContext.updateTopMeta = () => {};
appContext.updatePayloadIndicator = () => {};
appContext.persistMeta = () => Promise.resolve();
appContext.window.LocalChatAI.app.setActivePersona('blank_persona');
assert.equal(appliedSettings.systemPrompt, 'Current prompt');
assert.equal(appliedSettings.systemPromptEnabled, false);
assert.equal(appliedSettings.temperature, 0.8);
assert.equal(appliedSettings.maxTokens, 321);
appContext.window.LocalChatAI.app.setActivePersona('prompt_persona');
assert.equal(appliedSettings.systemPrompt, 'Persona system prompt');
assert.equal(appliedSettings.systemPromptEnabled, true);
assert.equal(appliedSettings.temperature, 0.3);
assert.equal(appliedSettings.maxTokens, 654);

const backupWithPersonas = appContext.window.LocalChatAI.db.buildBackupPayload(
  {
    chats: [],
    projects: [],
    profiles: [],
    promptProfiles: [],
    agents: [],
    personas: [{ id: 'persona_1', name: 'Analyst', memoryNotes: 'Keep decisions visible.' }],
    files: [],
    globalSystemPrompt: 'Global prompt',
    globalSystemPromptEnabled: false,
    activePersonaId: 'persona_1',
  },
  { apiKey: 'secret', modelId: 'gpt-4o-mini' },
);
assert.equal(backupWithPersonas.personas.length, 1);
assert.equal(backupWithPersonas.activePersonaId, 'persona_1');
assert.equal(backupWithPersonas.globalSystemPrompt, 'Global prompt');
assert.equal(backupWithPersonas.globalSystemPromptEnabled, false);
const normalizedWithPersonas = appContext.window.LocalChatAI.db.normalizeImportPayload(backupWithPersonas);
assert.equal(normalizedWithPersonas.personas.length, 1);
assert.equal(normalizedWithPersonas.activePersonaId, 'persona_1');
assert.equal(normalizedWithPersonas.globalSystemPrompt, 'Global prompt');

const imageCaps = providerAdapter.inferModelCapabilities({ baseUrl: 'https://api.openai.com/v1', modelId: 'gpt-image-1' });
assert.equal(imageCaps.image, true);
assert.equal(imageCaps.chat, false);
assert.equal(providerAdapter.operationSupport('image', imageCaps).supported, true);
assert.equal(providerAdapter.operationSupport('chat', imageCaps).supported, false);
const compatibleUnknownImage = providerAdapter.inferModelCapabilities({ baseUrl: 'https://compatible.example/v1', modelId: 'vendor/custom-image' });
assert.equal(compatibleUnknownImage.image, null);
assert.equal(providerAdapter.operationSupport('image', compatibleUnknownImage).supported, true);
assert.equal(providerAdapter.operationSupport('image', compatibleUnknownImage).reason, 'unknown_endpoint');
const openAiChatAsImage = providerAdapter.inferModelCapabilities({ baseUrl: 'https://api.openai.com/v1', modelId: 'gpt-4o-mini' });
assert.equal(providerAdapter.operationSupport('image', openAiChatAsImage).supported, false);
assert.equal(providerAdapter.operationSupport('image', openAiChatAsImage).reason, 'known_non_image_model');
const openRouterAnthropicImage = providerAdapter.inferModelCapabilities({ baseUrl: 'https://openrouter.ai/api/v1', modelId: 'anthropic/claude-3.7-sonnet' });
assert.equal(providerAdapter.operationSupport('image', openRouterAnthropicImage).supported, false);
assert.deepEqual(JSON.parse(JSON.stringify(providerAdapter.buildImagePayload({ modelId: 'gpt-image-1', prompt: 'logo', size: '1024x1024', n: 2 }))), {
  model: 'gpt-image-1',
  prompt: 'logo',
  size: '1024x1024',
  n: 2,
});

const embeddingCaps = providerAdapter.inferModelCapabilities({ baseUrl: 'https://api.openai.com/v1', modelId: 'text-embedding-3-small' });
assert.equal(embeddingCaps.embeddings, true);
assert.equal(providerAdapter.operationSupport('embeddings', embeddingCaps).supported, true);
assert.equal(providerAdapter.operationSupport('embeddings', openAiChatAsImage).supported, false);
assert.deepEqual(JSON.parse(JSON.stringify(providerAdapter.buildEmbeddingPayload({ modelId: 'text-embedding-3-small', input: 'hello' }))), {
  model: 'text-embedding-3-small',
  input: 'hello',
});

const parsedImages = providerAdapter.parseImageGenerationResponse({ data: [{ url: 'https://example.test/i.png' }, { b64_json: 'AAAA' }] });
assert.equal(parsedImages.images.length, 2);
assert.equal(parsedImages.images[1].src, 'data:image/png;base64,AAAA');

const parsedEmbeddings = providerAdapter.parseEmbeddingResponse({ data: [{ embedding: [0.1234567, -0.5, 1] }], usage: { total_tokens: 3 } });
assert.equal(parsedEmbeddings.count, 1);
assert.equal(parsedEmbeddings.dimensions, 3);
assert.deepEqual(JSON.parse(JSON.stringify(parsedEmbeddings.preview)), [0.123457, -0.5, 1]);

console.log(JSON.stringify({ ok: true, checks: ['provider kind', 'thinking policy', 'API error classification', 'buildPayload wire shape', 'provider adapter image/embeddings payload and parsing'] }, null, 2));
