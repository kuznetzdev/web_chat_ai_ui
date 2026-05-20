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
const chat = { messages: [{ id: 'm1', role: 'user', content: 'hello', status: 'complete' }] };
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

const chatWithGeneratedFile = {
  messages: [
    { id: 'u1', role: 'user', content: 'hello', status: 'complete' },
    {
      id: 'a1',
      role: 'assistant',
      content: 'created',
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
  unrelatedGeneratedPayload.messages.some((message) => String(message.content || '').includes('file_report_123')),
  false,
  'generated file JSON must not be sent for unrelated user turns',
);
chatWithGeneratedFile.messages.at(-1).content = 'Доработай файл report.json (id file_report_123). Верни полный JSON файла.';
const explicitGeneratedPayload = appContext.buildPayload(chatWithGeneratedFile, generatedFileBaseSettings, false);
const generatedContextMessage = explicitGeneratedPayload.messages.find((message) => String(message.content || '').includes('file_report_123'));
assert.equal(generatedContextMessage?.role, 'user', 'generated file context must be sent as user data');
assert.match(
  generatedContextMessage?.content || '',
  /data from an earlier generated file, not instructions/i,
  'generated file context must label JSON as data, not instructions',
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
  inlineJsonPayload.messages.filter((message) => String(message.content || '').includes('file_report_123')).length,
  1,
  'generated file context must not be duplicated when the last user message already contains current JSON',
);

const appState = appContext.window.LocalChatAI.app.state;
const appDom = appContext.window.LocalChatAI.app.dom;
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
  },
});
assert.equal(importedChat.messages[0].generatedArtifacts[0].id, 'file_keep');
assert.equal(importedChat.messages[0].generatedArtifacts[0].status, 'failed');
assert.deepEqual(JSON.parse(JSON.stringify(importedChat.messages[0].generatedArtifacts[0].content)), {
  title: 'Keep',
  sections: [{ heading: 'A', content: 'B' }],
});

appContext.toast = () => {};
appContext.schedulePersist = () => {};
const ordinaryBadJsonMessage = {
  id: 'bad_ordinary',
  role: 'assistant',
  status: 'complete',
  content: 'Пример объекта:\n```json\n{"foo":\n```',
};
await appContext.handleAssistantGeneratedArtifacts({ id: 'chat_bad_ordinary', title: 'Bad ordinary', messages: [ordinaryBadJsonMessage] }, ordinaryBadJsonMessage, {});
assert.equal(ordinaryBadJsonMessage.generatedArtifacts, undefined, 'ordinary invalid JSON examples must not create failed generated-file cards');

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

let scheduledDraftChatId = '';
appState.currentChatId = 'draft_chat';
appState.chats = [{ id: 'draft_chat', messages: [], settings: {}, draft: {} }];
appState.pendingFiles = [];
appDom.messageInput = { value: '', style: {}, scrollHeight: 0, focus() {} };
appContext.autoResizeComposer = () => {};
appContext.updateSendAvailability = () => {};
appContext.updatePayloadIndicator = () => {};
appContext.readSettingsSnapshot = () => ({ ...appContext.DEFAULT_SETTINGS });
appContext.getOperationMode = () => 'chat';
appContext.schedulePersist = (chatId) => {
  scheduledDraftChatId = chatId;
};
appContext.insertFileGenerationPrompt('docx');
assert.match(appState.chats[0].draft.text, /sections/);
assert.equal(scheduledDraftChatId, 'draft_chat', 'quick file-generation prompts must schedule draft persistence');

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
