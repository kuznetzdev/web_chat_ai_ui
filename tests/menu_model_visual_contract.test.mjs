import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const [html, css] = await Promise.all([
  readFile(new URL('../local_chat_ui.html', import.meta.url), 'utf8'),
  readFile(new URL('../src/styles.css', import.meta.url), 'utf8'),
]);

const popover = html.match(/<div class="composer-tools-popover" id="composerToolsPopover">([\s\S]*?)<\/div>\s*<\/details>/)?.[1] || '';
assert.ok(popover, 'composer tools popover must remain present');
const order = [
  'Режим',
  'Источники',
  'Локальные документы',
  'Агент текущего чата',
  'Контекст чата',
  'Контекст проекта',
].map((label) => popover.indexOf(label));
assert.ok(order.every((index) => index >= 0), `composer sections are incomplete: ${order}`);
assert.ok(order.every((index, i) => i === 0 || index > order[i - 1]), `composer sections must follow mode → sources → agent → context: ${order}`);
assert.doesNotMatch(popover, />Действия и файлы</, 'old source heading must not remain visible');
assert.match(popover, /id="chatUseProjectMemoryToggle"/);
assert.match(popover, /id="chatAgentSelect"/);
assert.match(popover, /id="operationChatRadio"/);
assert.match(popover, /id="fileSearchBtn"/);
assert.match(popover, /id="fileRegistryBtn"/);

assert.match(css, /#projectFilter[^}]*color-scheme:dark/);
assert.match(css, /#projectFilter[^}]*appearance:none/);
assert.match(css, /#projectFilter option[^}]*background/);
assert.match(css, /#projectFilter option[^}]*color/);
assert.match(css, /#projectFilter option:disabled[^}]*color/);
assert.match(css, /\.composer-tools-popover[^}]*overflow-x:hidden[^}]*overflow-y:auto/);
assert.match(css, /@media\(max-width:440px\)[\s\S]*?\.composer-tools-popover \.composer-mode-switch\{grid-template-columns:repeat\(3,minmax\(0,1fr\)\)/);
assert.match(css, /@media\(max-width:340px\)[\s\S]*?\.composer-tools-popover \.composer-mode-switch,[\s\S]*?grid-template-columns:1fr/);
assert.match(css, /\.composer-context-zone,.composer-context-zones \.project-context-toggle\{[^}]*border:0[^}]*background:transparent/);
assert.match(css, /@media\(min-width:861px\)[\s\S]*?\.top-model-picker[^}]*min-width:280px/);
assert.match(css, /\.top-model-results[^}]*width:min\(360px/);
assert.match(css, /@media\(min-width:761px\) and \(max-width:860px\)[\s\S]*?\.top-model-picker[^}]*max-width:420px/);
assert.match(css, /@media\(max-width:440px\)[\s\S]*?\.top-model-picker[^}]*min-width:270px/);

console.log('menu_model_visual_contract.test.mjs: ok');
