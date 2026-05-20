import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdir, mkdtemp, readFile, realpath, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { delimiter, dirname, join, resolve } from 'node:path';
import { Readable } from 'node:stream';
import { fileURLToPath } from 'node:url';
import { spawn } from 'node:child_process';

import { contentType, createProjectRootStore, createStaticServer, safeResolve } from '../server.js';
import { MAX_VISITED_ENTRIES } from '../src/project_files.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const root = resolve(__dirname, '..');

const projectFilesSource = await readFile(resolve(root, 'src', 'project_files.js'), 'utf8');
assert.match(projectFilesSource, /\bopendir\b/, 'project file walk must use stepwise directory reads');
assert.doesNotMatch(projectFilesSource, /\breaddir\b/, 'project file walk must not fully materialize directories');
assert.doesNotMatch(projectFilesSource, /entries\.sort\s*\(/, 'project file walk must not sort a fully materialized directory');
const serverSource = await readFile(resolve(root, 'server.js'), 'utf8');
for (const marker of [
  'createProjectRootStore',
  '.local/web-chat-roots.json',
  '/api/project-roots/select',
  'X-Web-Chat-Token',
  'FolderBrowserDialog',
]) {
  assert.ok(serverSource.includes(marker), `server route marker must exist: ${marker}`);
}
assert.ok(
  serverSource.includes('Выберите кодовую папку. В Web Chat её можно сменить кнопкой "Код".'),
  'Windows folder dialog must use current Russian copy',
);
for (const staleMarker of ['папку репозитория', 'кнопкой "Репо"', 'Р’С‹']) {
  assert.equal(
    serverSource.includes(staleMarker),
    false,
    `Windows folder dialog must not include stale copy marker: ${staleMarker}`,
  );
}

function assertTraversalBlocked(reqPath) {
  assert.equal(safeResolve(root, reqPath), null, `${reqPath} must be blocked`);
}

assert.equal(safeResolve(root, '/'), resolve(root, 'local_chat_ui.html'));
assert.equal(safeResolve(root, '/local_chat_ui.html'), resolve(root, 'local_chat_ui.html'));
assert.equal(safeResolve(root, 'local_chat_ui.html'), resolve(root, 'local_chat_ui.html'));

assertTraversalBlocked('/../package.json');
assertTraversalBlocked('/docs/../../package.json');
assertTraversalBlocked('/..\\package.json');
assertTraversalBlocked('/%2e%2e/package.json');
assertTraversalBlocked('/%2E%2E/package.json');
assertTraversalBlocked('/docs/%2e%2e/%2e%2e/package.json');
assertTraversalBlocked('/%2e%2e%2fpackage.json');
assertTraversalBlocked('/%2e%2e%5cpackage.json');
assertTraversalBlocked('/.env');
assertTraversalBlocked('/.env.local');
assertTraversalBlocked('/.envproduction');
assertTraversalBlocked('/.npmrc');
assertTraversalBlocked('/.git/config');
assertTraversalBlocked('/.local/web-chat-roots.json');
assertTraversalBlocked('/id_rsa');
assertTraversalBlocked('/private.key');
assertTraversalBlocked('/cert.pem');

const expectedMimeTypes = new Map([
  ['index.html', 'text/html; charset=utf-8'],
  ['app.js', 'text/javascript; charset=utf-8'],
  ['style.css', 'text/css; charset=utf-8'],
  ['data.json', 'application/json; charset=utf-8'],
  ['readme.md', 'text/markdown; charset=utf-8'],
  ['icon.svg', 'image/svg+xml'],
  ['image.png', 'image/png'],
  ['photo.jpg', 'image/jpeg'],
  ['photo.jpeg', 'image/jpeg'],
  ['picture.webp', 'image/webp'],
  ['favicon.ico', 'image/x-icon'],
  ['notes.txt', 'text/plain; charset=utf-8'],
  ['app.js.map', 'application/json; charset=utf-8'],
  ['archive.bin', 'application/octet-stream'],
]);

for (const [fileName, expectedType] of expectedMimeTypes) {
  assert.equal(contentType(fileName), expectedType);
}

const tempRoot = await mkdtemp(join(tmpdir(), 'web-chat-static-'));
const externalStaticRoot = await mkdtemp(join(tmpdir(), 'web-chat-static-outside-'));
await writeFile(join(tempRoot, 'local_chat_ui.html'), '<!doctype html><title>ok</title>', 'utf8');
await mkdir(join(tempRoot, '.git'), { recursive: true });
await writeFile(join(tempRoot, '.env'), 'STATIC_SECRET=1', 'utf8');
await writeFile(join(tempRoot, '.envproduction'), 'STATIC_ENV_PREFIX=1', 'utf8');
await writeFile(join(tempRoot, '.npmrc'), '//registry.example/:_authToken=static-token', 'utf8');
await writeFile(join(tempRoot, '.git', 'config'), '[remote "origin"]\nurl = secret', 'utf8');
await mkdir(join(tempRoot, '.local'), { recursive: true });
await writeFile(join(tempRoot, '.local', 'web-chat-roots.json'), '{"roots":["C:/private/repo"]}', 'utf8');
await writeFile(join(tempRoot, 'private.key'), 'STATIC_PRIVATE_KEY=1', 'utf8');
await writeFile(join(externalStaticRoot, 'outside-static.txt'), 'needle outside static root', 'utf8');
const projectRoot = join(tempRoot, 'project-a');
const cliProjectRoot = join(tempRoot, 'project-cli');
const outsideRoot = join(tempRoot, 'outside-project');
await mkdir(join(projectRoot, 'docs'), { recursive: true });
await mkdir(join(projectRoot, 'src'), { recursive: true });
await mkdir(join(projectRoot, 'web'), { recursive: true });
await mkdir(join(projectRoot, 'infra'), { recursive: true });
await mkdir(join(projectRoot, 'node_modules', 'hidden'), { recursive: true });
await mkdir(cliProjectRoot, { recursive: true });
await mkdir(outsideRoot, { recursive: true });
await writeFile(join(projectRoot, 'docs', 'readme.md'), 'Alpha needle\nsecond line\nthird line', 'utf8');
await writeFile(join(projectRoot, 'src', 'app.js'), 'export function run() {\n  return "needle from source";\n}\n', 'utf8');
await writeFile(join(projectRoot, 'src', 'agent.py'), 'def run_agent():\n    return "python needle"\n', 'utf8');
await writeFile(join(projectRoot, 'src', 'server.mjs'), 'export const loader = "mjs needle";\n', 'utf8');
await writeFile(join(projectRoot, 'src', 'config.cjs'), 'module.exports = { value: "cjs needle" };\n', 'utf8');
await writeFile(join(projectRoot, 'web', 'component.tsx'), 'export function View() { return <div>tsx needle</div>; }\n', 'utf8');
await writeFile(join(projectRoot, 'web', 'component.vue'), '<template><div>vue needle</div></template>\n', 'utf8');
await writeFile(join(projectRoot, 'web', 'widget.svelte'), '<script>const label = "svelte needle";</script>\n', 'utf8');
await writeFile(join(projectRoot, 'infra', 'main.tf'), 'resource "null_resource" "needle" {}\n', 'utf8');
await writeFile(join(projectRoot, 'infra', 'vars.tfvars'), 'needle_var = "terraform vars"\n', 'utf8');
await writeFile(join(projectRoot, 'schema.graphql'), 'type Query { needle: String }\n', 'utf8');
await writeFile(join(projectRoot, 'schema.proto'), 'message Needle { string value = 1; }\n', 'utf8');
await writeFile(join(projectRoot, 'build.gradle'), 'tasks.register("needle") {}\n', 'utf8');
await writeFile(join(projectRoot, 'Dockerfile.dev'), 'FROM node:20\n# dockerfile needle\n', 'utf8');
await writeFile(join(projectRoot, 'Makefile'), 'test:\n\t@echo makefile needle\n', 'utf8');
await writeFile(join(projectRoot, '.env.local'), 'SHOULD_NOT_LEAK=needle', 'utf8');
await writeFile(join(projectRoot, 'secret.txt'), 'apiKey = "needle-secret"', 'utf8');
await writeFile(join(projectRoot, 'openai.txt'), 'OPENAI_API_KEY=needle-secret', 'utf8');
await writeFile(join(projectRoot, 'aws.txt'), 'AWS_ACCESS_KEY_ID=needle-secret', 'utf8');
await writeFile(join(projectRoot, 'auth.txt'), 'Authorization: Bearer needle-secret', 'utf8');
await writeFile(join(projectRoot, 'private.pem'), '-----BEGIN PRIVATE KEY-----\nneedle\n-----END PRIVATE KEY-----', 'utf8');
const bareTokenFixtures = new Map([
  ['bare-openai-project.txt', `sk-proj-${'A'.repeat(48)}`],
  ['bare-openai-legacy.txt', `sk-${'B'.repeat(48)}`],
  ['github-pat.txt', `github_pat_${'C'.repeat(64)}`],
  ['npm-bare.txt', `npm_${'D'.repeat(36)}`],
  ['aws-bare.txt', `AKIA${'E'.repeat(16)}`],
  ['google-bare.txt', `AIza${'F'.repeat(35)}`],
  ['huggingface-bare.txt', `hf_${'G'.repeat(40)}`],
  ['slack-bare.txt', `xoxb-${'H'.repeat(20)}`],
  ['stripe-bare.txt', `sk_live_${'I'.repeat(24)}`],
]);
for (const [fileName, value] of bareTokenFixtures) {
  await writeFile(join(projectRoot, fileName), `${value}\nneedle from bare provider key`, 'utf8');
}
await writeFile(join(projectRoot, 'node_modules', 'hidden', 'module.js'), 'needle from dependency', 'utf8');
await writeFile(join(projectRoot, 'binary.bin'), Buffer.from([0x00, 0x01, 0x02, 0x6e, 0x65, 0x65, 0x64, 0x6c, 0x65]));
await writeFile(join(projectRoot, 'large.txt'), `${'needle '.repeat(120000)}`, 'utf8');
await writeFile(join(outsideRoot, 'outside.txt'), 'needle outside allowlist', 'utf8');

const entryLimitRoot = join(cliProjectRoot, 'entry-limit');
await mkdir(entryLimitRoot, { recursive: true });
for (let start = 0; start < MAX_VISITED_ENTRIES + 20; start += 100) {
  const batchSize = Math.min(100, MAX_VISITED_ENTRIES + 20 - start);
  await Promise.all(Array.from({ length: batchSize }, (_item, offset) => {
    const fileNumber = String(start + offset).padStart(5, '0');
    return writeFile(join(entryLimitRoot, `empty-${fileNumber}.txt`), '', 'utf8');
  }));
}

let linkedOutside = false;
try {
  await symlink(outsideRoot, join(projectRoot, 'linked-out'), 'junction');
  linkedOutside = true;
} catch {
  linkedOutside = false;
}

let linkedInsideFile = false;
try {
  await symlink(join(projectRoot, 'docs', 'readme.md'), join(projectRoot, 'docs', 'readme-link.md'), 'file');
  linkedInsideFile = true;
} catch {
  linkedInsideFile = false;
}

let linkedStaticOutside = false;
try {
  await symlink(externalStaticRoot, join(tempRoot, 'linked-static-out'), 'junction');
  linkedStaticOutside = true;
} catch {
  linkedStaticOutside = false;
}

const port = 43000 + Math.floor(Math.random() * 1000);
const serverProcess = spawn(process.execPath, [resolve(root, 'server.js'), '--project-root', cliProjectRoot], {
  cwd: tempRoot,
  env: {
    ...process.env,
    PORT: String(port),
    WEB_CHAT_PROJECT_ROOTS: projectRoot,
    WEB_CHAT_PROJECT_ROOTS_FILE: join(tempRoot, '.local', 'child-web-chat-roots.json'),
  },
  argv0: process.execPath,
  windowsHide: true,
  stdio: ['ignore', 'pipe', 'pipe'],
});

let serverOutput = '';
let serverErrorOutput = '';
let tempStaticServer;
serverProcess.stdout.setEncoding('utf8');
serverProcess.stderr.setEncoding('utf8');
serverProcess.stdout.on('data', (chunk) => {
  serverOutput += chunk;
});
serverProcess.stderr.on('data', (chunk) => {
  serverErrorOutput += chunk;
});

async function waitForServer() {
  const deadline = Date.now() + 5000;

  while (Date.now() < deadline) {
    try {
      const response = await fetch(`http://127.0.0.1:${port}/`, { method: 'HEAD' });
      await response.arrayBuffer();
      return;
    } catch {
      await new Promise((resolveTimer) => {
        setTimeout(resolveTimer, 50);
      });
    }
  }

  throw new Error(`Static server did not start. stdout: ${serverOutput}; stderr: ${serverErrorOutput}`);
}

async function withListeningServer(server, run) {
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const address = server.address();
  assert.equal(typeof address, 'object');
  assert.notEqual(address, null);

  try {
    await run(address.port);
  } finally {
    await new Promise((resolveClose) => {
      server.close(resolveClose);
    });
  }
}

async function requestServerDirectly(server, {
  url,
  method = 'GET',
  headers = {},
  remoteAddress = '127.0.0.1',
  body = '',
}) {
  const listener = server.listeners('request')[0];
  assert.equal(typeof listener, 'function');

  const req = Readable.from(body ? [Buffer.from(body)] : []);
  req.url = url;
  req.method = method;
  req.headers = headers;
  req.socket = { remoteAddress };

  return new Promise((resolveResponse) => {
    const responseHeaders = new Map();
    const chunks = [];
    const res = {
      statusCode: 200,
      headersSent: false,
      setHeader(name, value) {
        responseHeaders.set(name.toLowerCase(), value);
      },
      end(chunk) {
        if (chunk) {
          chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk)));
        }
        this.headersSent = true;
        resolveResponse({
          status: this.statusCode,
          headers: responseHeaders,
          body: Buffer.concat(chunks).toString('utf8'),
        });
      },
    };

    listener(req, res);
  });
}

function projectPostHeaders(origin, token, extras = {}) {
  return {
    Origin: origin,
    'Content-Type': 'application/json',
    'X-Web-Chat-Token': token,
    ...extras,
  };
}

try {
  await waitForServer();
  tempStaticServer = createStaticServer(tempRoot);
  tempStaticServer.listen(0, '127.0.0.1');
  await once(tempStaticServer, 'listening');
  const tempStaticPort = tempStaticServer.address().port;

  const emptyRootStore = createProjectRootStore({
    env: {},
    argv: [],
    cwd: tempRoot,
    localFile: join(tempRoot, '.local', 'empty-web-chat-roots.json'),
    selectProjectRoot: async () => null,
  });
  await withListeningServer(createStaticServer(tempRoot, { projectRootStore: emptyRootStore }), async (emptyPort) => {
    const emptyOrigin = `http://127.0.0.1:${emptyPort}`;
    const emptyRootsResponse = await fetch(`${emptyOrigin}/api/project-roots`);
    assert.equal(emptyRootsResponse.status, 200);
    const emptyRootsPayload = await emptyRootsResponse.json();
    assert.equal(emptyRootsPayload.ok, true);
    assert.deepEqual(emptyRootsPayload.roots, []);
    assert.equal(typeof emptyRootsPayload.token, 'string');
    assert.ok(emptyRootsPayload.token.length >= 24);

    const emptyIndexResponse = await fetch(`${emptyOrigin}/api/project-index`, {
      method: 'POST',
      headers: projectPostHeaders(emptyOrigin, emptyRootsPayload.token),
      body: JSON.stringify({}),
    });
    assert.equal(emptyIndexResponse.status, 403);
    assert.equal((await emptyIndexResponse.json()).error.code, 'no_project_roots');

    const emptySearchResponse = await fetch(`${emptyOrigin}/api/project-search`, {
      method: 'POST',
      headers: projectPostHeaders(emptyOrigin, emptyRootsPayload.token),
      body: JSON.stringify({ query: 'needle' }),
    });
    assert.equal(emptySearchResponse.status, 403);
    assert.equal((await emptySearchResponse.json()).error.code, 'no_project_roots');
  });

  const mutableRoot = join(tempRoot, 'mutable-repo');
  const mutableStoreFile = join(tempRoot, '.local', 'mutable-web-chat-roots.json');
  await mkdir(mutableRoot, { recursive: true });
  const mutableStore = createProjectRootStore({
    env: {},
    argv: [],
    cwd: tempRoot,
    localFile: mutableStoreFile,
    selectProjectRoot: async () => null,
  });
  const firstMutableRoot = await mutableStore.addRoot(mutableRoot);
  const secondMutableRoot = await mutableStore.addRoot(resolve(mutableRoot, '.'));
  assert.equal(secondMutableRoot.id, firstMutableRoot.id);
  const mutableRoots = await mutableStore.getRoots();
  const mutableRealPath = await realpath(mutableRoot);
  assert.equal(mutableRoots.length, 1);
  assert.equal(mutableRoots[0].path, mutableRealPath);
  const mutableRootsFile = JSON.parse(await readFile(mutableStoreFile, 'utf8'));
  assert.deepEqual(mutableRootsFile.roots, [mutableRealPath]);

  const selectableRoot = join(tempRoot, 'selectable-repo');
  const selectableStoreFile = join(tempRoot, '.local', 'selectable-web-chat-roots.json');
  await mkdir(selectableRoot, { recursive: true });
  let folderDialogCalls = 0;
  const selectableStore = createProjectRootStore({
    env: {},
    argv: [],
    cwd: tempRoot,
    localFile: selectableStoreFile,
    selectProjectRoot: async () => {
      folderDialogCalls += 1;
      return selectableRoot;
    },
  });
  await withListeningServer(createStaticServer(tempRoot, { projectRootStore: selectableStore }), async (selectPort) => {
    const origin = `http://127.0.0.1:${selectPort}`;
    const selectUrl = `${origin}/api/project-roots/select`;
    const selectableRootsResponse = await fetch(`${origin}/api/project-roots`);
    assert.equal(selectableRootsResponse.status, 200);
    const selectableRootsPayload = await selectableRootsResponse.json();
    const token = selectableRootsPayload.token;
    assert.equal(typeof token, 'string');

    const directProjectServer = createStaticServer(tempRoot, { projectRootStore: selectableStore });
    const spoofedProjectRootsResponse = await requestServerDirectly(directProjectServer, {
      url: '/api/project-roots',
      method: 'GET',
      headers: { host: 'attacker.test' },
      remoteAddress: '127.0.0.1',
    });
    assert.equal(spoofedProjectRootsResponse.status, 403);
    assert.equal(JSON.parse(spoofedProjectRootsResponse.body).error.code, 'same_origin_required');

    const foreignProjectRootsOriginResponse = await requestServerDirectly(directProjectServer, {
      url: '/api/project-roots',
      method: 'GET',
      headers: {
        host: `127.0.0.1:${selectPort}`,
        origin: 'http://example.test',
      },
      remoteAddress: '127.0.0.1',
    });
    assert.equal(foreignProjectRootsOriginResponse.status, 403);
    assert.equal(JSON.parse(foreignProjectRootsOriginResponse.body).error.code, 'same_origin_required');

    const invalidMethodResponse = await fetch(selectUrl, {
      method: 'GET',
      headers: {
        Origin: origin,
        'Content-Type': 'application/json',
        'X-Web-Chat-Token': token,
      },
    });
    assert.equal(invalidMethodResponse.status, 405);

    const foreignOriginResponse = await fetch(selectUrl, {
      method: 'POST',
      headers: {
        Origin: 'http://example.test',
        'Content-Type': 'application/json',
        'X-Web-Chat-Token': token,
      },
      body: '{}',
    });
    assert.equal(foreignOriginResponse.status, 403);

    const missingTokenResponse = await fetch(selectUrl, {
      method: 'POST',
      headers: {
        Origin: origin,
        'Content-Type': 'application/json',
      },
      body: '{}',
    });
    assert.equal(missingTokenResponse.status, 403);

    const invalidTypeResponse = await fetch(selectUrl, {
      method: 'POST',
      headers: {
        Origin: origin,
        'Content-Type': 'text/plain',
        'X-Web-Chat-Token': token,
      },
      body: '{}',
    });
    assert.equal(invalidTypeResponse.status, 415);
    assert.equal(folderDialogCalls, 0);

    const unauthIndexResponse = await fetch(`${origin}/api/project-index`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{}',
    });
    assert.equal(unauthIndexResponse.status, 403);
    assert.equal((await unauthIndexResponse.json()).error.code, 'same_origin_required');

    const foreignSearchResponse = await fetch(`${origin}/api/project-search`, {
      method: 'POST',
      headers: projectPostHeaders('http://example.test', token),
      body: JSON.stringify({ query: 'needle' }),
    });
    assert.equal(foreignSearchResponse.status, 403);

    const missingTokenIndexResponse = await fetch(`${origin}/api/project-index`, {
      method: 'POST',
      headers: {
        Origin: origin,
        'Content-Type': 'application/json',
      },
      body: '{}',
    });
    assert.equal(missingTokenIndexResponse.status, 403);
    assert.equal((await missingTokenIndexResponse.json()).error.code, 'bad_token');

    const invalidSearchTypeResponse = await fetch(`${origin}/api/project-search`, {
      method: 'POST',
      headers: {
        Origin: origin,
        'Content-Type': 'text/plain',
        'X-Web-Chat-Token': token,
      },
      body: '{}',
    });
    assert.equal(invalidSearchTypeResponse.status, 415);

    // === ФИЧА A: СЕРВЕРНАЯ ГЕНЕРАЦИЯ ФАЙЛОВ И ZIP ===
    const generateFileUrl = `${origin}/api/generate-file`;
    const buildWebsiteUrl = `${origin}/api/build-website`;
    const directGeneratorServer = createStaticServer(tempRoot, { projectRootStore: selectableStore });
    const nonLoopbackGenerateResponse = await requestServerDirectly(directGeneratorServer, {
      url: '/api/generate-file',
      method: 'POST',
      headers: projectPostHeaders(origin, token),
      remoteAddress: '10.0.0.42',
      body: JSON.stringify({ type: 'docx', content: { title: 'Проверка' }, filename: 'check.docx' }),
    });
    assert.equal(nonLoopbackGenerateResponse.status, 403);
    assert.equal(JSON.parse(nonLoopbackGenerateResponse.body).error.code, 'loopback_required');

    const nonLoopbackWebsiteResponse = await requestServerDirectly(directGeneratorServer, {
      url: '/api/build-website',
      method: 'POST',
      headers: projectPostHeaders(origin, token),
      remoteAddress: '10.0.0.42',
      body: JSON.stringify({ projectName: 'site', files: [{ path: 'index.html', content: '<h1>ok</h1>' }] }),
    });
    assert.equal(nonLoopbackWebsiteResponse.status, 403);
    assert.equal(JSON.parse(nonLoopbackWebsiteResponse.body).error.code, 'loopback_required');

    const missingGeneratorTokenResponse = await fetch(generateFileUrl, {
      method: 'POST',
      headers: {
        Origin: origin,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ type: 'docx', content: { title: 'Проверка' }, filename: 'check.docx' }),
    });
    assert.equal(missingGeneratorTokenResponse.status, 403);
    assert.equal((await missingGeneratorTokenResponse.json()).error.code, 'bad_token');

    const foreignGeneratorOriginResponse = await fetch(generateFileUrl, {
      method: 'POST',
      headers: projectPostHeaders('http://example.test', token),
      body: JSON.stringify({ type: 'docx', content: { title: 'Проверка' }, filename: 'check.docx' }),
    });
    assert.equal(foreignGeneratorOriginResponse.status, 403);
    assert.equal((await foreignGeneratorOriginResponse.json()).error.code, 'same_origin_required');

    const spoofedSameOriginResponse = await requestServerDirectly(directGeneratorServer, {
      url: '/api/generate-file',
      method: 'POST',
      headers: {
        origin: 'http://attacker.test',
        host: 'attacker.test',
        'content-type': 'application/json',
        'x-web-chat-token': token,
      },
      remoteAddress: '127.0.0.1',
      body: JSON.stringify({ type: 'docx', content: { title: 'Host spoof' }, filename: 'check.docx' }),
    });
    assert.equal(spoofedSameOriginResponse.status, 403);
    assert.equal(JSON.parse(spoofedSameOriginResponse.body).error.code, 'same_origin_required');

    const invalidGeneratorTypeResponse = await fetch(generateFileUrl, {
      method: 'POST',
      headers: {
        Origin: origin,
        'Content-Type': 'text/plain',
        'X-Web-Chat-Token': token,
      },
      body: '{}',
    });
    assert.equal(invalidGeneratorTypeResponse.status, 415);

    const generatedDocxResponse = await fetch(generateFileUrl, {
      method: 'POST',
      headers: projectPostHeaders(origin, token),
      body: JSON.stringify({
        type: 'docx',
        filename: 'report.docx',
        content: {
          title: 'Отчёт',
          sections: [{ heading: 'Итог', content: 'Содержимое документа' }],
        },
      }),
    });
    assert.equal(generatedDocxResponse.status, 200);
    assert.equal(generatedDocxResponse.headers.get('content-type'), 'application/vnd.openxmlformats-officedocument.wordprocessingml.document');
    assert.match(generatedDocxResponse.headers.get('content-disposition') ?? '', /attachment; filename="report\.docx"/);
    const docxBytes = Buffer.from(await generatedDocxResponse.arrayBuffer());
    assert.ok(docxBytes.length > 1000);
    assert.equal(docxBytes.subarray(0, 2).toString('utf8'), 'PK');

    const longFilenameResponse = await fetch(generateFileUrl, {
      method: 'POST',
      headers: projectPostHeaders(origin, token),
      body: JSON.stringify({
        type: 'docx',
        filename: `${'a'.repeat(220)}.txt`,
        content: { title: 'Long filename' },
      }),
    });
    assert.equal(longFilenameResponse.status, 200);
    assert.match(longFilenameResponse.headers.get('content-disposition') ?? '', /\.docx"/);

    const invalidNestedContentResponse = await fetch(generateFileUrl, {
      method: 'POST',
      headers: projectPostHeaders(origin, token),
      body: JSON.stringify({
        type: 'docx',
        filename: 'invalid.docx',
        content: { sections: [{ heading: 'Broken', content: ['nested'] }] },
      }),
    });
    assert.equal(invalidNestedContentResponse.status, 400);
    assert.equal((await invalidNestedContentResponse.json()).error.code, 'invalid_file_content');

    const tooLargeWorkbookResponse = await fetch(generateFileUrl, {
      method: 'POST',
      headers: projectPostHeaders(origin, token),
      body: JSON.stringify({
        type: 'xlsx',
        filename: 'too-large.xlsx',
        content: { sheets: [{ name: 'Rows', rows: Array.from({ length: 2001 }, () => []) }] },
      }),
    });
    assert.equal(tooLargeWorkbookResponse.status, 413);
    assert.equal((await tooLargeWorkbookResponse.json()).error.code, 'generated_file_too_large');

    const generatedXlsxResponse = await fetch(generateFileUrl, {
      method: 'POST',
      headers: projectPostHeaders(origin, token),
      body: JSON.stringify({
        type: 'xlsx',
        filename: 'table.xlsx',
        content: {
          sheets: [{ name: 'Лист1', headers: ['Название', 'Значение'], rows: [['Итог', 42]] }],
        },
      }),
    });
    assert.equal(generatedXlsxResponse.status, 200);
    assert.equal(generatedXlsxResponse.headers.get('content-type'), 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    assert.match(generatedXlsxResponse.headers.get('content-disposition') ?? '', /attachment; filename="table\.xlsx"/);
    const xlsxBytes = Buffer.from(await generatedXlsxResponse.arrayBuffer());
    assert.ok(xlsxBytes.length > 1000);
    assert.equal(xlsxBytes.subarray(0, 2).toString('utf8'), 'PK');

    const emptyWorkbookResponse = await fetch(generateFileUrl, {
      method: 'POST',
      headers: projectPostHeaders(origin, token),
      body: JSON.stringify({
        type: 'xlsx',
        filename: 'empty.xlsx',
        content: { sheets: [] },
      }),
    });
    assert.equal(emptyWorkbookResponse.status, 200);
    assert.equal(Buffer.from(await emptyWorkbookResponse.arrayBuffer()).subarray(0, 2).toString('utf8'), 'PK');

    const blankSheetWorkbookResponse = await fetch(generateFileUrl, {
      method: 'POST',
      headers: projectPostHeaders(origin, token),
      body: JSON.stringify({
        type: 'xlsx',
        filename: 'blank-sheet.xlsx',
        content: { sheets: [{ name: 'Blank' }] },
      }),
    });
    assert.equal(blankSheetWorkbookResponse.status, 200);
    assert.equal(Buffer.from(await blankSheetWorkbookResponse.arrayBuffer()).subarray(0, 2).toString('utf8'), 'PK');

    const duplicateSheetNamesResponse = await fetch(generateFileUrl, {
      method: 'POST',
      headers: projectPostHeaders(origin, token),
      body: JSON.stringify({
        type: 'xlsx',
        filename: 'duplicate-sheets.xlsx',
        content: {
          sheets: [
            { name: 'Report/2026', rows: [['first']] },
            { name: 'Report:2026', rows: [['second']] },
            { name: 'Report*2026', rows: [['third']] },
          ],
        },
      }),
    });
    assert.equal(duplicateSheetNamesResponse.status, 200);
    assert.equal(Buffer.from(await duplicateSheetNamesResponse.arrayBuffer()).subarray(0, 2).toString('utf8'), 'PK');

    const generatedPptxResponse = await fetch(generateFileUrl, {
      method: 'POST',
      headers: projectPostHeaders(origin, token),
      body: JSON.stringify({
        type: 'pptx',
        filename: 'slides.pptx',
        content: {
          slides: [{ title: 'План', bullets: ['Первый пункт', 'Второй пункт'], notes: 'Заметки' }],
        },
      }),
    });
    assert.equal(generatedPptxResponse.status, 200);
    assert.equal(generatedPptxResponse.headers.get('content-type'), 'application/vnd.openxmlformats-officedocument.presentationml.presentation');
    assert.match(generatedPptxResponse.headers.get('content-disposition') ?? '', /attachment; filename="slides\.pptx"/);
    const pptxBytes = Buffer.from(await generatedPptxResponse.arrayBuffer());
    assert.ok(pptxBytes.length > 1000);
    assert.equal(pptxBytes.subarray(0, 2).toString('utf8'), 'PK');

    const tooManyDocxSectionsResponse = await fetch(generateFileUrl, {
      method: 'POST',
      headers: projectPostHeaders(origin, token),
      body: JSON.stringify({
        type: 'docx',
        filename: 'too-many-sections.docx',
        content: {
          title: 'Too many sections',
          sections: Array.from({ length: 501 }, (_item, index) => ({ heading: `Section ${index + 1}`, content: 'x' })),
        },
      }),
    });
    assert.equal(tooManyDocxSectionsResponse.status, 413);
    assert.equal((await tooManyDocxSectionsResponse.json()).error.code, 'generated_file_too_large');

    const tooManyPptxSlidesResponse = await fetch(generateFileUrl, {
      method: 'POST',
      headers: projectPostHeaders(origin, token),
      body: JSON.stringify({
        type: 'pptx',
        filename: 'too-many-slides.pptx',
        content: {
          slides: Array.from({ length: 81 }, (_item, index) => ({ title: `Slide ${index + 1}` })),
        },
      }),
    });
    assert.equal(tooManyPptxSlidesResponse.status, 413);
    assert.equal((await tooManyPptxSlidesResponse.json()).error.code, 'generated_file_too_large');

    const tooManyPptxBulletsResponse = await fetch(generateFileUrl, {
      method: 'POST',
      headers: projectPostHeaders(origin, token),
      body: JSON.stringify({
        type: 'pptx',
        filename: 'too-many-bullets.pptx',
        content: {
          slides: [{ title: 'Too many bullets', bullets: Array.from({ length: 13 }, (_item, index) => `Bullet ${index + 1}`) }],
        },
      }),
    });
    assert.equal(tooManyPptxBulletsResponse.status, 413);
    assert.equal((await tooManyPptxBulletsResponse.json()).error.code, 'generated_file_too_large');

    const largeButAllowedSections = Array.from({ length: 420 }, (_item, index) => ({
      heading: `Раздел ${index + 1}`,
      content: 'x'.repeat(1000),
    }));
    const largeGenerateResponse = await fetch(generateFileUrl, {
      method: 'POST',
      headers: projectPostHeaders(origin, token),
      body: JSON.stringify({
        type: 'docx',
        filename: 'large.docx',
        content: { title: 'Большой документ', sections: largeButAllowedSections },
      }),
    });
    assert.equal(largeGenerateResponse.status, 200);
    assert.ok((await largeGenerateResponse.arrayBuffer()).byteLength > 1000);

    const largeProjectIndexResponse = await fetch(`${origin}/api/project-index`, {
      method: 'POST',
      headers: projectPostHeaders(origin, token),
      body: JSON.stringify({ padding: 'x'.repeat(70 * 1024) }),
    });
    assert.equal(largeProjectIndexResponse.status, 413);

    const missingWebsiteTokenResponse = await fetch(buildWebsiteUrl, {
      method: 'POST',
      headers: {
        Origin: origin,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ projectName: 'site', files: [{ path: 'index.html', content: '<h1>ok</h1>' }] }),
    });
    assert.equal(missingWebsiteTokenResponse.status, 403);
    assert.equal((await missingWebsiteTokenResponse.json()).error.code, 'bad_token');

    const invalidWebsiteTypeResponse = await fetch(buildWebsiteUrl, {
      method: 'POST',
      headers: {
        Origin: origin,
        'Content-Type': 'text/plain',
        'X-Web-Chat-Token': token,
      },
      body: '{}',
    });
    assert.equal(invalidWebsiteTypeResponse.status, 415);

    for (const unsafePath of [
      '../secret.txt',
      'assets/../../secret.txt',
      '/etc/passwd',
      'C:\\temp\\index.html',
      'C:evil.txt',
      'assets/name:stream.txt',
      'assets/C:bad.txt',
    ]) {
      const unsafeWebsiteResponse = await fetch(buildWebsiteUrl, {
        method: 'POST',
        headers: projectPostHeaders(origin, token),
        body: JSON.stringify({
          projectName: 'unsafe-site',
          files: [{ path: unsafePath, content: 'secret' }],
        }),
      });
      assert.equal(unsafeWebsiteResponse.status, 400, `${unsafePath} must be rejected`);
      assert.equal((await unsafeWebsiteResponse.json()).error.code, 'invalid_site_path');
    }

    const duplicateZipPathResponse = await fetch(buildWebsiteUrl, {
      method: 'POST',
      headers: projectPostHeaders(origin, token),
      body: JSON.stringify({
        projectName: 'duplicate-site',
        files: [
          { path: 'assets/../index.html', content: 'first' },
          { path: 'index.html', content: 'second' },
        ],
      }),
    });
    assert.equal(duplicateZipPathResponse.status, 400);
    assert.equal((await duplicateZipPathResponse.json()).error.code, 'duplicate_site_path');

    for (const unsafePath of ['assets/bad\u0001name.txt', 'CON/index.html', 'assets/PRN.txt', 'assets/name. ', 'assets/trailing.']) {
      const unsafeWebsiteResponse = await fetch(buildWebsiteUrl, {
        method: 'POST',
        headers: projectPostHeaders(origin, token),
        body: JSON.stringify({
          projectName: 'unsafe-site',
          files: [{ path: unsafePath, content: 'unsafe' }],
        }),
      });
      assert.equal(unsafeWebsiteResponse.status, 400, `${unsafePath} must be rejected`);
      assert.equal((await unsafeWebsiteResponse.json()).error.code, 'invalid_site_path');
    }

    const websiteZipResponse = await fetch(buildWebsiteUrl, {
      method: 'POST',
      headers: projectPostHeaders(origin, token),
      body: JSON.stringify({
        projectName: 'demo-site',
        files: [
          { path: 'index.html', content: '<!doctype html><title>Demo</title>' },
          { path: 'assets/style.css', content: ':root{color-scheme:light}' },
        ],
      }),
    });
    assert.equal(websiteZipResponse.status, 200);
    assert.equal(websiteZipResponse.headers.get('content-type'), 'application/zip');
    assert.match(websiteZipResponse.headers.get('content-disposition') ?? '', /attachment; filename="site\.zip"/);
    const zipBytes = Buffer.from(await websiteZipResponse.arrayBuffer());
    assert.ok(zipBytes.length > 100);
    assert.equal(zipBytes.subarray(0, 2).toString('utf8'), 'PK');

    const selectedResponse = await fetch(selectUrl, {
      method: 'POST',
      headers: projectPostHeaders(origin, token),
      body: JSON.stringify({ path: outsideRoot }),
    });
    assert.equal(selectedResponse.status, 200);
    const selectedPayload = await selectedResponse.json();
    const selectableRealPath = await realpath(selectableRoot);
    assert.equal(selectedPayload.ok, true);
    assert.equal(selectedPayload.root.path, selectableRealPath);
    assert.equal(selectedPayload.roots.length, 1);
    assert.equal(selectedPayload.roots[0].path, selectableRealPath);
    assert.equal(folderDialogCalls, 1);
  });

  const headResponse = await fetch(`http://127.0.0.1:${port}/`, { method: 'HEAD' });
  assert.equal(headResponse.status, 200);
  assert.equal(headResponse.headers.get('cache-control'), 'no-store, no-cache, must-revalidate, max-age=0, proxy-revalidate');
  assert.equal(headResponse.headers.get('pragma'), 'no-cache');
  assert.equal(headResponse.headers.get('expires'), '0');
  assert.equal(headResponse.headers.get('x-content-type-options'), 'nosniff');
  assert.equal(await headResponse.text(), '');

  const postResponse = await fetch(`http://127.0.0.1:${port}/`, { method: 'POST' });
  assert.equal(postResponse.status, 405);
  assert.equal(postResponse.headers.get('allow'), 'GET, HEAD');

  const encodedTraversalResponse = await fetch(`http://127.0.0.1:${port}/%2e%2e/package.json`);
  const encodedTraversalBody = await encodedTraversalResponse.text();
  assert.equal(encodedTraversalResponse.status, 403);
  assert.equal(encodedTraversalBody, 'Forbidden');
  assert.equal(encodedTraversalBody.includes('"scripts"'), false);

  for (const blockedStaticPath of ['/.env', '/.envproduction', '/.npmrc', '/.git/config', '/.local/web-chat-roots.json', '/private.key', '/project-a/.env.local']) {
    const blockedStaticResponse = await fetch(`http://127.0.0.1:${tempStaticPort}${blockedStaticPath}`);
    assert.equal(blockedStaticResponse.status, 403, `${blockedStaticPath} must not be served`);
    assert.equal((await blockedStaticResponse.text()).toLowerCase().includes('secret'), false);
  }

  if (linkedStaticOutside) {
    const linkedStaticResponse = await fetch(`http://127.0.0.1:${tempStaticPort}/linked-static-out/outside-static.txt`);
    assert.equal(linkedStaticResponse.status, 403);
    assert.equal((await linkedStaticResponse.text()).includes('outside static root'), false);
  }

  const rootsResponse = await fetch(`http://127.0.0.1:${port}/api/project-roots`);
  assert.equal(rootsResponse.status, 200);
  const rootsPayload = await rootsResponse.json();
  assert.equal(rootsPayload.ok, true);
  const envRoot = rootsPayload.roots.find((item) => item.path === resolve(projectRoot));
  const cliRoot = rootsPayload.roots.find((item) => item.path === resolve(cliProjectRoot));
  assert.ok(envRoot, 'WEB_CHAT_PROJECT_ROOTS root must be exposed');
  assert.ok(cliRoot, '--project-root root must be exposed');
  assert.equal(envRoot.id, 'R1');
  assert.equal(cliRoot.id, 'R2');
  const projectOrigin = `http://127.0.0.1:${port}`;
  const projectToken = rootsPayload.token;
  assert.equal(typeof projectToken, 'string');

  const indexResponse = await fetch(`${projectOrigin}/api/project-index`, {
    method: 'POST',
    headers: projectPostHeaders(projectOrigin, projectToken),
    body: JSON.stringify({ rootId: envRoot.id }),
  });
  assert.equal(indexResponse.status, 200);
  const indexPayload = await indexResponse.json();
  assert.equal(indexPayload.ok, true);
  assert.equal(indexPayload.root.id, envRoot.id);
  assert.ok(indexPayload.meta.filesIndexed >= 2);
  assert.ok(indexPayload.files.length >= 2);
  assert.equal(indexPayload.chunks.length, 0);
  assert.ok(indexPayload.files.every((file) => file.fileId && file.realPathKey && file.hash));
  assert.ok(indexPayload.files.every((file) => Number.isFinite(file.size) && Number.isFinite(file.lineCount)));
  assert.ok(indexPayload.files.some((file) => file.path === 'docs/readme.md'));
  assert.ok(indexPayload.files.some((file) => file.path === 'src/app.js'));
  assert.equal(new Set(indexPayload.files.map((file) => file.realPathKey)).size, indexPayload.files.length);
  if (linkedInsideFile) {
    assert.equal(indexPayload.files.filter((file) => file.realPathKey === indexPayload.files.find((file) => file.path === 'docs/readme.md')?.realPathKey).length, 1);
  }
  for (const expectedCodePath of [
    'src/agent.py',
    'src/server.mjs',
    'src/config.cjs',
    'web/component.tsx',
    'web/component.vue',
    'web/widget.svelte',
    'infra/main.tf',
    'infra/vars.tfvars',
    'schema.graphql',
    'schema.proto',
    'build.gradle',
    'Dockerfile.dev',
    'Makefile',
  ]) {
    assert.ok(indexPayload.files.some((file) => file.path === expectedCodePath), `${expectedCodePath} must be indexed`);
  }
  assert.ok(indexPayload.files.every((file) => !file.path.includes('\\')));
  assert.ok(indexPayload.files.every((file) => !file.path.includes('node_modules')));
  assert.ok(indexPayload.files.every((file) => !file.path.includes('.env')));
  assert.ok(indexPayload.files.every((file) => !file.path.includes('secret')));
  assert.ok(indexPayload.files.every((file) => !file.path.includes('openai.txt')));
  assert.ok(indexPayload.files.every((file) => !file.path.includes('aws.txt')));
  assert.ok(indexPayload.files.every((file) => !file.path.includes('auth.txt')));
  assert.ok(indexPayload.files.every((file) => !file.path.includes('private.pem')));
  for (const [fileName, value] of bareTokenFixtures) {
    assert.ok(indexPayload.files.every((file) => file.path !== fileName), `${fileName} must not be indexed`);
    assert.ok(indexPayload.files.every((file) => !file.textPreview.includes(value)), `${fileName} token must not leak`);
  }
  assert.ok(indexPayload.files.every((file) => !file.textPreview.includes('SHOULD_NOT_LEAK')));
  assert.ok(indexPayload.files.every((file) => !file.textPreview.includes('needle-secret')));
  assert.ok(indexPayload.files.every((file) => !file.textPreview.includes('PRIVATE KEY')));

  const entryLimitResponse = await fetch(`${projectOrigin}/api/project-index`, {
    method: 'POST',
    headers: projectPostHeaders(projectOrigin, projectToken),
    body: JSON.stringify({ rootId: cliRoot.id, path: 'entry-limit' }),
  });
  assert.equal(entryLimitResponse.status, 200);
  const entryLimitPayload = await entryLimitResponse.json();
  assert.equal(entryLimitPayload.ok, true);
  assert.equal(entryLimitPayload.meta.entriesVisited, MAX_VISITED_ENTRIES);
  assert.equal(entryLimitPayload.meta.entryLimitReached, true);
  assert.equal(entryLimitPayload.meta.filesIndexed, 0);

  const searchResponse = await fetch(`${projectOrigin}/api/project-search`, {
    method: 'POST',
    headers: projectPostHeaders(projectOrigin, projectToken),
    body: JSON.stringify({ rootId: envRoot.id, query: 'needle', limit: 5 }),
  });
  assert.equal(searchResponse.status, 200);
  const searchPayload = await searchResponse.json();
  assert.equal(searchPayload.ok, true);
  assert.equal(searchPayload.chunks.length, 0);
  assert.equal(searchPayload.meta.chunks, 0);
  assert.ok(searchPayload.meta.ranges >= 2);
  assert.ok(searchPayload.files.length >= 2);
  assert.ok(searchPayload.files[0].score > 0);
  assert.ok(searchPayload.files.every((file) => /^P\d+$/.test(file.sourceId)));
  assert.ok(searchPayload.files.every((file) => Array.isArray(file.ranges) && file.ranges.length >= 1));
  assert.ok(searchPayload.files.every((file) => file.text.toLowerCase().includes('needle') || file.path.toLowerCase().includes('needle')));
  assert.ok(searchPayload.files.every((file) => !file.path.includes('node_modules')));
  assert.ok(searchPayload.files.every((file) => !file.text.includes('needle-secret')));
  for (const value of bareTokenFixtures.values()) {
    assert.ok(searchPayload.files.every((file) => !file.text.includes(value)));
  }

  const emptyQueryResponse = await fetch(`${projectOrigin}/api/project-search`, {
    method: 'POST',
    headers: projectPostHeaders(projectOrigin, projectToken),
    body: JSON.stringify({ rootId: envRoot.id, query: '' }),
  });
  assert.equal(emptyQueryResponse.status, 400);

  const traversalApiResponse = await fetch(`${projectOrigin}/api/project-index`, {
    method: 'POST',
    headers: projectPostHeaders(projectOrigin, projectToken),
    body: JSON.stringify({ rootId: envRoot.id, path: '../outside-project' }),
  });
  assert.equal(traversalApiResponse.status, 403);

  const absoluteOutsideResponse = await fetch(`${projectOrigin}/api/project-index`, {
    method: 'POST',
    headers: projectPostHeaders(projectOrigin, projectToken),
    body: JSON.stringify({ path: join(outsideRoot, 'outside.txt') }),
  });
  assert.equal(absoluteOutsideResponse.status, 403);

  if (linkedOutside) {
    const symlinkResponse = await fetch(`${projectOrigin}/api/project-index`, {
      method: 'POST',
      headers: projectPostHeaders(projectOrigin, projectToken),
      body: JSON.stringify({ rootId: envRoot.id, path: 'linked-out' }),
    });
    assert.equal(symlinkResponse.status, 403);
  }
} finally {
  if (tempStaticServer) {
    await new Promise((resolveClose) => {
      tempStaticServer.close(resolveClose);
    });
  }
  serverProcess.kill();
  await Promise.race([
    once(serverProcess, 'exit'),
    new Promise((resolveTimer) => {
      setTimeout(resolveTimer, 1000);
    }),
  ]);
  await rm(tempRoot, { recursive: true, force: true });
  await rm(externalStaticRoot, { recursive: true, force: true });
}

console.log(JSON.stringify({
  ok: true,
  checks: [
    'safe path',
    'traversal',
    'encoded traversal',
    'encoded traversal through child process and fetch',
    'MIME',
    'HEAD without body',
    '405 through child process and fetch',
    'static secret file block',
    'static .local service file block',
    'static symlink escape block',
    `project roots from WEB_CHAT_PROJECT_ROOTS split by ${JSON.stringify(delimiter)}`,
    'project roots from CLI --project-root',
    'project index metadata and deduplicated files',
    'project index modern code file extensions',
    'project search scores and file ranges',
    'project API traversal block',
    'project API symlink escape block',
    'project API secret, binary and large file exclusions',
    'project API bare popular token exclusions',
    'project API visited entries limit',
    'project API stepwise directory walk marker',
    'project API empty roots no_project_roots',
    'project API POST token and same-origin guard',
    'mutable project root store add and dedupe',
    'project roots select guards before folder dialog',
    'project roots select ignores browser-provided path',
    'project roots select route markers',
    'generator API loopback guard',
    'generator API POST token and same-origin guard',
    'generator API binary attachments',
    'generator API 512 KB document JSON limit',
    'website ZIP path traversal block',
    'website ZIP binary attachment',
  ],
}, null, 2));
