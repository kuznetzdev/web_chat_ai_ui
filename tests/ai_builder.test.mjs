import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import vm from 'node:vm';

const root = resolve(import.meta.dirname, '..');
const appViewsSource = readFileSync(resolve(root, 'src/app_views.js'), 'utf8');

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

const { constants, core } = context.LocalChatAI;

assert.equal(constants.APP_VERSION, '0.17.35');
assert.match(constants.AGENT_BUILDER_SYSTEM_PROMPT, /<agent-config>/);
assert.doesNotMatch(constants.AGENT_BUILDER_SYSTEM_PROMPT, /API key.*<agent-config>/i);
[
  /цель|задач/i,
  /пользовател|сценари/i,
  /входн[ыех]+ данн|источник/i,
  /огранич|запрет/i,
  /формат/i,
  /тон/i,
  /критери|хорош(ий|его) результат/i,
].forEach((pattern) => assert.match(constants.AGENT_BUILDER_SYSTEM_PROMPT, pattern));
assert.match(constants.AGENT_BUILDER_SYSTEM_PROMPT, /не добавляй.*пол/i);
const greetingMatch = appViewsSource.match(/const greeting=([`'"])([\s\S]*?)\1;/);
assert.ok(greetingMatch, 'AI Builder greeting must stay statically readable');
const builderGreeting = greetingMatch[2];
assert.ok(builderGreeting.length <= 180, 'AI Builder greeting must stay short');
assert.equal((builderGreeting.match(/\?/g) || []).length, 1, 'AI Builder greeting must ask exactly one question');
assert.match(builderGreeting, /цель|задач/i);
assert.match(builderGreeting, /пользовател|сценари/i);
[
  /входн[ыех]+ данн|источник/i,
  /огранич|запрет/i,
  /формат/i,
  /тон/i,
  /хорош(ий|его) результат|критери/i,
].forEach((pattern) => assert.doesNotMatch(builderGreeting, pattern));
assert.match(appViewsSource, /data-chat-stop/, 'chat list must expose stop control for background generation');
assert.match(appViewsSource, /builderState\.controller/, 'AI Builder must keep AbortController for stop');
assert.match(appViewsSource, /runNonStreamRequest\([^\n]*\{signal:/, 'AI Builder must pass abort signal into runNonStreamRequest');
assert.match(appViewsSource, /builderStopBtn/, 'AI Builder stop button must be wired');

const parsedMissing = core.parseAgentConfigBlock('plain answer');
assert.equal(parsedMissing.ok, false);
assert.equal(parsedMissing.config, null);

const parsedInvalid = core.parseAgentConfigBlock('<agent-config>{bad json}</agent-config>');
assert.equal(parsedInvalid.ok, false);
assert.match(parsedInvalid.error, /JSON/);

const minimalConfig = {
  name: 'Fence Agent',
  systemPrompt: 'Answer carefully.',
};

const parsedPureJson = core.parseAgentConfigBlock(JSON.stringify(minimalConfig));
assert.equal(parsedPureJson.ok, true);
assert.equal(parsedPureJson.config.name, 'Fence Agent');

const parsedFencedJson = core.parseAgentConfigBlock([
  'Готово.',
  '```json',
  JSON.stringify(minimalConfig),
  '```',
].join('\n'));
assert.equal(parsedFencedJson.ok, true);
assert.equal(parsedFencedJson.config.systemPrompt, 'Answer carefully.');

const parsedAfterInvalidJsonFence = core.parseAgentConfigBlock([
  'First draft:',
  '```json',
  '{bad json}',
  '```',
  'Corrected draft:',
  '```json',
  JSON.stringify({ ...minimalConfig, name: 'Recovered Fence Agent' }),
  '```',
].join('\n'));
assert.equal(parsedAfterInvalidJsonFence.ok, true);
assert.equal(parsedAfterInvalidJsonFence.config.name, 'Recovered Fence Agent');

const parsedAfterPlainFence = core.parseAgentConfigBlock([
  '```',
  'not an agent config',
  '```',
  '```json',
  JSON.stringify(minimalConfig),
  '```',
].join('\n'));
assert.equal(parsedAfterPlainFence.ok, true);
assert.equal(parsedAfterPlainFence.config.name, 'Fence Agent');

const parsedPlainFenceOnly = core.parseAgentConfigBlock([
  '```',
  'not an agent config',
  '```',
].join('\n'));
assert.equal(parsedPlainFenceOnly.ok, false);
assert.match(parsedPlainFenceOnly.error, /not found/);

const parsedJson5FenceOnly = core.parseAgentConfigBlock([
  '```json5',
  JSON.stringify(minimalConfig),
  '```',
].join('\n'));
assert.equal(parsedJson5FenceOnly.ok, false);
assert.match(parsedJson5FenceOnly.error, /not found/);

const parsed = core.parseAgentConfigBlock(`
  Готово.
  <agent-config>
  {
    "name": "Docs analyst",
    "systemPrompt": "Answer from uploaded files only.",
    "temperature": 0.7,
    "modes": {
      "filesOnly": true,
      "citeFiles": true,
      "autoCompact": true,
      "stream": false
    },
    "retrieval": {
      "enabled": true,
      "topK": 99,
      "chunkSize": 300,
      "chunkOverlap": 999,
      "threshold": 0.8
    },
    "retryPolicy": {
      "maxRetries": 3,
      "timeoutMs": 45000
    },
    "outputStyle": {
      "language": "ru",
      "verbosity": "concise",
      "format": "markdown"
    },
    "apiKey": "must be ignored",
    "unknown": "ignored"
  }
  </agent-config>
`);
assert.equal(parsed.ok, true);

const validated = core.validateAgentConfig(parsed.config);
assert.equal(validated.ok, true);
assert.equal(validated.config.name, 'Docs analyst');
assert.equal(validated.config.modes.filesOnly, true);
assert.equal(validated.config.modes.stream, false);
assert.equal(validated.config.retrieval.topK, 20);
assert.ok(validated.config.retrieval.chunkOverlap < validated.config.retrieval.chunkSize);
assert.equal(validated.config.retryPolicy.timeoutMs, 45000);
assert.equal(validated.config.outputStyle.language, 'ru');
assert.ok(validated.warnings.some((warning) => warning.includes('chunkOverlap')));
assert.ok(validated.warnings.some((warning) => warning.includes('unknown') || warning.includes('apiKey')));
assert.equal(Object.hasOwn(validated.config, 'apiKey'), false);
assert.equal(Object.hasOwn(validated.config, 'unknown'), false);

const invalid = core.validateAgentConfig({
  name: '',
  systemPrompt: '',
  temperature: 10,
  retrieval: {
    topK: -1,
    chunkSize: 10,
    threshold: 9,
  },
});
assert.equal(invalid.ok, false);
assert.equal(invalid.config.temperature, 2);
assert.equal(invalid.config.retrieval.topK, 1);
assert.equal(invalid.config.retrieval.chunkSize, 120);
assert.equal(invalid.config.retrieval.threshold, 1);

const prefill = core.buildAgentEditorPrefill(validated.config);
assert.equal(prefill.id, '');
assert.equal(prefill.createdAt, '');
assert.equal(prefill.updatedAt, '');
assert.equal(prefill.retrievalExperimental, true);
assert.equal(prefill.name, 'Docs analyst');
assert.equal(prefill.modes.filesOnly, true);
assert.equal(prefill.retrieval.chunkSize, 300);
assert.equal(prefill.retryPolicy.timeoutMs, 45000);
assert.equal(prefill.outputStyle.verbosity, 'concise');

const advancedParsed = core.parseAgentConfigBlock(JSON.stringify({
  name: 'Advanced folder agent',
  systemPrompt: 'Read selected project files only when needed.',
  generationParams: {
    temperature: 0.4,
    topP: 0.75,
    maxTokens: 2048,
    presencePenalty: 0.2,
    frequencyPenalty: 0.1,
  },
  retrieval: {
    enabled: true,
    topK: 8,
    chunkSize: 900,
    chunkOverlap: 90,
    threshold: 0.35,
    folderRead: {
      enabled: true,
      maxDepth: 5,
      maxFiles: 80,
      maxFileBytes: 65536,
      maxResults: 12,
    },
  },
  outputStyle: {
    language: 'ru',
    verbosity: 'brief',
    format: 'markdown',
  },
}));
assert.equal(advancedParsed.ok, true);
const advancedValidated = core.validateAgentConfig(advancedParsed.config);
assert.equal(advancedValidated.ok, true);
assert.equal(advancedValidated.config.generationParams.topP, 0.75);
assert.equal(advancedValidated.config.generationParams.maxTokens, 2048);
assert.equal(advancedValidated.config.generationParams.presencePenalty, 0.2);
assert.equal(advancedValidated.config.generationParams.frequencyPenalty, 0.1);
assert.equal(advancedValidated.config.retrieval.folderRead.enabled, true);
assert.equal(advancedValidated.config.retrieval.folderRead.maxDepth, 5);
assert.equal(advancedValidated.config.retrieval.folderRead.maxFileBytes, 65536);
const advancedPrefill = core.buildAgentEditorPrefill(advancedValidated.config);
assert.equal(advancedPrefill.generationParams.topP, 0.75);
assert.equal(advancedPrefill.generationParams.maxTokens, 2048);
assert.equal(advancedPrefill.retrieval.folderRead.maxResults, 12);

const redacted = core.stripSecretFields({
  apiKey: 'secret',
  nested: {
    bearerToken: 'secret',
    safe: 'visible',
  },
});
assert.equal(JSON.stringify(redacted), JSON.stringify({ nested: { safe: 'visible' } }));

console.log(JSON.stringify({
  ok: true,
  checks: [
    'browser IIFE sandbox',
    'AI Builder system prompt markers',
    'agent-config parsing',
    'agent-config fenced and pure JSON parsing without plain fence false positives',
    'agent config validation and clamping',
    'agent advanced optional config compatibility',
    'agent editor prefill',
    'secret stripping',
  ],
}, null, 2));
