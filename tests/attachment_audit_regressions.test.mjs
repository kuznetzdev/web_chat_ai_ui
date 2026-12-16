import assert from 'node:assert/strict';
import { createHash, webcrypto } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';

const filesSource = await readFile(new URL('../src/app_files.js', import.meta.url), 'utf8');
const viewsSource = await readFile(new URL('../src/app_views.js', import.meta.url), 'utf8');
const stylesSource = await readFile(new URL('../src/styles.css', import.meta.url), 'utf8');
async function waitFor(predicate){for(let attempt=0;attempt<8;attempt+=1){if(predicate())return;await Promise.resolve()}assert.fail('expected queued import to begin')}
const chatA = { id: 'chat-a', projectId: 'project-a', messages: [{ id: 'message-a', role: 'user', content: 'sent message', attachments: [] }] };
const chatB = { id: 'chat-b', projectId: 'project-b', messages: [] };
const drafts = new Map();
let nextId = 0;
const state = {
  chats: [chatA, chatB],
  currentChatId: chatA.id,
  activeProjectId: chatA.projectId,
  pendingFiles: [],
  fileRegistry: [],
  storage: { enabled: false },
  operationMode: 'chat',
  editMode: { active: false, messageId: null, originalContent: '', turnId: null, originalFiles: [], chatId: null },
};
const dom = {
  messageInput: { value: '', focus() {} },
  editBanner: { classList: { add() {}, remove() {} } },
  pendingFiles: { innerHTML: '', appendChild() {} },
};
const context = vm.createContext({
  console,
  state,
  dom,
  MAX_FILES: 15,
  MAX_FILE_CHARS: 160000,
  MAX_TOTAL_FILE_CHARS: 520000,
  TextEncoder,
  crypto: webcrypto,
  window: { LocalChatAI: { constants: {} } },
  uid: (prefix) => `${prefix}-${++nextId}`,
  nowIso: () => '2026-09-16T00:00:00.000Z',
  getChat: (id) => state.chats.find((chat) => chat.id === id) || null,
  getCurrentChat: () => state.chats.find((chat) => chat.id === state.currentChatId) || null,
  getOperationMode: () => state.operationMode,
  setOperationMode: (mode) => { state.operationMode = mode; },
  clone: (value) => JSON.parse(JSON.stringify(value)),
  resolveAttachmentSnapshot: (file) => file,
  cloneAttachments: (files) => JSON.parse(JSON.stringify(files || [])),
  emptyEditMode: () => ({ active: false, messageId: null, originalContent: '', turnId: null, originalFiles: [], chatId: null }),
  findMessageInChats: (id) => {
    for (const chat of state.chats) {
      const index = chat.messages.findIndex((message) => message.id === id && message.role === 'user');
      if (index >= 0) return { chat, index };
    }
    return null;
  },
  isBusy: () => false,
  isNonChatTurnMessage: () => false,
  explainNonChatResend: () => {},
  setCurrentChat: (id) => { state.currentChatId = id; },
  autoResizeComposer: () => {},
  updateSendAvailability: () => {},
  updatePayloadIndicator: () => {},
  renderPendingFiles: () => {},
  renderFileRegistry: () => {},
  setMessageInputValue: (value) => { dom.messageInput.value = value; },
  toast: () => {},
  saveDraft: (chatId) => {
    drafts.set(chatId, {
      text: dom.messageInput.value,
      pendingFiles: JSON.parse(JSON.stringify(state.pendingFiles)),
      operationMode: state.operationMode,
    });
  },
  escapeHtml: (value) => String(value),
  bytesToHuman: () => '',
  approxTokens: () => 0,
  idbPutFile: async () => {},
  idbDeleteFile: async () => {},
});

new vm.Script(filesSource, { filename: 'src/app_files.js' }).runInContext(context);
const editSource = viewsSource.slice(
  viewsSource.indexOf('function editUserMessage('),
  viewsSource.indexOf('async function saveAndResend(', viewsSource.indexOf('function editUserMessage(')),
);
new vm.Script(editSource, { filename: 'src/app_views.js#edit-cancel' }).runInContext(context);

const longPrefix = 'start-' + 'x'.repeat(5000);
const longSuffix = 'y'.repeat(5000) + '-end';
const textA = { name: 'same.txt', type: 'text/plain', size: 10020, mediaKind: 'text', sourceFingerprint: 'sha256:text-a', text: `${longPrefix}A${longSuffix}` };
const textB = { ...textA, sourceFingerprint: 'sha256:text-b', text: `${longPrefix}B${longSuffix}` };
const imageA = {
  name: 'same.png', type: 'image/png', size: 64, mediaKind: 'image', text: '',
  sourceFingerprint: 'sha256:image-a', image: { originalMime: 'image/png', originalBytes: 64, width: 1, height: 1, sendBytes: 64, dataUrl: 'data:image/png;base64,AAAA', previewUrl: 'data:image/png;base64,AAAA' },
};
const imageB = { ...imageA, sourceFingerprint: 'sha256:image-b', image: { ...imageA.image, dataUrl: 'data:image/png;base64,BBBB', previewUrl: 'data:image/png;base64,BBBB' } };

const importedBytes = new TextEncoder().encode('hello');
const imported = await context.parseFile({ name: 'imported.txt', type: 'text/plain', size: importedBytes.length, text: async () => 'hello', arrayBuffer: async () => importedBytes.buffer }, 0);
assert.equal(imported.sourceFingerprint, 'sha256:2cf24dba5fb0a30e26e83b2ac5b9e29e1b161e5c1fa7425e73043362938b9824', 'a full import must retain the SHA-256 digest of its original bytes');
assert.match(filesSource, /crypto\.subtle\.digest\('SHA-256'/, 'full imports must use browser Web Crypto SHA-256');
assert.doesNotMatch(filesSource, /sha256Bytes/, 'imports must not keep a handwritten SHA-256 implementation');
await context.addFilesToRegistry([textA, textB, imageA, imageB]);
assert.equal(state.fileRegistry.length, 4, 'different full contents must never reuse an older registry record');
await context.addFilesToRegistry([textA]);
assert.equal(state.fileRegistry.length, 4, 'the exact same content may reuse its registry record');
const legacy = { name: 'legacy.txt', type: 'text/plain', size: 6, mediaKind: 'text', text: 'legacy' };
await context.addFilesToRegistry([legacy, legacy]);
assert.equal(state.fileRegistry.length, 6, 'legacy weak fingerprints must not deduplicate new or legacy registry records');

let releaseParse;
context.parseFile = () => new Promise((resolve) => { releaseParse = resolve; });
state.fileRegistry = [];
state.pendingFiles = [];
state.currentChatId = chatA.id;
const lateImport = context.addFiles([{ name: 'late.txt', type: 'text/plain', size: 4 }]);
await waitFor(() => typeof releaseParse === 'function');
state.currentChatId = chatB.id;
releaseParse({ name: 'late.txt', type: 'text/plain', size: 4, text: 'late', mediaKind: 'text' });
await lateImport;
assert.equal(state.pendingFiles.length, 0, 'a completed import must not attach to the chat selected after parsing began');
assert.equal(state.fileRegistry.length, 0, 'a stale import must not save a registry record under the wrong chat context');

let releaseDeletedParse;
context.parseFile = () => new Promise((resolve) => { releaseDeletedParse = resolve; });
state.currentChatId = chatA.id;
const deletedChatImport = context.addFiles([{ name: 'deleted.txt', type: 'text/plain', size: 7 }]);
await waitFor(() => typeof releaseDeletedParse === 'function');
state.chats = [chatB];
state.currentChatId = chatB.id;
releaseDeletedParse({ name: 'deleted.txt', type: 'text/plain', size: 7, text: 'deleted', mediaKind: 'text' });
await deletedChatImport;
assert.equal(state.pendingFiles.length, 0, 'a completed import must not survive deletion of its owner chat');
assert.equal(state.fileRegistry.length, 0, 'a deleted owner chat must not receive or leak a late registry record');

let releasePersistence;
const deletedRegistryIds = [];
context.parseFile = async () => ({ name: 'persisted.txt', type: 'text/plain', size: 9, text: 'persisted', mediaKind: 'text', sourceFingerprint: 'sha256:persisted' });
context.idbPutFile = () => new Promise((resolve) => { releasePersistence = resolve; });
context.idbDeleteFile = async (id) => { deletedRegistryIds.push(id); };
state.chats = [chatA, chatB];
state.currentChatId = chatA.id;
state.pendingFiles = [];
state.fileRegistry = [];
state.storage.enabled = true;
const persistenceRace = context.addFiles([{ name: 'persisted.txt', type: 'text/plain', size: 9 }]);
await waitFor(() => typeof releasePersistence === 'function');
state.chats = [chatB];
state.currentChatId = chatB.id;
releasePersistence();
await persistenceRace;
assert.equal(state.fileRegistry.length, 0, 'a deleted owner during persistence must not leave a registry record');
assert.equal(deletedRegistryIds.length, 1, 'a persisted orphan must be removed after its owner disappears');
state.storage.enabled = false;
context.idbPutFile = async () => {};

state.chats = [chatA, chatB];
state.currentChatId = chatA.id;
state.pendingFiles = [];
state.fileRegistry = [];
context.parseFile = (file) => Promise.resolve({ name: file.name, type: file.type, size: file.size, text: 'x'.repeat(160000), mediaKind: 'text', sourceFingerprint: `sha256:${file.name}` });
await Promise.all(['one.txt', 'two.txt', 'three.txt', 'four.txt'].map((name) => context.addFiles([{ name, type: 'text/plain', size: 160000 }])));
assert.equal(state.pendingFiles.reduce((sum, file) => sum + file.text.length, 0), 520000, 'serialized imports must enforce the total extracted-text limit at commit time');
assert.equal(state.pendingFiles.at(-1).truncated, true, 'the import crossing the total extracted-text limit must be marked truncated');

const parseReleases = [];
context.parseFile = (file) => new Promise((resolve) => { parseReleases.push(() => resolve({ name: file.name, type: file.type, size: file.size, text: file.name, mediaKind: 'text' })); });
state.chats = [chatA, chatB];
state.currentChatId = chatA.id;
state.pendingFiles = Array.from({ length: 14 }, (_, index) => ({ id: `existing-${index}`, fileId: `existing-${index}`, text: '' }));
const firstParallelImport = context.addFiles([{ name: 'one.txt', type: 'text/plain', size: 1 }]);
const secondParallelImport = context.addFiles([{ name: 'two.txt', type: 'text/plain', size: 1 }]);
await waitFor(() => parseReleases.length === 1);
assert.equal(parseReleases.length, 1, 'the second import must not parse a slot already reserved by the first import');
parseReleases[0]();
await Promise.all([firstParallelImport, secondParallelImport]);
assert.equal(state.pendingFiles.length, 15, 'parallel imports must never exceed MAX_FILES');

state.currentChatId = chatA.id;
state.operationMode = 'image';
state.pendingFiles = [{ id: 'draft-file', name: 'draft.txt', text: 'unsent attachment' }];
dom.messageInput.value = 'unsent draft';
context.editUserMessage('message-a');
context.cancelEdit();
assert.equal(dom.messageInput.value, 'unsent draft', 'cancel must restore the pre-edit composer text');
assert.deepEqual(state.pendingFiles.map(({ id, name, text }) => ({ id, name, text })), [{ id: 'draft-file', name: 'draft.txt', text: 'unsent attachment' }], 'cancel must restore the pre-edit attachment queue');
assert.equal(state.operationMode, 'image', 'cancel must restore the pre-edit composer mode');

assert.match(viewsSource, /Текст сокращен/, 'pending preview must expose a compact truncation status');
assert.match(viewsSource, /aria-label="Текст сокращен: извлеченный текст ограничен лимитом обработки./, 'truncation status must have an accessible processing detail');
assert.match(stylesSource, /\.pending-file-tile \.pending-file-truncated\{[^}]*max-width:48px[^}]*font-size:8px/, 'truncation badge styling must remain scoped to the fixed pending tile');
assert.match(filesSource, /LocalChatAI\.docPdf\.extractPages\(file\)/, 'regular PDF attachments reuse the local parser');
assert.doesNotMatch(filesSource, /https?:[^'"\s]+pdf\.js/, 'PDF attachments must not load a CDN parser');
for (const [file, expected] of [
  ['pdf.min.mjs', '3a88402882cfa3e7e72c2c9b5149f52f0f88baf1c5b62aa11a41abdbc2072440'],
  ['pdf.worker.min.mjs', '1e64c8240e54735ec5913b37acd5134747799cb8c6bb3777c70adbc01232d2aa'],
]) {
  const bytes = await readFile(new URL(`../assets/vendor/pdfjs/build/${file}`, import.meta.url));
  assert.equal(createHash('sha256').update(bytes).digest('hex'), expected, `${file} must match the pinned PDF.js release`);
}

console.log('attachment audit regressions: PASS');
