import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import vm from 'node:vm';

const root = resolve(import.meta.dirname, '..');
const html = readFileSync(resolve(root, 'local_chat_ui.html'), 'utf8');
const appViewsSource = readFileSync(resolve(root, 'src/app_views.js'), 'utf8');

function externalScriptSources() {
  return [...html.matchAll(/<script\s+[^>]*src="([^"]+)"[^>]*>\s*<\/script>/g)]
    .map((match) => match[1].split(/[?#]/, 1)[0]);
}

class FakeClassList {
  constructor() {
    this.values = new Set();
  }

  toggle(name, force) {
    if (force === true) this.values.add(name);
    else if (force === false) this.values.delete(name);
    else if (this.values.has(name)) this.values.delete(name);
    else this.values.add(name);
  }

  add(name) {
    this.values.add(name);
  }

  remove(name) {
    this.values.delete(name);
  }

  contains(name) {
    return this.values.has(name);
  }
}

class FakeElement {
  constructor(tagName = 'div') {
    this.tagName = tagName.toUpperCase();
    this.children = [];
    this.dataset = {};
    this.classList = new FakeClassList();
    this.style = {};
    this.attributes = new Map();
    this._innerHTML = '';
    this._textContent = '';
    this.value = '';
    this.disabled = false;
  }

  appendChild(child) {
    this.children.push(child);
    return child;
  }

  setAttribute(name, value) {
    this.attributes.set(name, String(value));
  }

  getAttribute(name) {
    return this.attributes.get(name) ?? null;
  }

  addEventListener() {}

  querySelectorAll() {
    return [];
  }

  querySelector() {
    return null;
  }

  get innerHTML() {
    return this._innerHTML;
  }

  set innerHTML(value) {
    this._innerHTML = String(value);
    this.children = [];
  }

  get textContent() {
    return this._textContent;
  }

  set textContent(value) {
    this._textContent = String(value);
  }
}

function loadApp() {
  const window = {
    LocalChatAI: {},
    addEventListener() {},
    visualViewport: { offsetLeft: 0, offsetTop: 0, width: 1200, height: 800 },
  };
  const document = {
    body: new FakeElement('body'),
    activeElement: null,
    createElement(tagName) {
      return new FakeElement(tagName);
    },
    getElementById() {
      return null;
    },
    addEventListener() {},
    querySelectorAll() {
      return [];
    },
  };
  const context = vm.createContext({
    window,
    document,
    console,
    Blob,
    AbortController,
    TextDecoder,
    TextEncoder,
    setTimeout,
    clearTimeout,
    requestAnimationFrame(callback) {
      return setTimeout(callback, 0);
    },
    cancelAnimationFrame(handle) {
      clearTimeout(handle);
    },
    matchMedia() {
      return { matches: false };
    },
    navigator: { clipboard: null },
    CSS: { escape(value) { return String(value); } },
    Element: FakeElement,
    HTMLElement: FakeElement,
    performance: { now() { return Date.now(); } },
  });

  for (const file of externalScriptSources()) {
    new vm.Script(readFileSync(resolve(root, file), 'utf8'), { filename: file }).runInContext(context);
  }

  return context;
}

function makeChat(overrides = {}) {
  return {
    id: overrides.id || 'chat_1',
    title: overrides.title || 'Поиск контракта',
    projectId: overrides.projectId || 'docs',
    pinned: false,
    createdAt: '2026-05-19T10:00:00.000Z',
    updatedAt: '2026-05-19T10:00:00.000Z',
    messages: overrides.messages || [
      {
        id: 'msg_1',
        role: 'user',
        content: 'Найди условия оплаты',
        attachments: [
          {
            id: 'file_1',
            name: 'contract.txt',
            sourceId: 'F1',
            text: 'Поставка оплачивается после приемки',
          },
        ],
        createdAt: '2026-05-19T10:00:00.000Z',
        status: 'complete',
      },
      {
        id: 'msg_2',
        role: 'assistant',
        content: 'Краткий вывод по договору',
        attachments: [],
        createdAt: '2026-05-19T10:01:00.000Z',
        status: 'complete',
      },
    ],
    compact: { summary: '', throughMessageId: null, updatedAt: null, sourceCount: 0 },
    ...overrides,
  };
}

function setupList(context, chats) {
  const app = context.window.LocalChatAI.app;
  app.dom.chatSearch = new FakeElement('input');
  app.dom.chatList = new FakeElement('div');
  app.dom.currentChatTitle = new FakeElement('div');
  app.state.projects = [
    { id: 'inbox', name: 'Общее' },
    { id: 'docs', name: 'Документы' },
    { id: 'code', name: 'Код' },
  ];
  app.state.chats = chats;
  app.state.currentChatId = chats[0]?.id || null;
  app.state.projectFilterId = 'all';
  app.state.favoriteOnly = false;
  return app;
}

function renderedRows(app) {
  return app.dom.chatList.children.filter((child) => child.className?.includes('chat-row'));
}

function renderSearch(app, query) {
  app.dom.chatSearch.value = query;
  app.renderChatList();
  return renderedRows(app);
}

const context = loadApp();
const app = setupList(context, [makeChat()]);
const chat = app.state.chats[0];

app.state.globalSystemPrompt = 'Global default prompt for new chats';
app.state.globalSystemPromptEnabled = true;
assert.equal(typeof app.createEmptyChat, 'function', 'createEmptyChat must remain available for state-level tests');
const defaultChat = app.createEmptyChat('Tagged default chat');
assert.equal(Array.isArray(defaultChat.tags), true, 'new chats must start with a tags array');
assert.equal(defaultChat.tags.length, 0, 'new chats must start with an empty tags array');
assert.equal(defaultChat.settings.systemPrompt, 'Global default prompt for new chats', 'new chats must use enabled global system prompt by default');
app.state.activeProjectId = 'docs';
app.state.projectFilterId = 'code';
const filteredProjectChat = app.createEmptyChat('Filtered project chat');
assert.equal(filteredProjectChat.projectId, 'code', 'new chats must be created in the currently selected project filter');
app.state.projectFilterId = 'all';

assert.equal(typeof app.setChatTags, 'function', 'setChatTags must be exported for UI and tests');
app.setChatTags(chat.id, ['Договор', 'важное', 'Договор', '  ', 'finance']);
assert.equal(JSON.stringify(chat.tags), JSON.stringify(['Договор', 'важное', 'finance']), 'setChatTags must normalize, trim and deduplicate tags');
assert.equal(renderSearch(app, 'finance').length, 1, 'chat search must include tags');
assert.equal(chat.searchTextDirty, false, 'tag search should rebuild cache on demand during render');

assert.equal(renderSearch(app, 'контракта').length, 1, 'поиск должен находить название чата');
assert.equal(renderSearch(app, 'документы').length, 1, 'поиск должен находить название проекта');
assert.equal(renderSearch(app, 'условия оплаты').length, 1, 'поиск должен находить текст сообщения');
assert.equal(renderSearch(app, 'contract').length, 1, 'поиск должен находить имя вложения');
assert.equal(renderSearch(app, 'F1').length, 1, 'поиск должен находить sourceId вложения');
assert.equal(renderSearch(app, 'приемки').length, 1, 'поиск должен находить текст вложения');
assert.equal(typeof chat.searchText, 'string', 'первый рендер должен построить searchText-кэш');
assert.equal(chat.favoriteCount, 0, 'пересборка searchText должна сохранять счетчик избранного');

const unsafeBase64Tail = 'A'.repeat(6000);
const unsafeDataImage = `data:image/png;base64,${unsafeBase64Tail}`;
const unsafeChat = makeChat({
  id: 'chat_unsafe',
  title: 'Безопасный индекс',
  messages: [
    {
      id: 'msg_unsafe',
      role: 'user',
      content: `Нужно найти обычный фрагмент ![scan](${unsafeDataImage})`,
      attachments: [
        {
          id: 'file_unsafe',
          name: 'scan-notes.md',
          sourceId: 'IMG1',
          text: `Обычный текст файла ${unsafeDataImage} ${'B'.repeat(40000)}`,
        },
      ],
      createdAt: '2026-05-19T10:02:00.000Z',
      status: 'complete',
    },
  ],
});
app.rebuildChatSearchText(unsafeChat);
assert.equal(unsafeChat.searchText.includes('data:image'), false, 'searchText не должен сохранять data:image');
assert.equal(unsafeChat.searchText.includes(unsafeBase64Tail.toLowerCase().slice(0, 512)), false, 'searchText не должен сохранять длинный base64-подобный хвост');
assert.ok(unsafeChat.searchText.length <= 12000, `searchText должен иметь разумный предел размера, получено ${unsafeChat.searchText.length}`);
app.state.chats = [unsafeChat];
app.state.currentChatId = unsafeChat.id;
assert.equal(renderSearch(app, 'обычный фрагмент').length, 1, 'очистка searchText должна сохранять обычный текст сообщения');
assert.equal(renderSearch(app, 'scan-notes').length, 1, 'очистка searchText должна сохранять имя вложения');
assert.equal(renderSearch(app, 'IMG1').length, 1, 'очистка searchText должна сохранять sourceId вложения');
app.state.chats = [chat];
app.state.currentChatId = chat.id;

const lateNeedleChat = makeChat({
  id: 'chat_late_needle',
  title: 'Поздний термин',
  messages: [
    {
      id: 'msg_late_needle',
      role: 'user',
      content: 'Проверь длинное вложение',
      attachments: [
        {
          id: 'file_late_needle',
          name: 'long-notes.txt',
          sourceId: 'LONG1',
          text: `${'x '.repeat(1200)}late-needle`,
        },
      ],
      createdAt: '2026-05-19T10:03:00.000Z',
      status: 'complete',
    },
  ],
});
app.rebuildChatSearchText(lateNeedleChat);
app.state.chats = [lateNeedleChat];
app.state.currentChatId = lateNeedleChat.id;
assert.equal(renderSearch(app, 'late-needle').length, 1, 'длинное вложение должно находиться по позднему полезному термину');
assert.ok(lateNeedleChat.searchText.length <= 12000, `searchText длинного вложения должен оставаться ограниченным, получено ${lateNeedleChat.searchText.length}`);
app.state.chats = [chat];
app.state.currentChatId = chat.id;

const uniqueLateNeedleChat = makeChat({
  id: 'chat_unique_late_needle',
  title: 'Хвост длинного файла',
  messages: [
    {
      id: 'msg_unique_late_needle',
      role: 'user',
      content: 'Проверь длинный список разных слов',
      attachments: [
        {
          id: 'file_unique_late_needle',
          name: 'unique-long-notes.txt',
          sourceId: 'UNIQUE_LONG1',
          text: `${Array.from({ length: 2500 }, (_, i) => `word${i}`).join(' ')} tail-needle`,
        },
      ],
      createdAt: '2026-05-19T10:04:00.000Z',
      status: 'complete',
    },
  ],
});
app.rebuildChatSearchText(uniqueLateNeedleChat);
app.state.chats = [uniqueLateNeedleChat];
app.state.currentChatId = uniqueLateNeedleChat.id;
assert.equal(renderSearch(app, 'tail-needle').length, 1, 'длинное вложение с большим количеством разных слов должно находиться по хвостовому термину');
assert.ok(uniqueLateNeedleChat.searchText.length <= 12000, `searchText для многих разных слов должен оставаться ограниченным, получено ${uniqueLateNeedleChat.searchText.length}`);
app.state.chats = [chat];
app.state.currentChatId = chat.id;

let lateAttachmentRead = false;
const attachment = chat.messages[0].attachments[0];
Object.defineProperty(attachment, 'text', {
  configurable: true,
  get() {
    lateAttachmentRead = true;
    throw new Error('горячий поиск повторно прочитал текст вложения');
  },
});
assert.equal(renderSearch(app, 'приемки').length, 1, 'горячий поиск должен использовать готовый индекс');
assert.equal(lateAttachmentRead, false, 'горячий поиск не должен обходить тексты вложений');

Object.defineProperty(attachment, 'text', { configurable: true, value: 'Новый пункт о штрафах' });
chat.title = 'Архивный договор';
chat.projectId = 'code';
chat.messages[0].content = 'Проверь условия штрафов';
app.markChatSearchDirty(chat);

assert.equal(renderSearch(app, 'контракта').length, 0, 'после изменения названия старый индекс должен исчезнуть');
assert.equal(renderSearch(app, 'архивный').length, 1, 'кэш должен обновиться после изменения названия');
assert.equal(renderSearch(app, 'код').length, 1, 'кэш должен обновиться после изменения projectId');
assert.equal(renderSearch(app, 'штрафов').length, 1, 'кэш должен обновиться после изменения сообщения и вложения');

app.state.favoriteOnly = true;
assert.equal(renderSearch(app, '').length, 0, 'фильтр избранного должен скрывать чат без избранных сообщений');
chat.messages[1].favorite = true;
app.markChatSearchDirty(chat);
assert.equal(renderSearch(app, '').length, 1, 'фильтр избранного должен показывать чат с избранным сообщением');
assert.equal(chat.favoriteCount, 1, 'грязный searchText должен пересчитать счетчик избранного при следующем чтении кэша');
assert.equal(chat.searchText.includes('favorite'), false, 'текстовый индекс не должен содержать английский маркер избранного');

assert.match(
  appViewsSource,
  /data-compare-pick[\s\S]*c\.messages\.push\([\s\S]*markChatSearchDirty\(c\)[\s\S]*schedulePersist\(c\.id\)/,
  'compare-pick должен помечать searchText грязным после добавления ответа в чат',
);

console.log(JSON.stringify({ ok: true, checks: ['chat search cache', 'search fields', 'unsafe data stripping', 'favorite count cache', 'compare pick invalidation', 'cache invalidation'] }, null, 2));
