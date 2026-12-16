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
  new vm.Script(`${markdownJs}\nglobalThis.__markdownTestApi={renderMarkdown,renderStreamingMarkdown,renderInlineMarkdown,parseTableRow,isTableSep,safeUrl,highlightCode,_aiFileBlocks};`, {
    filename: 'src/markdown.js',
  }).runInContext(context);
  return context.__markdownTestApi;
}

const md = loadMarkdown();

{
  const html = md.renderMarkdown('file_name.sql Foo_bar_baz 3_name and _italic_ plus __bold__');
  assert.match(html, /file_name\.sql Foo_bar_baz 3_name/,'embedded underscores in identifiers must stay literal');
  assert.match(html, /<em>italic<\/em>/,'single underscore emphasis remains supported');
  assert.match(html, /<strong>bold<\/strong>/,'double underscore emphasis remains supported');
  assert.equal((md.renderMarkdown('_one_ _two_').match(/<em>/g) || []).length, 2,
    'adjacent underscore emphasis spans must both render');
  assert.match(md.renderMarkdown('cafe\u0301_name_'), /cafe\u0301_name_/,
    'a decomposed combining mark continues the preceding identifier');
}

{
  const md = loadMarkdown();
  const manifest=[{sourceId:'F1',title:'same.txt',inclusionVerified:true},{sourceId:'F2',title:'same.txt',inclusionVerified:true},{sourceId:'F3',title:'<img onerror="boom">.txt',inclusionVerified:true},{sourceId:'P1',title:'legacy.txt',includedInPayload:true},...['S1','A1','W1'].map(sourceId=>({sourceId,title:sourceId+' name',inclusionVerified:true}))];
  const raw='# [F1]\n\n- [F2]\n\n> [F3]\n\n| Source | Other |\n| --- | --- |\n| [S1] | [A1] |\n\n[W1] [P1] [F99]';
  const html=md.renderMarkdown(raw,{sourceManifest:manifest});
  assert.equal((html.match(/data-source-citation=/g)||[]).length,7,'citations use the response snapshot across all prose structures');
  assert.match(html,/data-source-citation="F1"[^>]*>same\.txt/);
  assert.match(html,/data-source-citation="F2"[^>]*>same\.txt/);
  assert.match(html,/&lt;img onerror=&quot;boom&quot;&gt;\.txt/);
  assert.doesNotMatch(html,/<img onerror=/);
  assert.match(html,/legacy\.txt.*не проверено/);
  assert.match(html,/Источник не найден/);
  assert.doesNotMatch(html,/data-source-citation="F99"/);
  assert.match(md.renderMarkdown('[F1]',{sourceManifest:[{sourceId:'F1',title:'other.txt',inclusionVerified:true}]}),/>other\.txt/);
  assert.match(md.renderMarkdown('[F1]',{sourceManifest:[]}),/Источник не найден/);
  const protectedText='`[F1]` [label [F2]](https://example.com/[F3]) ![alt [F1]](https://example.com/image.png) https://example.com/[F1]\n\n```txt\n[F1]\n```\n\n```file name="[F1].txt"\n[F2]\n```';
  const protectedHtml=md.renderMarkdown(protectedText,{sourceManifest:manifest,allowFileArtifacts:true});
  assert.doesNotMatch(protectedHtml,/data-source-citation=/,'code, links, URLs, image labels and artifacts remain literal');
  assert.match(protectedHtml,/<a [^>]*>label \[F2\]<\/a>/);
  assert.doesNotMatch(md.renderStreamingMarkdown('[F1]',{sourceManifest:manifest}),/data-source-citation=/);
  assert.match(md.renderMarkdown('[D1]',{sourceManifest:[{kind:'document',sourceId:'D1',title:'Ротация ключей',inclusionVerified:true}]}),
    /data-source-citation="D1"[^>]*>Ротация ключей/);
  assert.match(md.renderMarkdown('таблица [D1]',{sourceManifest:[]}),/таблица \[D1\]/);
  const outsideImage = '![cc](https://example.test/pixel.png)';
  for (const render of [md.renderMarkdown, md.renderStreamingMarkdown]) {
    assert.doesNotMatch(render(outsideImage,{allowImages:false}), /<img\b/);
    assert.match(render(outsideImage), /<img\b/);
  }
  assert.match(md.renderMarkdown('[**bold** and *italic*](https://example.com "[F1]")',{sourceManifest:manifest}),/<a [^>]*><strong>bold<\/strong> and <em>italic<\/em><\/a>/,'link label formatting survives citation protection');
  assert.doesNotMatch(md.renderMarkdown('[label](https://example.com "[F1]")',{sourceManifest:manifest}),/data-source-citation=/,'link titles stay literal');
  assert.match(md.renderMarkdown('[F1]',{sourceManifest:[manifest[0],{sourceId:'F1',title:'ambiguous.txt'}]}),/Источник не найден/,'duplicate IDs within one response must not invent a target');
  assert.equal(raw.includes('[F1]'),true,'rendering must not change raw content');
}

{
  for (const render of [md.renderMarkdown, md.renderStreamingMarkdown]) {
    for (const indent of ['', ' ', '  ', '   ', '    ', '\t']) {
      const source = Array.from({ length: indent ? 3 : 20 }, (_, i) =>
        `${i + 1}. Query\n\n${indent}\`\`\`sql\n  SELECT ${i};  \n${indent}\`\`\`\n\n`).join('');
      const html = render(source);
      assert.equal((html.match(/class="code-block"/g) || []).length, indent ? 3 : 20,
        `${render.name}: SQL blocks after numbered items, indentation=${JSON.stringify(indent)}`);
      assert.doesNotMatch(html, /```sql/, 'fence markers must not leak into prose');
      assert.match(html, /<code>  [\s\S]*?;  <\/code>/, 'literal code spaces must survive');
    }
    for (const marker of ['```', '~~~~', '\\```', '\\`\\`\\`']) {
      const source = `Before\r\n\r\n  ${marker}text\r\n\t literal  \r\n  ${marker}\r\n\r\nAfter`;
      const html = render(source);
      assert.match(html, /<pre><code>\t literal  <\/code><\/pre>/, 'CRLF preserves code spaces');
      assert.match(html, /<p>Before<\/p>/);
      assert.match(html, /<p>After<\/p>/, 'scanner offsets preserve trailing prose');
    }
    for (const closer of ['~~~~', '```', '````suffix', '\\````']) {
      const html = render(`  \`\`\`\`text\n body\n  ${closer}\n  \`\`\`\`\n\nAfter`);
      assert.match(html, /data-code-state="complete"/, 'invalid closer must remain code until matching closer');
      assert.match(html, /<p>After<\/p>/);
      assert.ok(html.replace(/<[^>]*>/g, '').includes(` body\n  ${closer}`), 'invalid closer is literal body');
    }
    const unclosed = render('    ```text\n  <script>alert(1)</script>  ');
    assert.match(unclosed, /data-code-state="(?:streaming|incomplete)"/);
    assert.match(unclosed.replace(/<span[^>]*>|<\/span>/g, ''), /<code>  &lt;script&gt;alert\(1\)&lt;\/script&gt;  <\/code>/);
    assert.doesNotMatch(unclosed, /<script>/);
  }
}

{
  const html = md.renderMarkdown([
    '1. Bugs and errors',
    '- Check exceptions',
    '- Check resource handling',
    '1. Risks',
  ].join('\n'));
  assert.match(html, /<ol>\s*<li>Bugs and errors<\/li>\s*<\/ol>\s*<ul>[\s\S]*<\/ul>\s*<ol start="2">\s*<li>Risks<\/li>/, 'a repeated raw 1. after only an intervening unordered list must continue the ordered list');
}

{
  const explicitStart = md.renderMarkdown('3. Third\n4. Fourth');
  assert.match(explicitStart, /<ol start="3">\s*<li>Third<\/li>\s*<li>Fourth<\/li>\s*<\/ol>/, 'an explicit ordered-list start must be preserved');

  for (const separator of ['Paragraph', '# Heading', '> Quote', '---', '| A | B |\n| --- | --- |\n| 1 | 2 |', '```txt\ncode\n```']) {
    const html = md.renderMarkdown(`1. First\n${separator}\n1. Separate`);
    assert.doesNotMatch(html, /<ol start="2">/, `ordered-list continuation must reset after ${separator}`);
  }
}

{
  const html = md.renderMarkdown('Кавычки: &quot; &#34; &#x22;. Амперсанд: &amp;.');
  assert.match(html, /Кавычки: &quot; &#34; &#x22;\. Амперсанд: &amp;\./, 'ordinary text must preserve entity references for browser decoding');
  assert.doesNotMatch(html, /&amp;(quot|#34|#x22|amp);/i, 'ordinary entities must not be double-escaped');
}

{
  const html = md.renderMarkdown('&lt;script&gt;alert(1)&lt;/script&gt; &lt;img src=x onerror=alert(1)&gt;');
  assert.doesNotMatch(html, /<script>/i, 'decoded entity text must not create a script element');
  assert.doesNotMatch(html, /<img\s+src=/i, 'decoded entity text must not create an image element');
  assert.match(html, /&lt;script&gt;alert\(1\)&lt;\/script&gt;/i, 'encoded script text must remain visible as text');
}

{
  const html = md.renderMarkdown('[bad](javascript&amp;#58;alert(1))');
  assert.doesNotMatch(html, /href=/i, 'entity-obfuscated unsafe href must not become a link');
}

{
  const html = md.renderMarkdown('`&quot; &amp; &lt;script&gt;`\n\n```html\n&quot; &amp; &lt;script&gt;\n```');
  assert.match(html, /<code class="inline-code">&amp;quot; &amp;amp; &amp;lt;script&amp;gt;<\/code>/, 'inline code must keep entity source literal');
  assert.match(html, /<pre><code>&amp;quot; &amp;amp; &amp;lt;script&amp;gt;<\/code><\/pre>/, 'fenced code must keep entity source literal');
}

{
  const html = md.renderStreamingMarkdown('Готово\n\nНачало **жирного');
  assert.match(html, /Готово/, 'stable prefix must remain rendered');
  assert.match(html, /data-stream-plain-tail/, 'unclosed strong tail must be marked as plain streaming tail');
  assert.match(html, /\*\*жирного/, 'unclosed strong marker must stay visible as text');
  assert.doesNotMatch(html, /<strong>жирного<\/strong>/, 'unclosed strong tail must not render as formatted text');
}

{
  const html = md.renderStreamingMarkdown('Готово\n\nНачало ~~удаления');
  assert.match(html, /data-stream-plain-tail/, 'unclosed strike tail must be marked as plain streaming tail');
  assert.match(html, /~~удаления/, 'unclosed strike marker must stay visible as text');
  assert.doesNotMatch(html, /<del>/, 'unclosed strike tail must not render as deleted text');
}

{
  const html = md.renderStreamingMarkdown('Ссылка [пример](https://example.com');
  assert.match(html, /data-stream-plain-tail/, 'unfinished link tail must be marked as plain streaming tail');
  assert.match(html, /\[пример\]\(https:\/\/example\.com/, 'unfinished link source must stay visible');
  assert.doesNotMatch(html, /<a href=/, 'unfinished link must not render as a link while streaming');
}

{
  const html = md.renderStreamingMarkdown('Картинка ![alt](https://example.com/a.png');
  assert.match(html, /data-stream-plain-tail/, 'unfinished image tail must be marked as plain streaming tail');
  assert.match(html, /!\[alt\]\(https:\/\/example\.com\/a\.png/, 'unfinished image source must stay visible');
  assert.doesNotMatch(html, /message-image-preview/, 'unfinished image must not render as image preview while streaming');
}

{
  const html = md.renderMarkdown('![](https://example.com/a.png)');
  const fallbackLabel = 'Изображение';
  const corruptedFallbackLabel = '\u0420\u0098\u0420\u00b7\u0420\u0455\u0420\u00b1\u0421\u0402\u0420\u00b0\u0420\u00b6\u0420\u00b5\u0420\u0405\u0420\u0451\u0420\u00b5';
  assert.equal(markdownJs.includes(`'${fallbackLabel}'`), true, 'image fallback label must be readable in source');
  assert.equal(markdownJs.includes(corruptedFallbackLabel), false, 'image fallback label source must not contain mojibake');
  assert.equal(html.includes(`data-image-preview-alt="${fallbackLabel}"`), true, 'image without alt must use readable fallback label');
  assert.equal(html.includes(corruptedFallbackLabel), false, 'image fallback label must not contain mojibake');
}

{
  const table = md.renderStreamingMarkdown('До таблицы\n\n| A | B |\n| --- |');
  assert.match(table, /data-stream-plain-tail/, 'unfinished table tail must be marked as plain streaming tail');
  assert.match(table, /\| A \| B \|/, 'unfinished table source must stay visible');
  assert.doesNotMatch(table, /<table>/, 'unfinished table must not render as table while streaming');

  const fence = md.renderStreamingMarkdown('До блока\n\n```js\nconst x = 1;');
  assert.match(fence, /class="code-block"/, 'unfinished fence must render as a code block while streaming');
  assert.match(fence, /data-code-state="streaming"/, 'unfinished fence must expose its streaming state');
  assert.doesNotMatch(fence, /data-stream-plain-tail|```js/, 'unfinished fence must not fall back to a raw plain tail');
}

{
  const html = md.renderStreamingMarkdown('Готово **жирно**');
  assert.match(html, /<strong>жирно<\/strong>/, 'stable streaming content must still use normal markdown rendering');
  assert.doesNotMatch(html, /data-stream-plain-tail/, 'stable streaming content must not add a plain tail marker');
}

{
  const html = md.renderStreamingMarkdown('Ready\n\nStart *italic');
  assert.match(html, /data-stream-plain-tail/, 'unclosed single star tail must be marked as plain streaming tail');
  assert.match(html, /\*italic/, 'unclosed single star marker must stay visible as text');
  assert.doesNotMatch(html, /<em>italic<\/em>/, 'unclosed single star tail must not render as formatted text');
}

{
  const html = md.renderStreamingMarkdown('Ready\n\nStart _italic');
  assert.match(html, /data-stream-plain-tail/, 'unclosed single underscore tail must be marked as plain streaming tail');
  assert.match(html, /_italic/, 'unclosed single underscore marker must stay visible as text');
  assert.doesNotMatch(html, /<em>italic<\/em>/, 'unclosed single underscore tail must not render as formatted text');
}

{
  const html = md.renderStreamingMarkdown('```txt\n"**"\n```\n\nReady');
  assert.match(html, /class="code-block"/, 'closed fenced code block must render normally while streaming');
  assert.doesNotMatch(html, /data-stream-plain-tail/, 'closed fenced code block markers must not create a streaming plain tail');
}

{
  const source = [
    'Before',
    '',
    '```python',
    'print("partial")',
    '```',
    '',
    'After the next fence is also open',
    '~~~',
    'const answer = 42;',
  ].join('\n');
  const html = md.renderStreamingMarkdown(source);
  assert.equal((html.match(/class="code-block"/g) || []).length, 2, 'multiple fenced blocks must render without waiting for message completion');
  assert.match(html, /data-code-state="streaming"/, 'open fenced code must expose its streaming state');
  assert.match(html, /data-code-state="complete"/, 'closed code before the active fence must remain complete');
  assert.match(html, /data-code-lang="python"/, 'fenced language must be retained');
  assert.match(html, /data-code-lang="code"/, 'empty fence language must use the neutral code label');
  assert.doesNotMatch(html, /data-stream-plain-tail/, 'open fenced code must not fall back to raw plain tail');
  assert.doesNotMatch(html, /```python|~~~/, 'fence syntax must not be displayed as raw text');
  assert.equal(source.includes('```python'), true, 'rendering must not mutate original source');
}

{
  const html = md.renderMarkdown('~~~js\nconst embedded = "```";\n~~~');
  assert.match(html, /data-code-state="complete"/, 'completed tilde fences must use the same renderer');
  assert.match(html, /embedded = [\s\S]*&quot;```&quot;/, 'embedded backticks must remain code content');
}

{
  const source = [
    '\\```json',
    '{',
    '  "cancel_requested": true,',
    '  "progress_stage": "cancelled",',
    '  "progress_percent": 0,',
    '  "progress": {"stage": "CANCELLED", "percent": 0}',
    '}',
    '\\```',
  ].join('\n');
  const html = md.renderMarkdown(source);
  assert.match(html, /class="code-block"/, 'a fence with one literal leading backslash must render as code');
  assert.match(html, /data-code-lang="json"/, 'an escaped fence opener must retain its language');
  assert.match(html, /<span class="tok-key">&quot;cancel_requested&quot;<\/span>/, 'escaped JSON fence content must use JSON highlighting');
  assert.doesNotMatch(html, /<p>\\```json|\\```<\/p>/, 'escaped fence markers must not remain visible as paragraph text');
}

{
  const eachMarker = ['\\', '`', '\\', '`', '\\', '`'].join('');
  const source = [
    `${eachMarker}json`,
    '{',
    '  "cancel_requested": true,',
    '  "progress_stage": "cancelled",',
    '  "progress_percent": 0,',
    '  "progress": {"stage": "CANCELLED", "percent": 0}',
    '}',
    eachMarker,
  ].join('\n');
  const html = md.renderMarkdown(source);
  assert.match(html, /class="code-block"/, 'a fence with each backtick escaped must render as code');
  assert.match(html, /data-code-lang="json"/, 'a per-backtick escaped opener must retain its language');
  assert.match(html, /<span class="tok-key">&quot;cancel_requested&quot;<\/span>/, 'per-backtick escaped JSON fence content must use JSON highlighting');
  assert.doesNotMatch(html, /<p>\\`\\`\\`json|\\`\\`\\`<\/p>/, 'per-backtick escaped fence markers must not remain visible as paragraph text');

  const wholeMarker = ['\\', '```'].join('');
  const mixedSource = source.slice(0, -eachMarker.length) + wholeMarker;
  const mixedHtml = md.renderMarkdown(mixedSource);
  assert.match(mixedHtml, /data-code-state="incomplete"/, 'a closer with another escape format must not close the per-backtick escaped fence');
}

{
  const source = '```\nreceived fragment\n';
  const complete = md.renderMarkdown(source);
  const stopped = md.renderMarkdown(source, { codeState: 'stopped' });
  const incomplete = md.renderMarkdown(source, { codeState: 'incomplete' });
  assert.match(complete, /data-code-state="incomplete"/, 'an unclosed final fence must be labeled incomplete rather than complete');
  assert.match(stopped, /data-code-state="stopped"/, 'stopped responses must retain code UI');
  assert.match(incomplete, /data-code-state="incomplete"/, 'incomplete responses must retain code UI');
  assert.match(stopped, /received fragment/, 'copyable code source must remain the received fragment');
  assert.doesNotMatch(stopped, /<p>```/, 'stopped code must not regress to a raw fence');
}

{
  const html = md.renderStreamingMarkdown('Inline `**` marker');
  assert.match(html, /<code class="inline-code">\*\*<\/code>/, 'inline code marker must render as inline code');
  assert.doesNotMatch(html, /data-stream-plain-tail/, 'inline code markers must not create a streaming plain tail');
}

{
  const html = md.renderStreamingMarkdown('| Name | Count |\n| --- | --- |\n| alpha | 2 |');
  assert.match(html, /<table>/, 'valid table at the streaming tail may render as a table');
  assert.doesNotMatch(html, /data-stream-plain-tail/, 'valid table at the streaming tail must not be forced into plain text');
}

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
    'Before',
    '',
    '```js',
    'const sample = "```";',
    'const again = `still code`;',
    '```',
    '',
    'After **bold**',
  ].join('\n'));
  assert.match(html, /data-code-lang="js"/, 'nested fence opener must keep outer language');
  assert.match(html, /sample =[\s\S]*&quot;```&quot;/, 'inner triple backticks must stay inside the code block');
  assert.match(html, /After <strong>bold<\/strong>/, 'markdown after nested fence must still render');
  assert.match(html, /<pre><code>[\s\S]*still code[\s\S]*<\/code><\/pre>/, 'code after inner backticks must remain in the same fence');
  assert.doesNotMatch(html, /<\/code><\/pre>[\s\S]*still code/, 'inner backticks must not close the fence early');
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
