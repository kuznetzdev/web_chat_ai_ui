import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const root = resolve(import.meta.dirname, '..');
const css = readFileSync(resolve(root, 'src/styles.css'), 'utf8');
const html = readFileSync(resolve(root, 'local_chat_ui.html'), 'utf8');

assert.match(html, /id="composer"/);
assert.match(html, /class="[^"]*composer-toolbar/);
assert.match(html, /id="composerBox"/);
assert.match(html, /class="hint-line"/);
assert.match(html, /id="webSearchQuickToggleStatus"/);
assert.match(html, /class="[^"]*web-search-quick-toggle/);

const densityBlock = css.match(
  /\/\*\s*composer-mobile-density[\s\S]*?@media\s*\(\s*max-width:\s*760px\s*\)\s*\{([\s\S]*?)\n\}/,
);
assert.ok(densityBlock, 'styles.css must include marked composer-mobile-density @media(max-width:760px) block');

const block = densityBlock[1];
assert.match(block, /\.web-search-quick-toggle-status[\s\S]{0,220}(clip:|clip-path:|position:\s*absolute)/, 'mobile must visually collapse web-search status so toggles stay one row');
assert.match(block, /\.hint-line[\s\S]{0,80}display:\s*none/, 'mobile must hide hint-line to keep composer dense');
assert.match(block, /\.composer-toolbar-left[\s\S]{0,220}grid-template-columns:\s*minmax\(0,\s*1fr\)\s+minmax\(0,\s*1fr\)/, 'toolbar left must keep both toggles on one grid row');
assert.match(block, /\.composer-file-actions\s+\.btn[\s\S]{0,120}min-height:\s*40px/, 'file action buttons must keep >=40px touch targets');
assert.match(block, /\.project-context-toggle[\s\S]{0,160}min-height:\s*40px/, 'project toggle must keep >=40px touch target');
assert.match(block, /\.composer\s*\{[\s\S]{0,80}padding:\s*\.?[0-4]/, 'composer padding must be tightened on mobile');

console.log(JSON.stringify({
  ok: true,
  checks: [
    'composer DOM markers',
    'composer-mobile-density CSS block',
    'status collapse + hint hide + 40px targets',
  ],
}, null, 2));
