import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import vm from 'node:vm';

const root = resolve(import.meta.dirname, '..');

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
  for (const file of ['src/constants.js', 'src/core.js', 'src/db.js', 'src/markdown.js', 'src/file_parsers.js', 'src/retrieval.js', 'src/app.js']) {
    new vm.Script(readFileSync(resolve(root, file), 'utf8'), { filename: file }).runInContext(context);
  }
  return context;
}

const core = loadCore();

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

console.log(JSON.stringify({ ok: true, checks: ['provider kind', 'thinking policy', 'API error classification', 'buildPayload wire shape'] }, null, 2));
