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
const controller = window.LocalChatAI.viewExportImport.createExportImportController({
  getCurrentChat: () => ({ title: 'Repeated export', messages: [] }),
  downloadText: (...args) => downloads.push(args),
  safeFilename: (value) => value,
  nowIso: () => new Date().toISOString(),
  appVersion: '0.19.1',
  sanitizeSettingsForStorage: (value) => value,
  readSettingsSnapshot: () => ({ apiKey: '' }),
  clone: structuredClone,
  toast: () => {},
});

await controller.exportCurrentChat();
await controller.exportCurrentChat();
assert.equal(downloads.length, 1, 'repeated export calls must not create duplicate downloads');

await new Promise((resolve) => setTimeout(resolve, 1600));
await controller.exportCurrentChat();
assert.equal(downloads.length, 2, 'a later deliberate export must remain available');

console.log('export download guard: PASS');
