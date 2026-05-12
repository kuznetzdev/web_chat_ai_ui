import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import vm from 'node:vm';

const root = resolve(import.meta.dirname, '..');
const markdownJs = readFileSync(resolve(root, 'src/markdown.js'), 'utf8');

function loadMarkdown() {
  const context = {
    console,
    globalThis: {},
  };
  context.globalThis = context;
  vm.createContext(context);
  new vm.Script(`${markdownJs}\nglobalThis.__markdownTestApi={renderMarkdown,renderInlineMarkdown,parseTableRow,isTableSep,safeUrl,highlightCode,_aiFileBlocks};`, {
    filename: 'src/markdown.js',
  }).runInContext(context);
  return context.__markdownTestApi;
}

const md = loadMarkdown();

{
  const html = md.renderMarkdown([
    '| Name | Count | State |',
    '|:-----|------:|:-----:|',
    '| alpha | 2 | ok |',
    '| beta | 15 | `done` |',
  ].join('\n'));
  assert.match(html, /<table>/, 'valid pipe table must render as table');
  assert.match(html, /<th style="text-align:left">Name<\/th>/, 'left alignment must be preserved');
  assert.match(html, /<th style="text-align:right">Count<\/th>/, 'right alignment must be preserved');
  assert.match(html, /<th style="text-align:center">State<\/th>/, 'center alignment must be preserved');
  assert.match(html, /<code class="inline-code">done<\/code>/, 'inline code in cells must render safely');
}

{
  const html = md.renderMarkdown([
    '| Key | Value |',
    '| --- | --- |',
    '| label | a \\| b |',
    '| code | `x | y` |',
  ].join('\n'));
  assert.match(html, /a \| b/, 'escaped pipe must stay inside the same cell');
  assert.match(html, /<code class="inline-code">x \| y<\/code>/, 'pipe inside inline code must stay inside the same cell');
}

{
  const html = md.renderMarkdown('| Name | Value |\n| Alpha | Beta |');
  assert.doesNotMatch(html, /<table>/, 'incomplete table must remain text');
  assert.match(html, /\| Name \| Value \|/, 'incomplete table source must remain visible');
}

{
  md._aiFileBlocks.clear();
  const html = md.renderMarkdown('```file name="secret.txt"\nsecret\n```');
  assert.doesNotMatch(html, /ai-file-card/, 'file fence must not create an artifact by default');
  assert.doesNotMatch(html, /data-download-file/, 'file fence must not create download controls by default');
  assert.equal(md._aiFileBlocks.size, 0, 'file fence must not mutate file artifact storage by default');
  assert.match(html, /class="code-block"/, 'file fence must remain a code block by default');
  assert.match(html, /data-code-lang="file name=&quot;secret.txt&quot;"/, 'file fence info must be escaped in code block metadata');
}

{
  md._aiFileBlocks.clear();
  const html = md.renderMarkdown('```file name="report.txt" type="text/plain"\nhello\n```', { allowFileArtifacts: true });
  assert.match(html, /ai-file-card/, 'explicit file artifact option must create a card');
  assert.match(html, /data-download-file="0"/, 'explicit file artifact option must create a download control');
  assert.equal(md._aiFileBlocks.size, 1, 'explicit file artifact option must store file content');
  const fileBlock = md._aiFileBlocks.get(0);
  assert.equal(fileBlock.name, 'report.txt');
  assert.equal(fileBlock.type, 'text/plain');
  assert.equal(fileBlock.content, 'hello');
}

{
  const html = md.renderMarkdown([
    '<img src=x onerror=alert(1)>',
    '',
    '```html',
    '<script>alert(1)</script>',
    '<a href="javascript:alert(1)">x</a>',
    '```',
  ].join('\n'));
  assert.doesNotMatch(html, /<img src=x/i, 'raw HTML outside fences must be escaped');
  assert.doesNotMatch(html, /<script>/i, 'raw script inside code fences must be escaped');
  assert.doesNotMatch(html, /<a href="javascript:/i, 'raw unsafe HTML links inside code fences must be escaped');
  assert.match(html, /&lt;[^]*alert\(1\)[^]*&gt;/, 'script text must be visible only as escaped code');
}

{
  const html = md.renderMarkdown([
    '[safe](https://example.com)',
    '[mail](mailto:test@example.com)',
    '[relative](./local)',
    '[bad](javascript:alert(1))',
  ].join('\n'));
  assert.match(html, /<a href="https:\/\/example\.com"/, 'https link must be allowed');
  assert.match(html, /<a href="mailto:test@example\.com"/, 'mailto link must be allowed');
  assert.match(html, /<a href=".\/local"/, 'relative link must be allowed');
  assert.doesNotMatch(html, /href="javascript:/i, 'javascript link must not be allowed');
}

console.log(JSON.stringify({
  ok: true,
  checks: [
    'valid table',
    'escaped pipe and inline code',
    'incomplete table as text',
    'fenced file without artifact side effects',
    'fenced file with explicit artifact',
    'HTML escaping in text and code fences',
    'link whitelist',
  ],
}, null, 2));
