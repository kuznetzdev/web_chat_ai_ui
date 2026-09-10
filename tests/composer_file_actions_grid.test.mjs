import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const html = fs.readFileSync(path.join(root, 'local_chat_ui.html'), 'utf8');
const css = fs.readFileSync(path.join(root, 'src', 'styles.css'), 'utf8');

const hiddenCode = html.match(/id="projectFilesToggleBtn"[^>]*>/u)?.[0] ?? '';
assert.match(hiddenCode, /aria-hidden="true"/u, 'Код должен оставаться скрытым');
assert.match(hiddenCode, /tabindex="-1"/u, 'скрытый Код не должен попадать в Tab-порядок');

assert.match(
  css,
  /\.composer-tools-popover \.composer-file-actions\{[^}]*display:grid;grid-template-columns:repeat\(2,minmax\(0,1fr\)\)/u,
  'две видимые file-actions должны занимать две равные колонки на desktop/tablet',
);
assert.match(
  css,
  /\.composer-tools-popover \.composer-mode-switch\{[^}]*grid-template-columns:repeat\(3,minmax\(0,1fr\)\)/u,
  'сетка режимов должна остаться трёхколоночной',
);
assert.match(
  css,
  /@media\(max-width:440px\)[\s\S]*?\.composer-tools-popover \.composer-file-actions\{grid-template-columns:minmax\(0,1fr\)\}/u,
  'на узком экране file-actions должны перейти в одну колонку',
);

console.log('composer file actions grid contract: PASS');
