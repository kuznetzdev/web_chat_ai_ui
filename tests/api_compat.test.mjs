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
