import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const root = resolve(import.meta.dirname, '..');
const views = readFileSync(resolve(root, 'src/app_views.js'), 'utf8');
const css = readFileSync(resolve(root, 'src/styles.css'), 'utf8');
const html = readFileSync(resolve(root, 'local_chat_ui.html'), 'utf8');

assert.match(views, /msg-model|model-id-full/, 'assistant messages must expose a dedicated full model label');
assert.match(views, /class="msg-model/, 'message header must use msg-model class for model id');
assert.doesNotMatch(
  views.match(/function createMessageNode\(m\)\{[\s\S]*?n\.innerHTML=`[\s\S]*?`;return n\}/)?.[0] || '',
  /Ассистент\$\{m\.modelId\?' · '\+escapeHtml\(m\.modelId\)/,
  'model id must not be concatenated into uppercase role label',
);

assert.match(views, /top-meta-model|updateTopMetaModel|topMeta\.innerHTML/, 'top meta must render model id as dedicated full-name node');
assert.match(views, /topModelSearchInput\.title|setAttribute\('title'/, 'top model input must expose full name via title');

assert.match(css, /\.model-id-full|\.msg-model/, 'full model name utility styles required');
assert.match(css, /\.msg-model[\s\S]{0,220}overflow-wrap:\s*anywhere/, 'message model names must wrap instead of ellipsis');
assert.match(css, /\.model-option-text[\s\S]{0,280}white-space:\s*normal/, 'model picker options must show full names without nowrap ellipsis');
assert.match(css, /\.compare-col-title[\s\S]{0,220}white-space:\s*normal/, 'compare column titles must wrap full model ids');
assert.match(css, /\.top-model-picker[\s\S]{0,180}max-width:\s*min\(520px/, 'top model picker must allow wider full model ids');
assert.match(css, /\.subline[\s\S]{0,220}white-space:\s*normal/, 'top meta subline must wrap instead of single-line ellipsis');

assert.match(html, /id="topModelSearchInput"/);

console.log(JSON.stringify({
  ok: true,
  checks: [
    'message full model label',
    'top meta / picker full model markers',
    'css wrap rules for model ids',
  ],
}, null, 2));
