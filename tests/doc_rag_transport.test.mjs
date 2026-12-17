import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';

const settings = {
  baseUrl: 'http://127.0.0.1:1234/v1', profileId: 'local',
  authMode: 'none', authRevision: 'auth:1', apiKey: '', modelId: 'fixture',
  stream: true,
};
const messages = [{ role: 'user', content: 'CURRENT QUESTION AND EVIDENCE' }];
const source = {
  id: 'D1', label: 'D1', docName: 'contract.pdf', heading: 'Section 2',
  sectionId: 'section2', text: 'PRIVATE DOCUMENT TEXT',
};
const encode = value => new TextEncoder().encode(value);
const delta = content => `data: ${JSON.stringify({ choices: [{ delta: { content } }] })}\n\n`;
const json = content => JSON.stringify({ choices: [{ message: { content } }] });

function harness({ fetch, stream = true, prepare, research = false, researchRun, onPartial, streamIdle = 90000 } = {}) {
  const chat = {
    id: 'doc-chat', projectId: 'project', documentMode: true, documentResearch: research,
    messages: [{role:'user', content:'OLD HISTORY'}, {role:'user', content:'CURRENT QUESTION'}],
  };
  const calls = [];
  const toasts = [];
  const captured = { ...settings, stream };
  let connection = captured;
  let id = 0;
  const unavailable = () => assert.fail('Document transport used ordinary chat context');
  const context = vm.createContext({
    window: { LocalChatAI: {
      documents: { loadChatSnapshot: async () => [{ id:'doc' }] },
      docRag: { prepare: prepare || (() => ({ messages, maxTokens: 512, sources: [source] })) },
    } },
    console, AbortController, DOMException, TextDecoder, setTimeout, clearTimeout,
    REQUEST_TIMEOUTS: { streamIdle, chat:600000 },
    normalizeBaseUrl: value => value,
    lastModelCatalog: () => null,
    isProjectApiPath: () => false,
    sanitizeSettingsForStorage: value => value,
    requestDiagnosticSnapshot: () => null,
    resolveRequestConnection: options => {
      assert.equal(options.chatId, chat.id);
      assert.equal(options.strict, true);
      return connection;
    },
    state: { currentChatId: chat.id, request:{} },
    dom: { appDot:{}, appStatus:{closest:()=>null} },
    fetch: async (url, options) => {
      calls.push({ url, ...options, body: JSON.parse(options.body) });
      return fetch(url, options, calls.length);
    },
    getChat: () => chat, getCurrentChat: () => chat,
    uid: prefix => `${prefix}-${++id}`,
    nowIso: () => '',
    getOperationSupport: () => ({ supported:true }),
    renderAll() {}, renderChatList() {}, renderMessages() {}, applyStreamingUiState() {},
    updateTopActions() {}, updateSendAvailability() {}, toast: value => toasts.push(value), markChatSearchDirty() {},
    schedulePersist() {},
    autoSearchProjectSources: unavailable, prepareAgentFolderReadSources: unavailable,
    prepareSemanticSources: unavailable, prepareWebSearchSources: unavailable,
    autoCompactAfterResponse: unavailable,
    updateStreamingMessage: (chatId, id, content, thinking, options) => {
      const message = chat.messages.find(item => item.id === id);
      message.content = content;
      if (!options?.final) onPartial?.(content, context);
    },
    persistChat: async () => {},
  });
  for (const file of ['app_requests.js', 'doc_chat.js']) {
    vm.runInContext(readFileSync(new URL(`../src/${file}`, import.meta.url), 'utf8'), context);
  }
  context.window.LocalChatAI.docChat = { run: researchRun || (async () => ({ text: 'Research result' })) };
  vm.runInContext('syncComposerCompactState = () => {};', context);
  return {
    calls, context, chat, toasts, answer: () => chat.messages.at(-1),
    send: () => vm.runInContext('startAssistantRequest', context)(chat.id, captured),
    setConnection: value => { connection = value; },
  };
}

test('streams one bounded document payload and retains metadata only', async () => {
  const seen = [];
  const run = harness({
    fetch: async () => new Response(delta('Часть') + delta(' ответа') + 'data: [DONE]'),
    onPartial: value => seen.push(value),
  });
  await run.send();
  assert.equal(run.calls.length, 1);
  assert.equal(run.calls[0].redirect, 'error');
  assert.deepEqual(run.calls[0].body, {model:'fixture', messages, stream:true, max_tokens:512});
  assert.deepEqual(seen, ['Часть', 'Часть ответа']);
  assert.equal(run.answer().status, 'complete');
  assert.equal(run.answer().documentResponse, true);
  assert.match(run.answer().sourceManifest[0].title, /contract\.pdf.*Section 2/);
  assert.doesNotMatch(JSON.stringify(run.answer().sourceManifest), /PRIVATE DOCUMENT TEXT/);
});

test('reports document answer and compatibility recovery separately', async () => {
  const run = harness({fetch: async (_url, _options, count) => count === 1
    ? new Response('stream unsupported', {status:400}) : new Response(json('Ответ'))});
  vm.runInContext(`globalThis.documentStatuses = [];
    const originalStatus = setChatRequestStatus;
    setChatRequestStatus = (...args) => { documentStatuses.push(args); return originalStatus(...args); };`, run.context);
  await run.send();
  const steps = Array.from(run.context.documentStatuses, args => args[4]?.step).filter(Boolean);
  assert.deepEqual(steps, ['loading', 'searching', 'waiting', 'retryCompat', 'answering']);
  const waiting = run.context.documentStatuses.find(args => args[4]?.step === 'waiting');
  assert.equal(waiting[4].count, 1);
  assert.match(waiting[3], /фрагментов: 1/);
});

test('distinguishes missing fragments from insufficient context before sending', async () => {
  for (const [message, step] of [
    ['В доступных документах не нашлось фрагментов.', 'noMatch'],
    ['В окне контекста не хватает места для вопроса и фрагментов.', 'budget'],
  ]) {
    const run = harness({prepare:() => ({message}), fetch:async () => assert.fail('Unexpected request')});
    vm.runInContext(`globalThis.documentStatuses = [];
      const originalStatus = setChatRequestStatus;
      setChatRequestStatus = (...args) => { documentStatuses.push(args); return originalStatus(...args); };`, run.context);
    await run.send();
    assert.deepEqual(Array.from(run.context.documentStatuses, args => args[4]?.step).filter(Boolean), ['loading', 'searching', step]);
    assert.equal(run.calls.length, 0);
  }
});

test('accepts a JSON completion from a streaming request without resending', async () => {
  for (const contentType of ['application/json', 'text/plain', 'text/event-stream']) {
    const run = harness({ fetch: async () => new Response(JSON.stringify({
      choices: [{ message: { content: 'Ответ из JSON' } }],
    }, null, 2), { headers: { 'content-type': contentType } }) });
    await run.send();
    assert.equal(run.calls.length, 1);
    assert.equal(run.answer().content, 'Ответ из JSON');
  }
});

test('uses one non-stream request when streaming is off', async () => {
  const run = harness({ stream:false, fetch: async () => new Response(json('Обычный ответ')) });
  await run.send();
  assert.deepEqual(run.calls.map(call => call.body.stream), [false]);
  assert.equal(run.calls[0].redirect, 'error');
  assert.equal(run.answer().content, 'Обычный ответ');
});

test('direct non-stream callers use fast documents and respect an override abort signal', async () => {
  const run = harness({ fetch: async () => new Response(json('Быстрый вариант')) });
  const abort = new AbortController();
  const result = await run.context.runNonStreamRequest(run.chat, settings, {signal:abort.signal});
  assert.deepEqual(run.calls.map(call => call.body.stream), [false]);
  assert.equal(result.text, 'Быстрый вариант');
  abort.abort();
  await assert.rejects(run.context.runNonStreamRequest(run.chat, settings, {signal:abort.signal}), {name:'AbortError'});
  assert.equal(run.calls.length, 1);
});

test('A/B generation is guarded in document mode before ordinary settings and retrieval', async () => {
  const run = harness();
  vm.runInContext('settingsForTargetChat = () => { throw new Error("ordinary A/B used document chat"); };', run.context);
  await vm.runInContext('generateAB()', run.context);
  assert.equal(run.calls.length, 0);
  assert.match(run.toasts[0], /A\/B.*документ/);
});

test('falls back once on invalid SSE before output', async () => {
  const run = harness({ fetch: async (url, options, count) => new Response(count === 1
    ? 'data: {broken}\n\ndata: [DONE]\n\n' : json('Ответ без потока')) });
  await run.send();
  assert.deepEqual(run.calls.map(call => call.body.stream), [true, false]);
  assert.deepEqual(run.calls.map(call => call.redirect), ['error', 'error']);
  assert.equal(run.answer().content, 'Ответ без потока');
});

test('accepts a finished SSE response with valid output and an isolated malformed frame', async () => {
  const packet = 'data: {broken}\n\n' + delta('Ответ') + 'data: [DONE]\n\n';
  const run = harness({ fetch: async () => new Response(packet) });
  await run.send();
  assert.equal(run.calls.length, 1);
  assert.equal(run.answer().status, 'complete');
  assert.equal(run.answer().content, 'Ответ');
  assert.equal(run.answer().invalidSseChunks, 1);
});

test('does not resend fallback to a changed profile', async () => {
  const run = harness({ fetch: async () => {
    run.setConnection({ ...settings, profileId: 'different' });
    return new Response('stream unsupported', { status: 400 });
  } });
  await run.send();
  assert.equal(run.calls.length, 1);
  assert.equal(run.answer().role, 'error');
  assert.match(run.answer().content, /Подключение изменилось/);
});

test('Stop cancels the same fetch and saves partial document output', async () => {
  let cancels = 0;
  const run = harness({
    fetch: async () => new Response(new ReadableStream({
      start(controller) { controller.enqueue(encode(delta('Начало'))); },
      cancel() { cancels++; },
    })),
    onPartial: (_, context) => { void context.stopAssistantRequest('doc-chat'); },
  });
  await run.send();
  assert.equal(run.calls.length, 1);
  assert.equal(run.calls[0].signal.aborted, true);
  assert.equal(cancels, 1);
  assert.equal(run.answer().status, 'stopped');
  assert.equal(run.answer().content, 'Начало');
  assert.equal(run.answer().sourceManifest.length, 1);
});

test('keeps partial document text after a stream error', async () => {
  const packet = delta('Начало') + 'data: {"error":{"message":"stream unsupported"}}\n\n';
  const run = harness({ fetch: async () => new Response(packet) });
  await run.send();
  assert.equal(run.calls.length, 1);
  assert.equal(run.answer().status, 'incomplete');
  assert.equal(run.answer().content, 'Начало');
});

test('first-output timeout includes waiting for response headers and never resends', async () => {
  const run = harness({
    streamIdle:20,
    fetch: async (url, {signal}) => new Promise((_, reject) => {
      signal.addEventListener('abort', () => reject(signal.reason), {once:true});
    }),
  });
  await run.send();
  assert.equal(run.calls.length, 1);
  assert.equal(run.calls[0].signal.reason.kind, 'timeout');
  assert.equal(run.answer().role, 'error');
  assert.match(run.answer().content, /Модель не начала передавать ответ/);
});

test('external abort cancels a streaming document request without a request entry', async () => {
  const run = harness({fetch:async (url, {signal}) => new Promise((_, reject) => {
    signal.addEventListener('abort', () => reject(signal.reason), {once:true});
  })});
  const controller = new AbortController();
  const pending = run.context.sendPreparedDocumentAnswer(run.chat, settings, {messages, maxTokens:512, sources:[source]},
    {signal:controller.signal});
  controller.abort();
  await assert.rejects(pending, error => error.kind === 'abort' || error.name === 'AbortError');
  assert.equal(run.calls[0].signal.aborted, true);
});

test('reasoning counts as output and blocks stream fallback', async () => {
  const packet = 'data: {"choices":[{"delta":{"reasoning_content":"Черновик"}}]}\n\n'
    + 'data: {"error":{"message":"stream unsupported"}}\n\n';
  const run = harness({ fetch: async () => new Response(packet) });
  await run.send();
  assert.equal(run.calls.length, 1);
  assert.equal(run.answer().role, 'error');
});

test('recovers clean thinking-only and empty terminal streams once without streaming', async () => {
  for (const packet of [
    'data: {"choices":[{"delta":{"reasoning_content":"Черновик"},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n',
    'data: {"choices":[{"delta":{"reasoning_content":"Черновик"}}]}\n\ndata: [DONE]\n\n',
    'data: {"choices":[{"delta":{},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n',
  ]) {
    const run = harness({fetch:async (_, __, count) => new Response(count === 1 ? packet : json('Итог'))});
    await run.send();
    assert.deepEqual(run.calls.map(call => call.body.stream), [true, false]);
    assert.deepEqual(run.calls[0].body.messages, run.calls[1].body.messages);
    assert.equal(run.answer().content, 'Итог');
  }
});

test('does not recover explicit tool or filtered terminal streams', async () => {
  for (const reason of ['tool_calls', 'function_call', 'content_filter']) {
    const packet = 'data: ' + JSON.stringify({choices:[{delta:{reasoning_content:'Черновик'},finish_reason:reason}]}) + '\n\ndata: [DONE]\n\n';
    const run = harness({fetch:async () => new Response(packet)});
    await run.send();
    assert.equal(run.calls.length, 1);
  }
});

test('preserves both failure reasons when non-stream recovery fails', async () => {
  const packet = 'data: {"choices":[{"delta":{"reasoning_content":"Черновик"},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n';
  const run = harness({fetch:async (_, __, count) => new Response(count === 1 ? packet : json(''))});
  await run.send();
  assert.equal(run.calls.length, 2);
  assert.match(run.answer().content, /пустой/i);
  assert.match(run.answer().content, /рассуждение/i);
});

test('checks recipient before recovery after clean thinking', async () => {
  const run = harness({fetch:async () => {
    run.setConnection({...settings, profileId:'different'});
    return new Response('data: {"choices":[{"delta":{"reasoning_content":"Черновик"},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n');
  }});
  await run.send();
  assert.equal(run.calls.length, 1);
  assert.match(run.answer().content, /Подключение изменилось/);
});

test('diagnoses reasoning exhaustion when no larger budget is available', async () => {
  const packet = 'data: {"choices":[{"delta":{"reasoning_content":"Черновик"},"finish_reason":"length"}]}\n\ndata: [DONE]\n\n';
  const run = harness({fetch:async () => new Response(packet)});
  await run.send();
  assert.equal(run.calls.length, 1);
  assert.match(run.answer().content, /лимит.*токен/i);
});

test('reprepares a bounded document request once after reasoning exhaustion', async () => {
  const preparations = [];
  const packet = 'data: {"choices":[{"delta":{"reasoning_content":"Черновик"},"finish_reason":"length"}]}\n\ndata: [DONE]\n\n';
  const run = harness({
    prepare: options => {
      preparations.push(options);
      return {messages, sources:[source], maxTokens:options.responseReserveRatio ? 1024 : 512};
    },
    fetch: async (_, __, count) => new Response(count === 1 ? packet : delta('Итог') + 'data: [DONE]'),
  });
  await run.send();
  assert.deepEqual(run.calls.map(call => [call.body.stream, call.body.max_tokens]), [[true,512],[true,1024]]);
  assert.equal(preparations[1].responseReserveRatio, 0.5);
  assert.equal(preparations[1].settings.maxTokens, 1024);
  assert.equal(run.answer().content, 'Итог');
});

test('does not retry exhausted reasoning after the connection changes', async () => {
  const run = harness({
    fetch: async () => {
      run.setConnection({...settings, profileId:'different'});
      return new Response('data: {"choices":[{"delta":{"reasoning_content":"Черновик"},"finish_reason":"length"}]}\n\ndata: [DONE]');
    },
  });
  await run.send();
  assert.equal(run.calls.length, 1);
  assert.match(run.answer().content, /Подключение изменилось/);
});

test('budget retry cannot trigger a third compatibility request', async () => {
  const packet = 'data: {"choices":[{"delta":{"reasoning_content":"Черновик"},"finish_reason":"length"}]}\n\ndata: [DONE]';
  const run = harness({
    prepare: options => ({messages, sources:[source], maxTokens:options.responseReserveRatio ? 1024 : 512}),
    fetch: async (_, __, count) => new Response(count === 1 ? packet : 'data: {broken}\n\ndata: [DONE]'),
  });
  await run.send();
  assert.equal(run.calls.length, 2);
  assert.equal(run.answer().role, 'error');
});

test('length after visible text does not retry', async () => {
  const run = harness({
    fetch: async () => new Response('data: {"choices":[{"delta":{"content":"Часть"},"finish_reason":"length"}]}\n\ndata: [DONE]'),
  });
  await run.send();
  assert.equal(run.calls.length, 1);
  assert.equal(run.answer().content, 'Часть');
});

test('accepts terminal message content after reasoning and split UTF-8 frames', async () => {
  const packet = 'data: {"choices":[{"delta":{"reasoning_content":"Черновик"}}]}\n\n'
    + 'data: {"choices":[{"message":{"content":[{"type":"text","text":"Готовый ответ"}]},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n';
  const bytes = encode(packet);
  const run = harness({fetch:async () => new Response(new ReadableStream({
    start(c) { for (const byte of bytes) c.enqueue(Uint8Array.of(byte)); c.close(); },
  }))});
  await run.send();
  assert.equal(run.calls.length, 1);
  assert.equal(run.answer().content, 'Готовый ответ');
});

test('no matches produce a local answer without a provider call', async () => {
  const run = harness({ prepare: () => ({message:'Ничего не найдено'}) });
  await run.send();
  assert.equal(run.calls.length, 0);
  assert.equal(run.answer().content, 'Ничего не найдено');
});

test('retains the existing research runner for an explicit research choice', async () => {
  const run = harness({ research:true });
  await run.send();
  assert.equal(run.calls.length, 0);
  assert.equal(run.answer().content, 'Research result');
  assert.equal(run.answer().documentResponse, true);
});

test('research requests forbid HTTP redirects with document evidence', async () => {
  const run = harness({
    research:true,
    researchRun: async ({request}) => ({
      text:await request({ messages, maxTokens:512, timeoutMs:1000 }),
    }),
    fetch: async () => new Response(json('Research result')),
  });
  await run.send();
  assert.equal(run.calls[0].redirect, 'error');
  assert.equal(run.answer().content, 'Research result');
});
