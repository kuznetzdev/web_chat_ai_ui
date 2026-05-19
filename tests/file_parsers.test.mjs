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

const context = createBrowserSandbox();
runBrowserScript(context, 'src/constants.js');
runBrowserScript(context, 'src/file_parsers.js');

const { constants, fileParsers } = context.LocalChatAI;
assert.equal(constants.APP_VERSION, '0.14.11');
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

const htmlParsed = await fileParsers.parseFileToText(makeTextFile('page.html', '<h1>Title</h1><script>bad()</script>', 'text/html'));
assert.match(htmlParsed.text, /Title/);
assert.doesNotMatch(htmlParsed.text, /bad\(\)/);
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

const docParsed = await fileParsers.parseFileToText({
  name: 'legacy.doc',
  type: 'application/msword',
  size: 8,
  async arrayBuffer() {
    return new Uint8Array([72, 101, 108, 108, 111, 0, 87, 111, 114, 108, 100]).buffer;
  },
});
assert.match(docParsed.text, /Hello/);
assert.match(docParsed.warning, /DOC/);

const unsupported = await fileParsers.parseFileToText(makeTextFile('archive.bin', 'binary', 'application/octet-stream'));
assert.equal(unsupported.text, '');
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
    'text/html/doc/unsupported parsing without external APIs',
  ],
}, null, 2));
