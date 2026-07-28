import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import vm from 'node:vm';

const root = resolve(import.meta.dirname, '..');
const source = readFileSync(resolve(root, 'src', 'app_view_export_import.js'), 'utf8');
const window = { LocalChatAI: {} };
const context = vm.createContext({ window, console, setTimeout, clearTimeout });
new vm.Script(source).runInContext(context);

const downloads = [];
const chat = { id: 'export-guard-chat', title: 'Repeated export', messages: [] };
const controller = window.LocalChatAI.viewExportImport.createExportImportController({
  getCurrentChat: () => chat,
  downloadText: (...args) => downloads.push(args),
  safeFilename: (value) => value,
  nowIso: () => new Date().toISOString(),
  appVersion: '0.19.1',
  sanitizeSettingsForStorage: (value) => value,
  readSettingsSnapshot: () => ({ apiKey: '' }),
  clone: structuredClone,
  toast: () => {},
  projectName: () => 'Без проекта',
  bytesToHuman: (value) => String(value),
});

await controller.exportCurrentChat();
await controller.exportCurrentChat();
controller.exportCurrentChatMarkdown();
controller.exportCurrentChatMarkdown();
assert.deepEqual(
  downloads.map(([filename]) => filename),
  ['Repeated export.json', 'Repeated export.md'],
  'each {chatId, format} must create at most one download inside the cooldown',
);
assert.equal(downloads[0][2], 'application/json;charset=utf-8');
assert.match(downloads[1][1], /^# Repeated export\n\n- Проект: Без проекта\n- Экспорт: .+\n- Сообщений: 0\n$/);
assert.equal(downloads[1][2], 'text/markdown;charset=utf-8');

await new Promise((resolve) => setTimeout(resolve, 1600));
await controller.exportCurrentChat();
controller.exportCurrentChatMarkdown();
assert.deepEqual(
  downloads.map(([filename]) => filename),
  ['Repeated export.json', 'Repeated export.md', 'Repeated export.json', 'Repeated export.md'],
  'both formats must become available again after the cooldown',
);

console.log('export download guard: PASS');
