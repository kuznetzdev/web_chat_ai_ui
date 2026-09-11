import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import vm from 'node:vm';

const root = resolve(import.meta.dirname, '..');
const source = readFileSync(resolve(root, 'src/app_web_sources.js'), 'utf8');
const appStateSource = readFileSync(resolve(root, 'src/app_state.js'), 'utf8');
const appRequestsSource = readFileSync(resolve(root, 'src/app_requests.js'), 'utf8');

function createSandbox(fetchProjectJson) {
  const sandbox = {
    AbortController,
    DOMException,
    URL,
    console,
    nowIso: () => '2026-09-11T00:00:00.000Z',
    state: { currentChatId: '' },
    activeRequests: new Map(),
    fetchProjectJson,
    normalizeThrown: (error) => ({
      kind: error?.name === 'AbortError' ? 'abort' : 'http',
      message: error?.message || String(error),
    }),
  };
  sandbox.window = sandbox;
  sandbox.globalThis = sandbox;
  return vm.createContext(sandbox);
}

function loadWebSearchSandbox(fetchProjectJson) {
  const context = createSandbox(fetchProjectJson);
  vm.runInContext(source, context, { filename: 'src/app_web_sources.js' });
  return context;
}

function enabledSettings(overrides = {}) {
  return {
    operationMode: 'chat',
    webSearch: true,
    filesOnly: false,
    webSearchResultCount: 5,
    ...overrides,
  };
}

{
  let request = null;
  const context = loadWebSearchSandbox(async (_path, init) => {
    request = init;
    return { engine: 'duckduckgo-html', results: [] };
  });
  const lastUser = '\n  последний\t запрос   пользователя \n';
  const chat = {
    id: 'web-query-chat',
    messages: [
      { role: 'user', content: 'СТАРАЯ_РЕПЛИКА_НЕ_ДОЛЖНА_УЙТИ' },
      { role: 'assistant', content: 'ответ ассистента' },
      { role: 'user', content: lastUser },
    ],
  };

  context.state.currentChatId = chat.id;
  await context.prepareWebSearchSources(chat, enabledSettings({ systemPrompt: 'SYSTEM_PROMPT_НЕ_ДОЛЖЕН_УЙТИ' }));

  assert.equal(request.body.query, 'последний запрос пользователя');
  assert.equal(request.body.limit, 5);
  assert.equal(context.webSearchStatusSnapshot().status, 'no_results');
  assert.equal(context.webSearchStatusSnapshot().chatId, chat.id);
}

{
  let request = null;
  const context = loadWebSearchSandbox(async (_path, init) => {
    request = init;
    return { engine: 'duckduckgo-html', results: [] };
  });
  const longQuery = `\n  ${'длинный запрос '.repeat(600)}\n`;
  await context.prepareWebSearchSources({ id: 'web-long-query', messages: [{ role: 'user', content: longQuery }] }, enabledSettings());

  assert.equal(request.body.query, longQuery.replace(/\s+/g, ' ').trim().slice(0, 4000));
  assert.equal(request.body.query.length, 4000);
}

{
  const failure = new Error('DuckDuckGo недоступен');
  const context = loadWebSearchSandbox(async () => { throw failure; });
  const chat = { id: 'web-error-chat', messages: [{ role: 'user', content: 'проверочный запрос' }] };

  context.state.currentChatId = chat.id;
  await assert.rejects(
    context.prepareWebSearchSources(chat, enabledSettings()),
    /DuckDuckGo недоступен/,
  );
  const status = context.webSearchStatusSnapshot();
  assert.equal(status.status, 'error');
  assert.equal(status.chatId, chat.id);
}

{
  const context = loadWebSearchSandbox(async () => {
    throw new DOMException('Остановлено пользователем', 'AbortError');
  });
  context.state.currentChatId = 'web-abort-chat';

  await assert.rejects(
    context.prepareWebSearchSources({ id: 'web-abort-chat', messages: [{ role: 'user', content: 'остановить' }] }, enabledSettings()),
    (error) => error?.name === 'AbortError',
  );
  assert.notEqual(context.webSearchStatusSnapshot().status, 'error');
}

{
  const pending = new Map();
  const context = loadWebSearchSandbox((_path, init) => new Promise((resolve, reject) => {
    pending.set(init.body.query, { resolve, reject });
  }));
  const chatA = { id: 'web-concurrent-a', messages: [{ role: 'user', content: 'WEB-CONCURRENT-A' }] };
  const chatB = { id: 'web-concurrent-b', messages: [{ role: 'user', content: 'WEB-CONCURRENT-B' }] };

  context.state.currentChatId = chatA.id;
  const aRequest = context.prepareWebSearchSources(chatA, enabledSettings());
  assert.equal(context.webSearchStatusSnapshot().status, 'searching');

  context.state.currentChatId = chatB.id;
  const bRequest = context.prepareWebSearchSources(chatB, enabledSettings());
  pending.get('WEB-CONCURRENT-B').resolve({
    engine: 'duckduckgo-html',
    results: [{ title: 'B result', url: 'https://example.com/b', snippet: 'B snippet' }],
  });
  await bRequest;
  pending.get('WEB-CONCURRENT-A').reject(new Error('A provider failure'));
  await assert.rejects(aRequest, /A provider failure/);

  const aStatus = context.webSearchStatusSnapshot(chatA.id);
  const bStatus = context.webSearchStatusSnapshot(chatB.id);
  assert.equal(aStatus.status, 'error');
  assert.equal(aStatus.chatId, chatA.id);
  assert.equal(bStatus.status, 'ready');
  assert.equal(bStatus.chatId, chatB.id);
  assert.equal(context.webSearchStatusSnapshot().status, 'ready');
  assert.equal(context.webSearchStatusSnapshot().chatId, chatB.id);
  assert.equal(Object.hasOwn(context.state, 'webSearchStatus'), false);
}

{
  const context = loadWebSearchSandbox(async () => ({ engine: 'duckduckgo-html', results: [] }));
  const chat = { id: 'web-forget-chat', messages: [{ role: 'user', content: 'очистить статус' }] };

  context.state.currentChatId = chat.id;
  await context.prepareWebSearchSources(chat, enabledSettings());
  assert.equal(context.webSearchStatusSnapshot(chat.id).status, 'no_results');
  context.forgetWebSearchStatus(chat.id);
  assert.deepEqual(
    JSON.parse(JSON.stringify(context.webSearchStatusSnapshot(chat.id))),
    { status: 'idle', chatId: '', query: '', resultCount: 0, engine: '', warning: '', updatedAt: '' },
  );
}

for (const outcome of ['ready', 'error']) {
  const pending = new Map();
  const context = loadWebSearchSandbox((_path, init) => new Promise((resolve, reject) => {
    pending.set(init.body.query, { resolve, reject });
  }));
  const chat = { id: `web-delete-pending-${outcome}`, messages: [{ role: 'user', content: `WEB-DELETE-${outcome}` }] };
  context.state.currentChatId = chat.id;
  context.activeRequests.set(chat.id, { webSearchPrepared: false });
  const request = context.prepareWebSearchSources(chat, enabledSettings());

  context.forgetWebSearchStatus(chat.id);
  assert.equal(context.webSearchStatusSnapshot(chat.id).status, 'idle');
  if (outcome === 'ready') {
    pending.get(`WEB-DELETE-${outcome}`).resolve({
      engine: 'duckduckgo-html',
      results: [{ title: 'Late result', url: 'https://example.com/late', snippet: 'late result' }],
    });
    await request;
  } else {
    pending.get(`WEB-DELETE-${outcome}`).reject(new Error('Late provider failure'));
    await assert.rejects(request, /Late provider failure/);
  }

  assert.equal(context.webSearchStatusSnapshot(chat.id).status, 'idle');
  assert.equal(Object.hasOwn(context.state, 'webSearchStatus'), false);
}

for (const [outcome, deletedChat] of [
  ['disabled', { id: 'web-delete-pending-disabled', messages: [{ role: 'user', content: 'WEB-DELETE-DISABLED' }] }],
  ['empty', { id: 'web-delete-pending-empty', messages: [] }],
]) {
  const context = loadWebSearchSandbox(async () => ({
    engine: 'duckduckgo-html',
    results: [{ title: 'Late result', url: 'https://example.com/late', snippet: 'late result' }],
  }));
  context.state.currentChatId = deletedChat.id;
  context.activeRequests.set(deletedChat.id, { webSearchPrepared: false });
  context.forgetWebSearchStatus(deletedChat.id);

  await context.prepareWebSearchSources(
    deletedChat,
    outcome === 'disabled' ? enabledSettings({ webSearch: false }) : enabledSettings(),
  );
  assert.equal(context.webSearchStatusSnapshot(deletedChat.id).status, 'idle');

  await context.prepareWebSearchSources(
    { id: deletedChat.id, messages: [{ role: 'user', content: `WEB-LATE-${outcome}` }] },
    enabledSettings(),
  );
  assert.equal(context.webSearchStatusSnapshot(deletedChat.id).status, 'ready');
}

{
  const context = loadWebSearchSandbox(async () => ({ engine: 'duckduckgo-html', results: [] }));
  const chatId = 'web-delete-image-complete';
  context.state.currentChatId = chatId;
  context.activeRequests.set(chatId, { operationMode: 'image', webSearchPrepared: true });
  context.forgetWebSearchStatus(chatId);
  context.setWebSearchStatus(chatId, { status: 'searching', query: 'stale status', resultCount: 0, engine: '', warning: '' });
  assert.equal(context.webSearchStatusSnapshot(chatId).status, 'idle');

  context.releaseWebSearchStatusTombstone(chatId);
  context.setWebSearchStatus(chatId, { status: 'ready', query: 'legitimate late status', resultCount: 1, engine: 'web', warning: '' });
  assert.equal(context.webSearchStatusSnapshot(chatId).status, 'ready');
}

assert.match(
  appStateSource,
  /for\(const id of chatIds\)\{[\s\S]{0,220}forgetWebSearchStatus\(id\)/,
  'deleteChats must forget transient web-search status only for validated deleted chat ids',
);
assert.match(
  appRequestsSource,
  /function finishAssistantRequest\(chatId,requestId\)\{if\(isActiveRequest\(chatId,requestId\)\)\{activeRequests\.delete\(chatId\);if\(typeof releaseWebSearchStatusTombstone==='function'\)releaseWebSearchStatusTombstone\(chatId\)\}\}/,
  'finishing every active request must release a deleted chat tombstone',
);

console.log(JSON.stringify({
  ok: true,
  checks: [
    'last user query only',
    'query normalization and limit',
    'no results status scoped to chat',
    'provider errors propagate',
    'abort propagates without error status',
    'concurrent chat statuses stay isolated and transient',
    'deleted chat forgets only its transient web-search status',
    'deleted pending search cannot recreate transient status',
    'deleted pending search consumes tombstone after disabled or empty terminal state',
    'deleted non-web request releases its tombstone at request completion',
  ],
}, null, 2));
