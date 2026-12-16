import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import test from 'node:test';

const sandbox = vm.createContext({ console, TextEncoder, TextDecoder, ArrayBuffer, Uint8Array, DataView });
sandbox.window = sandbox;
for (const file of ['src/retrieval.js', 'src/doc_sections.js', 'src/file_parsers.js']) {
  vm.runInContext(readFileSync(new URL('../' + file, import.meta.url), 'utf8'), sandbox, { filename: file });
}
const { docSections: docs, retrieval, fileParsers } = sandbox.LocalChatAI;
const sectionize = (name, text) => docs.sectionizeDocument({ id: 'doc', name, text, versionHash: 'v1' });
const paths = result => Array.from(result.sections, section => section.headingPath);

test('Markdown preserves nested heading paths and literal hash', () => {
  const result = sectionize('guide.md', '# Guide\nIntro\n## C#\nCode\n### Details\nMore\n## Next\nEnd');
  assert.deepEqual(paths(result), ['Guide', 'Guide › C#', 'Guide › C# › Details', 'Guide › Next']);
  assert.equal(result.sections[2].headingLevel, 3);
  assert.equal(docs.sectionTableOfContents(result.sections)[2].headingText, 'Details');
});

test('TXT groups paragraphs and retains offsets', () => {
  const result = sectionize('notes.txt', 'First paragraph.\n\nSecond paragraph.');
  assert.equal(result.sections.length, 1);
  assert.equal(result.sections[0].text, 'First paragraph.\n\nSecond paragraph.');
  assert.equal(result.sections[0].start, 0);
  assert.equal(result.sections[0].end, 35);
});

test('HTML tracks h1 through h6 and strips inline tags', () => {
  const html = Array.from({ length: 6 }, (_, i) => '<h' + (i + 1) + '>H' + (i + 1) + '</h' + (i + 1) + '><p>Body <b>bold</b></p>').join('');
  const result = sectionize('page.html', html);
  assert.equal(result.sections.length, 6);
  assert.equal(result.sections[5].headingPath, 'H1 › H2 › H3 › H4 › H5 › H6');
  assert.equal(result.sections[5].text, 'Body bold');
});

test('DOCX uses the existing local OOXML parser', async () => {
  const name = new TextEncoder().encode('word/document.xml');
  const body = new TextEncoder().encode('<w:document><w:body><w:p><w:r><w:t>Contract clause</w:t></w:r></w:p></w:body></w:document>');
  const bytes = new Uint8Array(30 + name.length + body.length);
  const view = new DataView(bytes.buffer);
  view.setUint32(0, 0x04034b50, true);
  view.setUint16(4, 20, true);
  view.setUint16(6, 0x0800, true);
  view.setUint32(18, body.length, true);
  view.setUint32(22, body.length, true);
  view.setUint16(26, name.length, true);
  bytes.set(name, 30);
  bytes.set(body, 30 + name.length);
  const parsed = await fileParsers.parseFileToText({ name: 'contract.docx', size: bytes.length, async arrayBuffer() { return bytes.buffer; } });
  assert.equal(parsed.extractor, 'docx-ooxml');
  assert.match(parsed.text, /Contract clause/);
  assert.match(sectionize('contract.docx', parsed.text).sections[0].text, /Contract clause/);
});

test('oversized text respects the actual retrieval token estimate', () => {
  const text = 'longword '.repeat(3000);
  const result = sectionize('large.txt', text);
  assert.ok(result.sections.length > 1);
  for (const section of result.sections) {
    assert.equal(section.tokenEstimate, retrieval.estimateTokens(section.text));
    assert.ok(section.tokenEstimate <= docs.MAX_SECTION_TOKENS);
  }
  assert.equal(result.sections.map(s => s.text).join('').replace(/\s/g, ''), text.replace(/\s/g, ''));
});

test('splitting a long line preserves Unicode characters at section boundaries', () => {
  const limit = docs.MAX_SECTION_TOKENS * 4;
  const text = 'a'.repeat(limit - 1) + '𠮷' + 'b'.repeat(limit + 1);
  const { sections } = sectionize('long-line.txt', text);
  assert.equal(sections.map(section => section.text).join(''), text);
  assert.ok(sections.every(section => !/[\uD800-\uDBFF]$|^[\uDC00-\uDFFF]/.test(section.text)));
});

test('PDF and empty documents report explicit warnings', () => {
  assert.equal(sectionize('scan.pdf', 'untrusted').warning.code, 'pdf-text-unavailable');
  assert.equal(sectionize('empty.txt', '  ').warning.code, 'empty-document');
  assert.equal(sectionize('empty.txt', '').sections.length, 0);
});

test('Markdown ignores headings inside fenced code blocks', () => {
  const result = sectionize('code.md', '# Guide\nExample\n```md\n# Not a heading\n```\n## Next ##\nDone');
  assert.deepEqual(paths(result), ['Guide', 'Guide › Next']);
  assert.match(result.sections[0].text, /# Not a heading/);
});

test('HTML retains visible text outside blocks and ignores script and style', () => {
  const result = sectionize('page.html', '<div>Before <b>bold</b></div><script><p>secret script</p></script><style>p:after{content:"<p>secret style</p>"}</style><h1>Title</h1>Loose text<p>Paragraph</p><div>After</div>');
  const text = result.sections.map(s => s.headingPath + ' ' + s.text).join(' ');
  for (const word of ['Before', 'bold', 'Title', 'Loose text', 'Paragraph', 'After']) assert.ok(text.includes(word), word);
  assert.doesNotMatch(text, /secret script|secret style/);
});

test('Markdown containing only headings remains readable', () => {
  const result = sectionize('outline.md', '# Introduction\n## Scope');
  assert.match(result.sections.map(s => s.text).join(' '), /Introduction/);
  assert.match(result.sections.map(s => s.text).join(' '), /Scope/);
});

test('packing includes separators in the token budget', () => {
  const text = 'a'.repeat(1239) + '\n\n' + 'b'.repeat(1240);
  const result = sectionize('notes.txt', text);
  for (const section of result.sections) assert.ok(retrieval.estimateTokens(section.text) <= docs.MAX_SECTION_TOKENS);
});
