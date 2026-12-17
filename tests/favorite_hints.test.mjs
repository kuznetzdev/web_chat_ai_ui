import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import vm from 'node:vm';

const root = resolve(import.meta.dirname, '..');
const viewHelperSources = [
  'src/app_view_markdown_preview.js',
  'src/app_view_dialogs.js',
  'src/app_view_export_import.js',
  'src/app_view_scroll.js',
].map((file) => ({ file, source: readFileSync(resolve(root, file), 'utf8') }));
const appViewsJs = readFileSync(resolve(root, 'src/app_views.js'), 'utf8');

class FakeClassList {
  constructor(owner) {
    this.owner = owner;
    this.values = new Set();
  }

  add(...tokens) {
    tokens.filter(Boolean).forEach((token) => this.values.add(token));
    this.owner._className = [...this.values].join(' ');
  }

  remove(...tokens) {
    tokens.forEach((token) => this.values.delete(token));
    this.owner._className = [...this.values].join(' ');
  }

  contains(token) {
    return this.values.has(token);
  }

  toggle(token, force) {
    const shouldAdd = force === undefined ? !this.values.has(token) : Boolean(force);
    if (shouldAdd) this.add(token);
    else this.remove(token);
    return shouldAdd;
  }
}

class FakeElement {
  scrollTo({top}) { this.scrollTop = top; }

  constructor(tagName = 'div') {
    this.tagName = tagName.toUpperCase();
    this.children = [];
    this.dataset = {};
    this.attributes = new Map();
    this.parentElement = null;
    this.isConnected = true;
    this._className = '';
    this._innerHTML = '';
    this.classList = new FakeClassList(this);
    this.scrollHeight = 0;
    this.scrollTop = 0;
    this.clientHeight = 0;
  }

  set className(value) {
    this._className = String(value || '');
    this.classList.values = new Set(this._className.split(/\s+/).filter(Boolean));
  }

  get className() {
    return this._className;
  }

  set innerHTML(value) {
    this._innerHTML = String(value || '');
    this.children = [];
  }

  get innerHTML() {
    return this._innerHTML;
  }

  appendChild(child) {
    child.parentElement = this;
    child.isConnected = true;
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

  querySelectorAll(selector) {
    const result = [];
    const visit = (node) => {
      if (selector.startsWith('.') && node.classList.contains(selector.slice(1))) result.push(node);
      node.children.forEach(visit);
    };
    this.children.forEach(visit);
    return result;
  }

  querySelector(selector) {
    return this.querySelectorAll(selector)[0] || null;
  }
}

function createDocument() {
  const elements = new Map();
  return {
    elements,
    createElement: (tagName) => new FakeElement(tagName),
    getElementById: (id) => {
      if (!elements.has(id)) elements.set(id, new FakeElement('div'));
      return elements.get(id);
    },
    addEventListener() {},
    querySelectorAll: () => [],
  };
}

const document = createDocument();
const chat = {
  id: 'chat-1',
  messages: [],
  favoriteCount: 1,
  compact: { summary: '', warning: '' },
};
const context = {
  console,
  document,
  window: { LocalChatAI: {} },
  Element: FakeElement,
  HTMLElement: FakeElement,
  CSS: { escape: (value) => String(value) },
  setTimeout,
  clearTimeout,
  requestAnimationFrame: (callback) => callback(),
  state: {
    currentChatId: chat.id,
    chats: [chat],
    favoriteHintsHidden: false,
  },
  dom: {},
  $: (id) => document.getElementById(id),
  escapeHtml: (value) => String(value),
  renderMarkdown: (value) => String(value),
  getCurrentChat: () => chat,
  downloadText: () => {},
  safeFilename: (value) => String(value || 'chat'),
  nowIso: () => '2026-05-21T00:00:00.000Z',
  APP_VERSION: '0.21.6',
  sanitizeSettingsForStorage: (value) => value || {},
  readSettingsSnapshot: () => ({}),
  requestModelAvailability: async (_modelId, _settings, _operation, _options = {}) => ({ status: 'ok' }),
  clone: (value) => JSON.parse(JSON.stringify(value)),
  toast: () => {},
  uid: (prefix) => `${prefix}_test`,
  DEFAULT_SETTINGS: {},
  normalizeChatDraft: (value) => value || {},
  rebuildChatSearchText: () => {},
  saveDraft: () => {},
  applySettings: () => {},
  restoreDraft: () => {},
  renderAll: () => {},
  persistChat: () => Promise.resolve(),
  projectName: () => 'Проект',
  bytesToHuman: (value) => `${value} B`,
  getChatFavoriteCount: () => 1,
  getCompactStatus: () => null,
  persistMeta: () => Promise.resolve(),
  scrollToBottom: () => {},
};

vm.createContext(context);
for (const { file, source } of viewHelperSources) {
  new vm.Script(source, { filename: file }).runInContext(context);
}
new vm.Script(`${appViewsJs}
globalThis.__favoriteHintsTestApi = {
  collectDom,
  collectProjectFilesDom,
  hideFavoriteHints,
  renderMessages,
  isFavoriteHintsHidden,
};`, {
  filename: 'src/app_views.js',
}).runInContext(context);

const api = context.__favoriteHintsTestApi;

api.collectDom();
assert.equal(context.dom.favoriteHelpDismissBtn, document.getElementById('favoriteHelpDismissBtn'));

context.dom.favoriteHelpDismissBtn = null;
api.collectProjectFilesDom();
assert.equal(context.dom.favoriteHelpDismissBtn, null, 'project files DOM registry must not collect favorite hint controls');

api.collectDom();
api.renderMessages();
assert.equal(context.dom.messageList.querySelectorAll('.favorite-chat-hint').length, 1);

api.hideFavoriteHints();
assert.equal(api.isFavoriteHintsHidden(), true);
assert.equal(context.state.favoriteHintsHidden, true);
assert.equal(context.dom.favoriteHelpText.classList.contains('hidden'), true);
assert.equal(context.dom.favoriteHelpDismissBtn.classList.contains('hidden'), true);
assert.equal(context.dom.favoriteHelpDismissBtn.getAttribute('aria-hidden'), 'true');
assert.equal(context.dom.messageList.querySelectorAll('.favorite-chat-hint').length, 0);

console.log(JSON.stringify({
  ok: true,
  checks: [
    'favoriteHelpDismissBtn collected by collectDom',
    'favoriteHelpDismissBtn absent from collectProjectFilesDom',
    'hideFavoriteHints updates state, static help controls, and rendered chat hint',
  ],
}, null, 2));
