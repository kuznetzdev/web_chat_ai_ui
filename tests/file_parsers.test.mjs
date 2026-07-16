import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import vm from 'node:vm';

const root = resolve(import.meta.dirname, '..');

function createBrowserSandbox() {
  const sandbox = {
    console,
    ArrayBuffer,
    Uint8Array,
    TextEncoder,
    TextDecoder,
  };
  sandbox.window = sandbox;
  sandbox.globalThis = sandbox;
  return vm.createContext(sandbox);
}

function runBrowserScript(context, relativePath) {
  const code = readFileSync(resolve(root, relativePath), 'utf8');
  vm.runInContext(code, context, { filename: relativePath });
}

function makeTextFile(name, text, type = 'text/plain') {
  const bytes = new TextEncoder().encode(text);
  return {
    name,
    type,
    size: bytes.byteLength,
    async text() {
      return text;
    },
    async arrayBuffer() {
      return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
    },
  };
}

function makeBinaryFile(name, bytes, type = 'application/octet-stream') {
  const body = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  return {
    name,
    type,
    size: body.byteLength,
    async arrayBuffer() {
      return body.buffer.slice(body.byteOffset, body.byteOffset + body.byteLength);
    },
  };
}

function makeStoredZipFile(name, entries, type) {
  const encoder = new TextEncoder();
  const chunks = [];
  for (const [entryName, content] of entries) {
    const nameBytes = encoder.encode(entryName);
    const body = typeof content === 'string' ? encoder.encode(content) : new Uint8Array(content);
    const header = new Uint8Array(30 + nameBytes.byteLength);
    const view = new DataView(header.buffer);
    view.setUint32(0, 0x04034b50, true);
    view.setUint16(4, 20, true);
    view.setUint16(6, 0x0800, true);
    view.setUint16(8, 0, true);
    view.setUint32(18, body.byteLength, true);
    view.setUint32(22, body.byteLength, true);
    view.setUint16(26, nameBytes.byteLength, true);
    header.set(nameBytes, 30);
    chunks.push(header, body);
  }
  const total = chunks.reduce((sum, chunk) => sum + chunk.byteLength, 0);
  const zip = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    zip.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return makeBinaryFile(name, zip, type);
}

const context = createBrowserSandbox();
runBrowserScript(context, 'src/constants.js');
runBrowserScript(context, 'src/file_parsers.js');

const { constants, fileParsers } = context.LocalChatAI;
assert.equal(constants.APP_VERSION, '0.17.20');
assert.equal(typeof fileParsers.parseFileToText, 'function');

assert.equal(fileParsers.extensionOf('Dockerfile'), '.dockerfile');
assert.equal(fileParsers.extensionOf('Makefile'), '.makefile');
assert.equal(fileParsers.extensionOf('src/server.MJS'), '.mjs');
assert.equal(fileParsers.extensionOf('report.final.JSON'), '.json');
assert.equal(fileParsers.isSupportedFileName('notes.md'), true);
assert.equal(fileParsers.isSupportedFileName('Dockerfile'), true);
assert.equal(fileParsers.isSupportedFileName('Dockerfile.dev'), true);
assert.equal(fileParsers.isSupportedFileName('Makefile'), true);
assert.equal(fileParsers.isSupportedFileName('CMakeLists.txt'), true);
assert.equal(fileParsers.isSupportedFileName('scan.png'), true);
assert.equal(fileParsers.isSupportedFileName('photo.jpeg'), true);
assert.equal(fileParsers.isSupportedFileName('screenshot.webp'), true);
assert.equal(fileParsers.isSupportedFileName('camera-upload'), false);
assert.equal(fileParsers.isSupportedFileName('slides.pptx'), true);
assert.equal(fileParsers.isSupportedFileName('notes.odt'), true);
assert.equal(fileParsers.isSupportedFileName('brief.rtf'), true);
assert.equal(fileParsers.isTextLikeFileName('CMakeLists.txt'), true);
for (const codeFileName of [
  'agent.py',
  'server.mjs',
  'config.cjs',
  'component.tsx',
  'component.vue',
  'widget.svelte',
  'page.astro',
  'notebook.ipynb',
  'schema.graphql',
  'schema.proto',
  'infra.tf',
  'variables.tfvars',
  'build.gradle',
  'module.mk',
  'build.cmake',
  'script.kts',
  'style.scss',
  'Dockerfile.prod',
  'Jenkinsfile',
]) {
  assert.equal(fileParsers.isSupportedFileName(codeFileName), true, `${codeFileName} must be supported`);
  assert.equal(fileParsers.isTextLikeFileName(codeFileName), true, `${codeFileName} must be text-like`);
}
assert.equal(fileParsers.isSupportedFileName('scan.exe'), false);

const pretty = fileParsers.prettyJson('{"b":2,"a":1}');
assert.equal(pretty.warning, '');
assert.match(pretty.text, /"b": 2/);

const invalidJson = fileParsers.prettyJson('{bad json');
assert.match(invalidJson.warning, /JSON/);
assert.equal(invalidJson.text, '{bad json');

assert.equal(fileParsers.htmlToSafeText('<style>x{}</style><h1>Hello</h1><script>alert(1)</script><p>world</p>'), 'Hello world');

const trimmed = fileParsers.trimTextByLimits('abcdef', 0, 4, 100);
assert.equal(trimmed.text, 'abcd');
assert.equal(trimmed.truncated, true);
assert.match(trimmed.warning, /4/);

const exhausted = fileParsers.trimTextByLimits('abcdef', 100, 10, 100);
assert.equal(exhausted.text, '');
assert.equal(exhausted.truncated, true);
assert.ok(exhausted.warning.length > 0);

const markdownTable = fileParsers.rowsToMarkdown([
  ['Name', 'Value'],
  ['Alpha', '1'],
  ['Pipe | value', '2'],
]);
assert.match(markdownTable, /\| Name \| Value \|/);
assert.match(markdownTable, /Pipe \\| value/);

const jsonParsed = await fileParsers.parseFileToText(makeTextFile('payload.json', '{"z":1}', 'application/json'));
assert.equal(jsonParsed.warning, '');
assert.match(jsonParsed.text, /"z": 1/);

const invalidJsonParsed = await fileParsers.parseFileToText(makeTextFile('broken.json', '{bad json', 'application/json'));
assert.match(invalidJsonParsed.warning, /JSON/);
assert.equal(invalidJsonParsed.text, '{bad json');

const htmlParsed = await fileParsers.parseFileToText(makeTextFile('page.htm', '<style>.x{color:red}</style><h1>Title</h1><script>bad()</script>', 'text/html'));
assert.match(htmlParsed.text, /Title/);
assert.doesNotMatch(htmlParsed.text, /bad\(\)/);
assert.doesNotMatch(htmlParsed.text, /color:red/);
assert.match(htmlParsed.warning, /HTML/);

const mjsParsed = await fileParsers.parseFileToText(makeTextFile('server.mjs', 'export const answer = 42;'));
assert.equal(mjsParsed.warning, '');
assert.match(mjsParsed.text, /answer = 42/);

const vueParsed = await fileParsers.parseFileToText(makeTextFile('component.vue', '<template><main>Vue</main></template>', ''));
assert.equal(vueParsed.warning, '');
assert.match(vueParsed.text, /Vue/);

const makefileParsed = await fileParsers.parseFileToText(makeTextFile('Makefile', 'test:\n\tnpm test\n'));
assert.equal(makefileParsed.warning, '');
assert.match(makefileParsed.text, /npm test/);

const textParsed = await fileParsers.parseFileToText(makeTextFile('notes.txt', 'plain text stays readable'));
assert.equal(textParsed.warning, '');
assert.equal(textParsed.text, 'plain text stays readable');

const csvParsed = await fileParsers.parseFileToText(makeTextFile('table.csv', 'name,value\nalpha,1\nbeta,2', 'text/csv'));
assert.equal(csvParsed.warning, '');
assert.match(csvParsed.text, /alpha,1/);

const docxParsed = await fileParsers.parseFileToText(makeStoredZipFile('brief.docx', [
  ['word/document.xml', '<?xml version="1.0"?><w:document xmlns:w="w"><w:body><w:p><w:r><w:t>Main contract text</w:t></w:r></w:p></w:body></w:document>'],
  ['word/header1.xml', '<w:hdr xmlns:w="w"><w:p><w:r><w:t>Header clause</w:t></w:r></w:p></w:hdr>'],
  ['word/footer1.xml', '<w:ftr xmlns:w="w"><w:p><w:r><w:t>Footer note</w:t></w:r></w:p></w:ftr>'],
  ['word/footnotes.xml', '<w:footnotes xmlns:w="w"><w:footnote><w:p><w:r><w:t>Footnote detail</w:t></w:r></w:p></w:footnote></w:footnotes>'],
  ['word/endnotes.xml', '<w:endnotes xmlns:w="w"><w:endnote><w:p><w:r><w:t>Endnote detail</w:t></w:r></w:p></w:endnote></w:endnotes>'],
  ['word/comments.xml', '<w:comments xmlns:w="w"><w:comment><w:p><w:r><w:t>Reviewer comment</w:t></w:r></w:p></w:comment></w:comments>'],
], 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'));
assert.equal(docxParsed.warning, '');
assert.equal(docxParsed.extractor, 'docx-ooxml');
assert.match(docxParsed.text, /Main contract text/);
assert.match(docxParsed.text, /Header clause/);
assert.match(docxParsed.text, /Footer note/);
assert.match(docxParsed.text, /Footnote detail/);
assert.match(docxParsed.text, /Endnote detail/);
assert.match(docxParsed.text, /Reviewer comment/);

const xlsxParsed = await fileParsers.parseFileToText(makeStoredZipFile('budget.xlsx', [
  ['xl/workbook.xml', '<workbook xmlns:r="r"><sheets><sheet name="Summary" sheetId="1" r:id="rId1"/><sheet name="Details" sheetId="2" r:id="rId2"/></sheets></workbook>'],
  ['xl/sharedStrings.xml', '<sst><si><t>Item</t></si><si><t>Amount</t></si><si><t>Alpha service</t></si></sst>'],
  ['xl/worksheets/sheet1.xml', '<worksheet><sheetData><row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1" t="s"><v>1</v></c></row><row r="2"><c r="A2" t="s"><v>2</v></c><c r="B2"><v>42</v></c></row></sheetData></worksheet>'],
  ['xl/worksheets/sheet2.xml', '<worksheet><sheetData><row r="1"><c r="A1" t="inlineStr"><is><t>Inline note</t></is></c><c r="B1"><f>SUM(B2:B3)</f><v>99</v></c></row></sheetData></worksheet>'],
], 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'));
assert.equal(xlsxParsed.warning, '');
assert.equal(xlsxParsed.extractor, 'xlsx-ooxml');
assert.match(xlsxParsed.text, /Workbook: budget\.xlsx/);
assert.match(xlsxParsed.text, /Sheet: Summary/);
assert.match(xlsxParsed.text, /\| Item \| Amount \|/);
assert.match(xlsxParsed.text, /Alpha service/);
assert.match(xlsxParsed.text, /42/);
assert.match(xlsxParsed.text, /Sheet: Details/);
assert.match(xlsxParsed.text, /Inline note/);
assert.match(xlsxParsed.text, /99/);

const docParsed = await fileParsers.parseFileToText({
  name: 'legacy.doc',
  type: 'application/msword',
  size: 8,
  async arrayBuffer() {
    return new Uint8Array([72, 101, 108, 108, 111, 0, 87, 111, 114, 108, 100]).buffer;
  },
});
assert.match(docParsed.text, /Hello/);
assert.equal(docParsed.extractor, 'doc-best-effort');
assert.match(docParsed.warning, /DOC/);

const utf16Doc = new Uint8Array([
  0x44, 0x00, 0x4f, 0x00, 0x43, 0x00, 0x20, 0x00, 0x55, 0x00, 0x54, 0x00,
  0x46, 0x00, 0x31, 0x00, 0x36, 0x00, 0x20, 0x00, 0x74, 0x00, 0x65, 0x00,
  0x78, 0x00, 0x74, 0x00,
]);
const utf16DocParsed = await fileParsers.parseFileToText(makeBinaryFile('utf16.doc', utf16Doc, 'application/msword'));
assert.match(utf16DocParsed.text, /DOC UTF16 text/);
assert.equal(utf16DocParsed.extractor, 'doc-best-effort');
assert.match(utf16DocParsed.warning, /DOC/);

const xlsParsed = await fileParsers.parseFileToText(makeBinaryFile('legacy.xls', new TextEncoder().encode('XLS ascii table Total 123'), 'application/vnd.ms-excel'));
assert.match(xlsParsed.text, /XLS ascii table/);
assert.equal(xlsParsed.extractor, 'xls-best-effort');
assert.match(xlsParsed.warning, /XLS/);

context.XLSX = {
  read() {
    return {
      SheetNames: ['SheetJS'],
      Sheets: {
        SheetJS: {},
      },
    };
  },
  utils: {
    sheet_to_json() {
      return [['Fallback', 'Value'], ['SheetJS path', '7']];
    },
  },
};

const emptyXlsxWithSheetJs = await fileParsers.parseFileToText(makeStoredZipFile('empty.xlsx', [
  ['xl/workbook.xml', '<workbook><sheets><sheet name="Empty" sheetId="1"/></sheets></workbook>'],
  ['xl/worksheets/sheet1.xml', '<worksheet><sheetData><row r="1"></row></sheetData></worksheet>'],
], 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'));
assert.equal(emptyXlsxWithSheetJs.extractor, 'sheetjs');
assert.match(emptyXlsxWithSheetJs.text, /\| Fallback \| Value \|/);
assert.match(emptyXlsxWithSheetJs.text, /SheetJS path/);

const xlsWithSheetJs = await fileParsers.parseFileToText(makeBinaryFile('legacy-with-sheetjs.xls', new TextEncoder().encode('BIFF'), 'application/vnd.ms-excel'));
assert.equal(xlsWithSheetJs.extractor, 'sheetjs');
assert.match(xlsWithSheetJs.text, /SheetJS path/);

delete context.XLSX;

const pptxParsed = await fileParsers.parseFileToText(makeStoredZipFile('deck.pptx', [
  ['ppt/slides/slide1.xml', '<p:sld xmlns:a="a" xmlns:p="p"><p:cSld><p:spTree><a:t>Roadmap Q3</a:t><a:t>Ship recognition layer</a:t></p:spTree></p:cSld></p:sld>'],
  ['ppt/slides/slide2.xml', '<p:sld xmlns:a="a" xmlns:p="p"><p:cSld><p:spTree><a:t>Risk controls</a:t></p:spTree></p:cSld></p:sld>'],
  ['ppt/slides/slide10.xml', '<p:sld xmlns:a="a" xmlns:p="p"><p:cSld><p:spTree><a:t>Appendix slide</a:t></p:spTree></p:cSld></p:sld>'],
  ['ppt/notesSlides/notesSlide1.xml', '<p:notes xmlns:a="a" xmlns:p="p"><a:t>Speaker note for audit</a:t></p:notes>'],
], 'application/vnd.openxmlformats-officedocument.presentationml.presentation'));
assert.equal(pptxParsed.extractor, 'pptx-ooxml');
assert.equal(pptxParsed.warning, '');
assert.match(pptxParsed.text, /Presentation: deck\.pptx/);
assert.match(pptxParsed.text, /Slide: slide1/);
assert.match(pptxParsed.text, /Roadmap Q3/);
assert.match(pptxParsed.text, /Ship recognition layer/);
assert.match(pptxParsed.text, /Speaker note for audit/);
assert.equal(pptxParsed.text.indexOf('Slide: slide2') < pptxParsed.text.indexOf('Slide: slide10'), true);

const odtParsed = await fileParsers.parseFileToText(makeStoredZipFile('notes.odt', [
  ['content.xml', '<office:document-content xmlns:office="office" xmlns:text="text"><office:body><office:text><text:p>ODT contract paragraph</text:p><text:p>Second ODT line</text:p></office:text></office:body></office:document-content>'],
  ['meta.xml', '<office:document-meta xmlns:office="office" xmlns:dc="dc"><dc:title>ODT title</dc:title></office:document-meta>'],
], 'application/vnd.oasis.opendocument.text'));
assert.equal(odtParsed.extractor, 'odt-zip');
assert.equal(odtParsed.warning, '');
assert.match(odtParsed.text, /OpenDocument: notes\.odt/);
assert.match(odtParsed.text, /ODT contract paragraph/);
assert.match(odtParsed.text, /Second ODT line/);
assert.match(odtParsed.text, /ODT title/);

const rtfParsed = await fileParsers.parseFileToText(makeTextFile(
  'brief.rtf',
  String.raw`{\rtf1\ansi This is \b bold\b0 text\par Deadline \u1040?}`,
  'application/rtf',
));
assert.equal(rtfParsed.extractor, 'rtf-best-effort');
assert.match(rtfParsed.text, /This is bold text/);
assert.match(rtfParsed.text, /Deadline А/);

const rtfCyrillicParsed = await fileParsers.parseFileToText(makeTextFile(
  'cyrillic.rtf',
  String.raw`{\rtf1\ansi\ansicpg1251\uc1 \'cf\'f0\'e8\'e2\'e5\'f2\par \u1040A text}`,
  'application/rtf',
));
assert.match(rtfCyrillicParsed.text, /Привет/);
assert.match(rtfCyrillicParsed.text, /А text/);
assert.equal(rtfCyrillicParsed.text.includes('АA text'), false);

const docxOutOfRangeEntity = await fileParsers.parseFileToText(makeStoredZipFile('bad-entity.docx', [
  ['word/document.xml', '<?xml version="1.0"?><w:document xmlns:w="w"><w:body><w:p><w:r><w:t>Before &#x110000; after &#x41; end</w:t></w:r></w:p></w:body></w:document>'],
], 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'));
assert.equal(docxOutOfRangeEntity.extractor, 'docx-ooxml');
assert.match(docxOutOfRangeEntity.text, /Before/);
assert.match(docxOutOfRangeEntity.text, /after A end/);
assert.doesNotThrow(() => fileParsers.rtfToText(String.raw`{\rtf1\ansi bad \u1114112? keep}`));
const rtfOutOfRange = fileParsers.rtfToText(String.raw`{\rtf1\ansi before \u1114112? after}`);
assert.match(rtfOutOfRange, /before/);
assert.match(rtfOutOfRange, /after/);

let pdfParserSawFile = false;
const pdfParsed = await fileParsers.parseFileToText(
  makeBinaryFile('brief.pdf', new TextEncoder().encode('%PDF-1.7 test body'), 'application/pdf'),
  {
    async pdfParser(file) {
      pdfParserSawFile = file.name === 'brief.pdf' && file.type === 'application/pdf';
      const buffer = await file.arrayBuffer();
      assert.equal(buffer.byteLength > 0, true);
      return {
        text: 'PDF extracted text for user story',
        extractor: 'pdf-test',
        warning: 'PDF parsed by injected parser.',
      };
    },
  },
);
assert.equal(pdfParserSawFile, true);
assert.equal(pdfParsed.extractor, 'pdf-test');
assert.match(pdfParsed.text, /PDF extracted text/);
assert.match(pdfParsed.warning, /PDF parsed/);

let imageParserSawFile = false;
const imageParsed = await fileParsers.parseFileToText(
  makeBinaryFile('receipt.png', new Uint8Array([137, 80, 78, 71, 13, 10]), 'image/png'),
  {
    async imageParser(file) {
      imageParserSawFile = file.name === 'receipt.png' && file.type === 'image/png';
      return {
        text: 'Image file: receipt.png\nRecognized text:\nTotal due 123.45',
        extractor: 'image-test-ocr',
        warning: '',
      };
    },
  },
);
assert.equal(imageParserSawFile, true);
assert.equal(imageParsed.extractor, 'image-test-ocr');
assert.match(imageParsed.text, /Total due 123\.45/);
assert.equal(imageParsed.warning, '');

const imageFallback = await fileParsers.parseFileToText(
  makeBinaryFile('whiteboard.jpg', new Uint8Array([255, 216, 255, 224]), 'image/jpeg'),
);
assert.equal(imageFallback.extractor, 'image-metadata');
assert.match(imageFallback.text, /Image file: whiteboard\.jpg/);
assert.match(imageFallback.warning, /OCR|metadata/i);
assert.doesNotMatch(imageFallback.text, /data:image\/jpeg;base64/i, 'image text fallback must not contain full base64');

const mimeOnlyImage = await fileParsers.parseFileToText(
  makeBinaryFile('camera-upload', new Uint8Array([137, 80, 78, 71]), 'image/png'),
  {
    async imageParser(file) {
      assert.equal(file.name, 'camera-upload');
      return {
        text: 'MIME-only image OCR text',
        extractor: 'image-test-ocr',
        warning: '',
      };
    },
  },
);
assert.equal(mimeOnlyImage.extractor, 'image-test-ocr');
assert.match(mimeOnlyImage.text, /MIME-only image OCR text/);

const unsupported = await fileParsers.parseFileToText(makeTextFile('archive.bin', 'binary', 'application/octet-stream'));
assert.equal(unsupported.text, '');
assert.equal(unsupported.extractor, 'metadata');
assert.ok(unsupported.warning.length > 0);

console.log(JSON.stringify({
  ok: true,
  checks: [
    'browser IIFE sandbox',
    'extension and support detection',
    'modern code file parsing',
    'JSON formatting fallback',
    'safe HTML extraction',
    'per-file and total trimming',
    'table rendering',
    'text/html/doc/pdf/image/unsupported parsing without external APIs',
    'out-of-range XML entity and RTF code points',
  ],
}, null, 2));
