import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdir, mkdtemp, readFile, readdir, realpath, rename, rm, symlink, unlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { delimiter, dirname, join, resolve } from 'node:path';
import { Readable } from 'node:stream';
import { fileURLToPath } from 'node:url';
import { spawn } from 'node:child_process';

import {
  contentType,
  createProjectRootStore,
  createRuntimeOriginStore,
  createStaticServer,
  safeResolve,
} from '../server.js';
import { MAX_VISITED_ENTRIES, sliceTextByLineRange } from '../src/project_files.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const root = resolve(__dirname, '..');

const projectFilesSource = await readFile(resolve(root, 'src', 'project_files.js'), 'utf8');
assert.match(projectFilesSource, /\bopendir\b/, 'project file walk must use stepwise directory reads');
assert.doesNotMatch(projectFilesSource, /\breaddir\b/, 'project file walk must not fully materialize directories');
assert.doesNotMatch(projectFilesSource, /entries\.sort\s*\(/, 'project file walk must not sort a fully materialized directory');

{
  const pastEof = sliceTextByLineRange('one\ntwo\nthree', { startLine: 10, endLine: 12, contextLines: 0 });
  assert.equal(pastEof.lineCount, 3);
  assert.equal(pastEof.startLine <= pastEof.endLine, true, 'past-EOF range must keep startLine <= endLine');
  assert.equal(pastEof.startLine, 3);
  assert.equal(pastEof.endLine, 3);
  assert.equal(pastEof.text, 'three');
  assert.equal(pastEof.requestedStartLine, 10);
  assert.equal(pastEof.requestedEndLine, 12);
}
const serverSource = await readFile(resolve(root, 'server.js'), 'utf8');
for (const marker of [
  'createProjectRootStore',
  '.local/web-chat-roots.json',
  '/api/project-roots/select',
  'X-Web-Chat-Token',
  'X-Web-Chat-Server',
  'web-chat-ai-ui',
  '/api/web-search',
  'parseDuckDuckGoHtmlResults',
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
  ['pdf.worker.min.mjs', 'text/javascript; charset=utf-8'],
  ['style.css', 'text/css; charset=utf-8'],
  ['data.json', 'application/json; charset=utf-8'],
  ['readme.md', 'text/markdown; charset=utf-8'],
  ['icon.svg', 'image/svg+xml'],
  ['image.png', 'image/png'],
  ['photo.jpg', 'image/jpeg'],
  ['photo.jpeg', 'image/jpeg'],
  ['picture.webp', 'image/webp'],
  ['favicon.ico', 'image/x-icon'],
  ['font.woff2', 'font/woff2'],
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
const storedProjectRoot = join(tempRoot, 'project-stored');
const childProjectRootsFile = join(tempRoot, '.local', 'child-web-chat-roots.json');
const outsideRoot = join(tempRoot, 'outside-project');
await mkdir(join(projectRoot, 'docs'), { recursive: true });
await mkdir(join(projectRoot, 'src'), { recursive: true });
await mkdir(join(projectRoot, 'web'), { recursive: true });
await mkdir(join(projectRoot, 'infra'), { recursive: true });
await mkdir(join(projectRoot, 'node_modules', 'hidden'), { recursive: true });
await mkdir(cliProjectRoot, { recursive: true });
await mkdir(storedProjectRoot, { recursive: true });
await mkdir(outsideRoot, { recursive: true });
await writeFile(childProjectRootsFile, `${JSON.stringify({ roots: [storedProjectRoot] }, null, 2)}\n`, 'utf8');
await writeFile(join(projectRoot, 'docs', 'readme.md'), 'Alpha needle\nsecond line\nthird line', 'utf8');
await writeFile(join(projectRoot, 'docs', 'leaky-note.md'), 'Authorization: Bearer needle-secret', 'utf8');
await writeFile(join(projectRoot, 'src', 'app.js'), 'export function run() {\n  return "needle from source";\n}\n', 'utf8');
await writeFile(join(projectRoot, 'src', 'search-repeated.js'), [
  'export const repeated = [',
  Array.from({ length: 24 }, () => '  "SearchWidget",').join('\n'),
  '];',
].join('\n'), 'utf8');
await writeFile(join(projectRoot, 'src', 'search-precise.js'), 'export const precise = "SearchWidget ranked-path anchor-signal";\n', 'utf8');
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
await writeFile(join(projectRoot, '.npmrc'), '//registry.example/:_authToken=npm-secret-token', 'utf8');
await mkdir(join(projectRoot, '.local'), { recursive: true });
await writeFile(join(projectRoot, '.local', 'service-note.txt'), 'local service secret should stay blocked', 'utf8');
await writeFile(join(projectRoot, 'secret.txt'), 'apiKey = "needle-secret"', 'utf8');
await writeFile(join(projectRoot, 'credentials.json'), '{"safe":"credential marker without secret value"}', 'utf8');
await writeFile(join(projectRoot, 'token.txt'), 'benign token-like filename without secret value', 'utf8');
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
const deepProjectDir = join(projectRoot, 'deep', 'a', 'b', 'c', 'd', 'e');
await mkdir(deepProjectDir, { recursive: true });
await writeFile(join(deepProjectDir, 'too-deep.txt'), 'needle in deep file', 'utf8');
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
    WEB_CHAT_PROJECT_ROOTS_FILE: childProjectRootsFile,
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
    if (serverProcess.exitCode !== null) {
      throw new Error(`Static server exited before readiness with code ${serverProcess.exitCode} on port ${port}. stdout: ${serverOutput}; stderr: ${serverErrorOutput}`);
    }
    try {
      const response = await fetch(`http://127.0.0.1:${port}/`, { method: 'HEAD' });
      await response.arrayBuffer();
      if (response.headers.get('x-web-chat-server') === 'web-chat-ai-ui') {
        return;
      }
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

function localJsonHeaders(origin, extras = {}) {
  return {
    Origin: origin,
    'Content-Type': 'application/json',
    ...extras,
  };
}

try {
  await waitForServer();
  tempStaticServer = createStaticServer(tempRoot);
  tempStaticServer.listen(0, '127.0.0.1');
  await once(tempStaticServer, 'listening');
  const tempStaticPort = tempStaticServer.address().port;

  const runtimeOriginStateFile = join(tempRoot, '.local', 'web-chat-origin.json');
  const runtimeOriginOutsideLocal = join(tempRoot, 'outside-origin.json');
  assert.throws(
    () => createStaticServer(tempRoot, {
      runtimeOrigin: 'https://example.test:4173/',
      runtimeOriginStateFile,
    }),
    /loopback/i,
    'runtime origin marker must refuse non-loopback origins',
  );
  assert.throws(
    () => createStaticServer(tempRoot, {
      runtimeOrigin: 'http://127.0.0.1:4173/',
      runtimeOriginStateFile: runtimeOriginOutsideLocal,
    }),
    /\.local/i,
    'runtime origin marker must refuse state files outside a .local directory',
  );

  await withListeningServer(createStaticServer(tempRoot, {
    runtimeOrigin: 'http://127.0.0.1:4173/launcher',
    runtimeOriginStateFile,
  }), async (firstOriginPort) => {
    const origin = `http://127.0.0.1:${firstOriginPort}`;
    const rootsResponse = await fetch(`${origin}/api/project-roots`);
    const rootsPayload = await rootsResponse.json();
    const response = await fetch(`${origin}/api/runtime-origin`, {
      headers: {
        Origin: origin,
        'X-Web-Chat-Token': rootsPayload.token,
      },
    });
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), {
      ok: true,
      currentOrigin: 'http://127.0.0.1:4173',
      previousOrigin: '',
      changed: false,
    }, 'first trusted launch must establish the marker without a false warning');
  });

  assert.deepEqual(
    Object.keys(JSON.parse(await readFile(runtimeOriginStateFile, 'utf8'))),
    ['origin'],
    'runtime origin marker must persist only the normalized origin',
  );

  const changedOriginServer = createStaticServer(tempRoot, {
    runtimeOrigin: 'http://127.0.0.1:4174/',
    runtimeOriginStateFile,
  });
  await withListeningServer(changedOriginServer, async (changedOriginPort) => {
    const origin = `http://127.0.0.1:${changedOriginPort}`;
    const rootsResponse = await fetch(`${origin}/api/project-roots`);
    const rootsPayload = await rootsResponse.json();
    const token = rootsPayload.token;
    const okResponse = await fetch(`${origin}/api/runtime-origin`, {
      headers: {
        Origin: origin,
        'X-Web-Chat-Token': token,
      },
    });
    assert.equal(okResponse.status, 200);
    assert.deepEqual(await okResponse.json(), {
      ok: true,
      currentOrigin: 'http://127.0.0.1:4174',
      previousOrigin: 'http://127.0.0.1:4173',
      changed: true,
    }, 'server must expose only the previous differing normalized origin');

    const headResponse = await fetch(`${origin}/api/runtime-origin`, {
      method: 'HEAD',
      headers: {
        Origin: origin,
        'X-Web-Chat-Token': token,
      },
    });
    assert.equal(headResponse.status, 200);
    assert.equal(await headResponse.text(), '', 'runtime origin HEAD must not include a response body');

    const foreignOriginResponse = await fetch(`${origin}/api/runtime-origin`, {
      headers: {
        Origin: 'http://example.test',
        'X-Web-Chat-Token': token,
      },
    });
    assert.equal(foreignOriginResponse.status, 403);
    assert.equal((await foreignOriginResponse.json()).error.code, 'same_origin_required');

    const badTokenResponse = await fetch(`${origin}/api/runtime-origin`, {
      headers: {
        Origin: origin,
        'X-Web-Chat-Token': 'wrong-token',
      },
    });
    assert.equal(badTokenResponse.status, 403);
    assert.equal((await badTokenResponse.json()).error.code, 'bad_token');

    const writeAttemptResponse = await fetch(`${origin}/api/runtime-origin`, {
      method: 'POST',
      headers: projectPostHeaders(origin, token),
      body: JSON.stringify({
        path: runtimeOriginOutsideLocal,
        chats: [{ id: 'must-not-be-written' }],
        apiKey: 'must-not-be-written',
      }),
    });
    assert.equal(writeAttemptResponse.status, 405, 'runtime origin endpoint must stay read-only');
    await assert.rejects(
      readFile(runtimeOriginOutsideLocal, 'utf8'),
      (error) => error?.code === 'ENOENT',
      'client payload must not create an arbitrary marker file',
    );

    const remoteResponse = await requestServerDirectly(changedOriginServer, {
      url: '/api/runtime-origin',
      headers: {
        host: `127.0.0.1:${changedOriginPort}`,
        origin,
        'x-web-chat-token': token,
      },
      remoteAddress: '203.0.113.25',
    });
    assert.equal(remoteResponse.status, 403);
    assert.equal(JSON.parse(remoteResponse.body).error.code, 'loopback_required');
  });

  await writeFile(runtimeOriginStateFile, '{broken marker', 'utf8');
  await withListeningServer(createStaticServer(tempRoot, {
    runtimeOrigin: 'http://localhost:4175/runtime',
    runtimeOriginStateFile,
  }), async (recoveryPort) => {
    const origin = `http://127.0.0.1:${recoveryPort}`;
    const rootsResponse = await fetch(`${origin}/api/project-roots`);
    const { token } = await rootsResponse.json();
    const response = await fetch(`${origin}/api/runtime-origin`, {
      headers: {
        Origin: origin,
        'X-Web-Chat-Token': token,
      },
    });
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), {
      ok: true,
      currentOrigin: 'http://localhost:4175',
      previousOrigin: '',
      changed: false,
    }, 'a damaged marker must be replaced without exposing untrusted content');
  });
  assert.deepEqual(
    JSON.parse(await readFile(runtimeOriginStateFile, 'utf8')),
    { origin: 'http://localhost:4175' },
    'a damaged marker must be replaced by the minimal normalized payload',
  );

  const atomicCleanupDir = join(tempRoot, 'atomic-cleanup', '.local');
  const atomicCleanupFile = join(atomicCleanupDir, 'web-chat-origin.json');
  let writtenTempFile = '';
  const forcedRenameError = Object.assign(new Error('forced atomic rename failure'), { code: 'EACCES' });
  const failingStore = createRuntimeOriginStore({
    currentOrigin: 'http://127.0.0.1:4176/',
    localFile: atomicCleanupFile,
    fileOps: {
      mkdir,
      readFile,
      async writeFile(path, data, options) {
        writtenTempFile = path;
        return writeFile(path, data, options);
      },
      async rename() {
        throw forcedRenameError;
      },
      unlink,
    },
  });
  await failingStore.ready;
  await assert.rejects(
    failingStore.getStatus(),
    (error) => error?.code === 'runtime_origin_unavailable' && error?.cause === forcedRenameError,
    'origin store must preserve an explicit safe failure after observing initialization rejection',
  );
  assert.ok(writtenTempFile, 'atomic marker write must use a temporary file before rename');
  assert.equal(
    (await readdir(atomicCleanupDir)).some((name) => name.endsWith('.tmp')),
    false,
    'failed atomic marker writes must clean their temporary file',
  );

  const lifecycleCleanupDir = join(tempRoot, 'lifecycle-cleanup', '.local');
  const lifecycleCleanupFile = join(lifecycleCleanupDir, 'web-chat-origin.json');
  const lifecycleRenameError = Object.assign(new Error('forced lifecycle rename failure'), { code: 'EACCES' });
  const lifecycleUnhandledRejections = [];
  let reportLifecycleRenameAttempt;
  const lifecycleRenameAttempted = new Promise((resolveAttempt) => {
    reportLifecycleRenameAttempt = resolveAttempt;
  });
  const onLifecycleUnhandledRejection = (reason) => {
    lifecycleUnhandledRejections.push(reason);
  };
  process.on('unhandledRejection', onLifecycleUnhandledRejection);
  try {
    const lifecycleServer = createStaticServer(tempRoot, {
      runtimeOrigin: 'http://127.0.0.1:4177/',
      runtimeOriginStateFile: lifecycleCleanupFile,
      runtimeOriginFileOps: {
        mkdir,
        readFile,
        rename: async () => {
          reportLifecycleRenameAttempt();
          throw lifecycleRenameError;
        },
        unlink,
        writeFile,
      },
    });
    await lifecycleRenameAttempted;
    await new Promise((resolveTurn) => {
      setImmediate(resolveTurn);
    });
    assert.deepEqual(
      lifecycleUnhandledRejections,
      [],
      'runtime origin initialization failure must be observed before Node emits unhandledRejection',
    );

    await withListeningServer(lifecycleServer, async (lifecyclePort) => {
      const origin = `http://127.0.0.1:${lifecyclePort}`;
      const rootsResponse = await fetch(`${origin}/api/project-roots`);
      const { token } = await rootsResponse.json();
      const response = await fetch(`${origin}/api/runtime-origin`, {
        headers: {
          Origin: origin,
          'X-Web-Chat-Token': token,
        },
      });
      assert.equal(response.status, 503);
      assert.equal(
        (await response.json()).error.code,
        'runtime_origin_unavailable',
        'marker write failure must remain visible through a safe structured endpoint error',
      );
    });
  } finally {
    process.off('unhandledRejection', onLifecycleUnhandledRejection);
  }

  await withListeningServer(createStaticServer(tempRoot, {
    webSearchProvider: async ({ query, limit }) => ({
      engine: 'test-search',
      results: [
        { title: '<b>Fresh source</b>', url: 'https://example.com/a', snippet: '<script>bad()</script> Fresh web snippet', score: 0.91 },
        { title: 'Unsafe', url: 'javascript:alert(1)', snippet: 'must be dropped' },
        { title: 'Second source', url: 'https://example.com/b', snippet: `query=${query}; limit=${limit}` },
      ],
    }),
  }), async (webPort) => {
    const origin = `http://127.0.0.1:${webPort}`;
    const okResponse = await fetch(`${origin}/api/web-search`, {
      method: 'POST',
      headers: localJsonHeaders(origin),
      body: JSON.stringify({ query: 'fresh local search', limit: 2 }),
    });
    assert.equal(okResponse.status, 200);
    const okPayload = await okResponse.json();
    assert.equal(okPayload.ok, true);
    assert.equal(okPayload.engine, 'test-search');
    assert.equal(okPayload.query, 'fresh local search');
    assert.equal(okPayload.results.length, 2);
    assert.deepEqual(okPayload.results.map((item) => item.sourceId), ['W1', 'W2']);
    assert.equal(okPayload.results[0].title, 'Fresh source');
    assert.equal(okPayload.results[0].snippet.includes('<script>'), false);
    assert.equal(okPayload.results.some((item) => item.url.startsWith('javascript:')), false);

    const emptyQueryResponse = await fetch(`${origin}/api/web-search`, {
      method: 'POST',
      headers: localJsonHeaders(origin),
      body: JSON.stringify({ query: '   ' }),
    });
    assert.equal(emptyQueryResponse.status, 400);
    assert.equal((await emptyQueryResponse.json()).error.code, 'bad_query');

    const invalidMethodResponse = await fetch(`${origin}/api/web-search`, {
      method: 'GET',
      headers: { Origin: origin },
    });
    assert.equal(invalidMethodResponse.status, 405);

    const foreignOriginResponse = await fetch(`${origin}/api/web-search`, {
      method: 'POST',
      headers: localJsonHeaders('http://evil.example'),
      body: JSON.stringify({ query: 'blocked' }),
    });
    assert.equal(foreignOriginResponse.status, 403);
    assert.equal((await foreignOriginResponse.json()).error.code, 'same_origin_required');
  });

  await withListeningServer(createStaticServer(tempRoot, {
    env: {
      WEB_CHAT_WEB_SEARCH_DOMAIN_FILTER_LIST: 'docs.example.com,*.trusted.test',
    },
    webSearchProvider: async ({ limit }) => ({
      engine: 'filtered-search',
      results: [
        { title: 'Drop outside', url: 'https://example.com/outside', snippet: 'outside domain' },
        { title: 'Docs hit', url: 'https://docs.example.com/page', snippet: 'docs domain' },
        { title: 'Trusted hit', url: 'https://api.trusted.test/guide', snippet: `trusted domain limit=${limit}` },
      ],
    }),
  }), async (filteredWebPort) => {
    const origin = `http://127.0.0.1:${filteredWebPort}`;
    const filteredResponse = await fetch(`${origin}/api/web-search`, {
      method: 'POST',
      headers: localJsonHeaders(origin),
      body: JSON.stringify({ query: 'domain filtered search', limit: 3 }),
    });
    assert.equal(filteredResponse.status, 200);
    const filteredPayload = await filteredResponse.json();
    assert.equal(filteredPayload.ok, true);
    assert.deepEqual(filteredPayload.domainFilter, ['docs.example.com', '*.trusted.test']);
    assert.deepEqual(filteredPayload.results.map((item) => item.sourceId), ['W1', 'W2']);
    assert.deepEqual(filteredPayload.results.map((item) => item.url), [
      'https://docs.example.com/page',
      'https://api.trusted.test/guide',
    ]);
    assert.equal(filteredPayload.results.some((item) => item.url.includes('example.com/outside')), false);
  });

  await withListeningServer(createStaticServer(tempRoot, {
    env: {
      WEB_CHAT_WEB_SEARCH_ENGINE: 'searxng',
      WEB_CHAT_SEARXNG_QUERY_URL: `http://127.0.0.1:${tempStaticPort}/searx/search`,
      WEB_CHAT_SEARXNG_LANGUAGE: 'ru',
    },
    fetchImpl: async (url, init = {}) => {
      const parsed = new URL(url);
      assert.equal(parsed.href.startsWith(`http://127.0.0.1:${tempStaticPort}/searx/search?`), true);
      assert.equal(parsed.searchParams.get('q'), 'searx local search');
      assert.equal(parsed.searchParams.get('format'), 'json');
      assert.equal(parsed.searchParams.get('language'), 'ru');
      assert.equal(parsed.searchParams.get('pageno'), '1');
      assert.equal(parsed.searchParams.get('categories'), 'general');
      assert.equal(init.method, 'GET');
      return new Response(JSON.stringify({
        results: [
          {
            title: 'SearXNG first',
            url: 'https://example.com/searx-a',
            content: '<b>fresh</b> searx snippet',
            publishedDate: '2026-06-30',
            score: 7,
          },
          { title: 'Drop unsafe', url: 'ftp://example.com/unsafe', content: 'drop' },
          { title: 'SearXNG second', url: 'https://example.com/searx-b', content: 'second snippet' },
        ],
      }), { status: 200, headers: { 'content-type': 'application/json' } });
    },
  }), async (searxPort) => {
    const origin = `http://127.0.0.1:${searxPort}`;
    const searxResponse = await fetch(`${origin}/api/web-search`, {
      method: 'POST',
      headers: localJsonHeaders(origin),
      body: JSON.stringify({ query: 'searx local search', limit: 2 }),
    });
    assert.equal(searxResponse.status, 200);
    const searxPayload = await searxResponse.json();
    assert.equal(searxPayload.ok, true);
    assert.equal(searxPayload.engine, 'searxng');
    assert.equal(searxPayload.results.length, 2);
    assert.deepEqual(searxPayload.results.map((item) => item.sourceId), ['W1', 'W2']);
    assert.deepEqual(searxPayload.results.map((item) => item.url), ['https://example.com/searx-a', 'https://example.com/searx-b']);
    assert.equal(searxPayload.results[0].snippet, 'fresh searx snippet');
    assert.equal(searxPayload.results[0].publishedAt, '2026-06-30');
  });

  await withListeningServer(createStaticServer(tempRoot, {
    env: {
      WEB_CHAT_WEB_SEARCH_ENGINE: 'searxng',
      WEB_CHAT_SEARXNG_QUERY_URL: '',
    },
    fetchImpl: async () => {
      throw new Error('default DuckDuckGo fallback must not be called by missing SearXNG config test');
    },
  }), async (missingSearxPort) => {
    const origin = `http://127.0.0.1:${missingSearxPort}`;
    const missingConfigResponse = await fetch(`${origin}/api/web-search`, {
      method: 'POST',
      headers: localJsonHeaders(origin),
      body: JSON.stringify({ query: 'missing searx config' }),
    });
    assert.equal(missingConfigResponse.status, 502);
    assert.equal((await missingConfigResponse.json()).error.code, 'web_search_provider_not_configured');
  });

  const directWebServer = createStaticServer(tempRoot, {
    webSearchProvider: async () => ({ engine: 'unused', results: [] }),
  });
  const remoteWebResponse = await requestServerDirectly(directWebServer, {
    url: '/api/web-search',
    method: 'POST',
    remoteAddress: '10.0.0.10',
    headers: {
      host: '127.0.0.1:4173',
      ...localJsonHeaders('http://127.0.0.1:4173'),
    },
    body: JSON.stringify({ query: 'remote blocked' }),
  });
  assert.equal(remoteWebResponse.status, 403);
  assert.equal(JSON.parse(remoteWebResponse.body).error.code, 'loopback_required');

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
  const cancelExistingRoot = join(tempRoot, 'cancel-existing-repo');
  const selectableStoreFile = join(tempRoot, '.local', 'selectable-web-chat-roots.json');
  await mkdir(selectableRoot, { recursive: true });
  await mkdir(cancelExistingRoot, { recursive: true });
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
    const remoteProjectApiResponse = await requestServerDirectly(directProjectServer, {
      url: '/api/project-index',
      method: 'POST',
      headers: {
        host: `127.0.0.1:${selectPort}`,
        origin,
        'content-type': 'application/json',
        'x-web-chat-token': token,
      },
      remoteAddress: '10.0.0.2',
      body: '{}',
    });
    assert.equal(remoteProjectApiResponse.status, 403);
    assert.equal(JSON.parse(remoteProjectApiResponse.body).error.code, 'loopback_required');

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

    // Large project API requests must be rejected before indexing work starts.
    const largeProjectIndexResponse = await fetch(`${origin}/api/project-index`, {
      method: 'POST',
      headers: projectPostHeaders(origin, token),
      body: JSON.stringify({ padding: 'x'.repeat(70 * 1024) }),
    });
    assert.equal(largeProjectIndexResponse.status, 413);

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

  let cancelFolderDialogCalls = 0;
  const cancelStore = createProjectRootStore({
    env: {},
    argv: ['--project-root', cancelExistingRoot],
    cwd: tempRoot,
    localFile: join(tempRoot, '.local', 'cancel-web-chat-roots.json'),
    selectProjectRoot: async () => {
      cancelFolderDialogCalls += 1;
      return null;
    },
  });
  await withListeningServer(createStaticServer(tempRoot, { projectRootStore: cancelStore }), async (cancelPort) => {
    const origin = `http://127.0.0.1:${cancelPort}`;
    const rootsResponse = await fetch(`${origin}/api/project-roots`);
    assert.equal(rootsResponse.status, 200);
    const rootsPayload = await rootsResponse.json();
    const cancelResponse = await fetch(`${origin}/api/project-roots/select`, {
      method: 'POST',
      headers: projectPostHeaders(origin, rootsPayload.token),
      body: '{}',
    });
    assert.equal(cancelResponse.status, 200);
    const cancelPayload = await cancelResponse.json();
    const cancelExistingRealPath = await realpath(cancelExistingRoot);
    assert.equal(cancelPayload.ok, true);
    assert.equal(cancelPayload.cancelled, true);
    assert.equal(cancelPayload.roots.length, 1);
    assert.equal(cancelPayload.roots[0].path, cancelExistingRealPath);
    assert.equal(cancelFolderDialogCalls, 1);
  });

  const getRootResponse = await fetch(`http://127.0.0.1:${port}/`);
  const getRootBody = await getRootResponse.text();
  assert.equal(getRootResponse.status, 200);
  assert.equal(getRootResponse.headers.get('content-type'), 'text/html; charset=utf-8');
  assert.equal(getRootResponse.headers.get('cache-control'), 'no-store, no-cache, must-revalidate, max-age=0, proxy-revalidate');
  assert.equal(getRootResponse.headers.get('x-content-type-options'), 'nosniff');
  assert.equal(getRootResponse.headers.get('x-web-chat-server'), 'web-chat-ai-ui');
  assert.equal(getRootBody.includes('<!DOCTYPE html>') || getRootBody.includes('<!doctype html>'), true);
  assert.equal(getRootBody.includes('<title>Local Chat AI UI</title>'), true);
  assert.equal(getRootBody.includes('id="app"'), true);

  const fontResponse = await fetch(`http://127.0.0.1:${port}/assets/fonts/onest-cyrillic-wght-normal.woff2`);
  assert.equal(fontResponse.status, 200);
  assert.equal(fontResponse.headers.get('content-type'), 'font/woff2');
  assert.equal((await fontResponse.arrayBuffer()).byteLength, 15860);

  const headResponse = await fetch(`http://127.0.0.1:${port}/`, { method: 'HEAD' });
  assert.equal(headResponse.status, 200);
  assert.equal(headResponse.headers.get('cache-control'), 'no-store, no-cache, must-revalidate, max-age=0, proxy-revalidate');
  assert.equal(headResponse.headers.get('pragma'), 'no-cache');
  assert.equal(headResponse.headers.get('expires'), '0');
  assert.equal(headResponse.headers.get('x-content-type-options'), 'nosniff');
  assert.equal(headResponse.headers.get('x-web-chat-server'), 'web-chat-ai-ui');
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
  const expectedEnvRoot = await realpath(projectRoot);
  const expectedCliRoot = await realpath(cliProjectRoot);
  const expectedStoredRoot = await realpath(storedProjectRoot);
  const envRoot = rootsPayload.roots.find((item) => item.path === expectedEnvRoot);
  const cliRoot = rootsPayload.roots.find((item) => item.path === expectedCliRoot);
  const storedRoot = rootsPayload.roots.find((item) => item.path === expectedStoredRoot);
  const rootsDiagnostic = `rootsPayload=${JSON.stringify(rootsPayload)}; serverErrorOutput=${serverErrorOutput}; port=${port}`;
  assert.ok(envRoot, `WEB_CHAT_PROJECT_ROOTS root must be exposed; ${rootsDiagnostic}`);
  assert.ok(cliRoot, `--project-root root must be exposed; ${rootsDiagnostic}`);
  assert.ok(storedRoot, `WEB_CHAT_PROJECT_ROOTS_FILE root must be exposed; ${rootsDiagnostic}`);
  assert.equal(envRoot.id, 'R1');
  assert.equal(cliRoot.id, 'R2');
  assert.equal(storedRoot.id, 'R3');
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
  const indexedReadme = indexPayload.files.find((file) => file.path === 'docs/readme.md');
  assert.ok(indexedReadme);
  assert.match(indexedReadme.textPreview, /Alpha needle/);
  assert.ok(indexPayload.files.every((file) => typeof file.textPreview === 'string' && file.textPreview.trim().length > 0));
  assert.equal(indexPayload.files.every((file) => Object.hasOwn(file, 'realPath') === false), true);
  assert.equal(typeof indexPayload.meta.indexFingerprint, 'string');
  assert.equal(typeof indexPayload.meta.scanFingerprint, 'string');
  assert.equal(indexPayload.meta.scanFingerprint, indexPayload.meta.indexFingerprint);
  assert.equal(indexPayload.meta.scanCacheHit, false);
  assert.ok(indexPayload.meta.chunks > 0);
  assert.ok(indexPayload.meta.bytesIndexed > 0);
  assert.ok(indexPayload.meta.entriesVisited > 0);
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

  const scopedIndexResponse = await fetch(`${projectOrigin}/api/project-index`, {
    method: 'POST',
    headers: projectPostHeaders(projectOrigin, projectToken),
    body: JSON.stringify({ rootId: envRoot.id, path: 'src' }),
  });
  assert.equal(scopedIndexResponse.status, 200);
  const scopedIndexPayload = await scopedIndexResponse.json();
  assert.equal(scopedIndexPayload.ok, true);
  assert.equal(scopedIndexPayload.root.id, envRoot.id);
  assert.equal(scopedIndexPayload.target.path, 'src');
  assert.ok(scopedIndexPayload.files.length >= 2);
  assert.ok(scopedIndexPayload.files.every((file) => file.path.startsWith('src/')));
  assert.ok(scopedIndexPayload.files.some((file) => file.path === 'src/app.js'));
  assert.equal(scopedIndexPayload.files.some((file) => file.path === 'docs/readme.md'), false);
  assert.equal(scopedIndexPayload.chunks.length, 0);
  assert.equal(scopedIndexPayload.meta.scanCacheHit, false);

  assert.ok(indexPayload.files.every((file) => !file.path.includes('node_modules')));
  assert.ok(indexPayload.files.every((file) => !file.path.includes('.env')));
  assert.ok(indexPayload.files.every((file) => !file.path.includes('secret')));
  assert.ok(indexPayload.files.every((file) => !file.path.includes('credentials.json')));
  assert.ok(indexPayload.files.every((file) => !file.path.includes('token.txt')));
  assert.ok(indexPayload.files.every((file) => file.path !== 'docs/leaky-note.md'));
  assert.ok(indexPayload.files.every((file) => file.path !== 'binary.bin'));
  assert.ok(indexPayload.files.every((file) => file.path !== 'large.txt'));
  assert.ok(indexPayload.files.every((file) => !file.path.includes('openai.txt')));
  assert.ok(indexPayload.files.every((file) => !file.path.includes('aws.txt')));
  assert.ok(indexPayload.files.every((file) => !file.path.includes('auth.txt')));
  assert.ok(indexPayload.files.every((file) => !file.path.includes('private.pem')));
  assert.ok(indexPayload.meta.filesSkipped > 0);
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

  const emptySearchQueryResponse = await fetch(`${projectOrigin}/api/project-search`, {
    method: 'POST',
    headers: projectPostHeaders(projectOrigin, projectToken),
    body: JSON.stringify({ rootId: envRoot.id, query: '   ' }),
  });
  assert.equal(emptySearchQueryResponse.status, 400);
  assert.equal((await emptySearchQueryResponse.json()).error.code, 'bad_query');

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
  assert.equal(searchPayload.meta.scanCacheHit, true);
  assert.equal(searchPayload.meta.scanFingerprint, indexPayload.meta.scanFingerprint);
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

  const rootPathSearchResponse = await fetch(`${projectOrigin}/api/project-search`, {
    method: 'POST',
    headers: projectPostHeaders(projectOrigin, projectToken),
    body: JSON.stringify({ rootPath: projectRoot, query: 'Alpha needle', limit: 2 }),
  });
  assert.equal(rootPathSearchResponse.status, 200);
  const rootPathSearchPayload = await rootPathSearchResponse.json();
  assert.equal(rootPathSearchPayload.ok, true);
  assert.equal(rootPathSearchPayload.root.id, envRoot.id);
  assert.equal(rootPathSearchPayload.files[0].path, 'docs/readme.md');

  const rootAliasSearchResponse = await fetch(`${projectOrigin}/api/project-search`, {
    method: 'POST',
    headers: projectPostHeaders(projectOrigin, projectToken),
    body: JSON.stringify({ root: projectRoot, query: 'Alpha needle', limit: 2 }),
  });
  assert.equal(rootAliasSearchResponse.status, 200);
  assert.equal((await rootAliasSearchResponse.json()).root.id, envRoot.id);

  const unknownRootPathSearchResponse = await fetch(`${projectOrigin}/api/project-search`, {
    method: 'POST',
    headers: projectPostHeaders(projectOrigin, projectToken),
    body: JSON.stringify({ rootPath: outsideRoot, query: 'needle' }),
  });
  assert.equal(unknownRootPathSearchResponse.status, 403);
  assert.equal((await unknownRootPathSearchResponse.json()).error.code, 'root_not_allowed');

  const multiTermSearchResponse = await fetch(`${projectOrigin}/api/project-search`, {
    method: 'POST',
    headers: projectPostHeaders(projectOrigin, projectToken),
    body: JSON.stringify({ rootId: envRoot.id, query: 'SearchWidget ranked-path anchor-signal', limit: 5 }),
  });
  assert.equal(multiTermSearchResponse.status, 200);
  const multiTermSearchPayload = await multiTermSearchResponse.json();
  assert.equal(multiTermSearchPayload.ok, true);
  assert.equal(multiTermSearchPayload.chunks.length, 0);
  assert.equal(multiTermSearchPayload.meta.scanCacheHit, true);
  assert.equal(multiTermSearchPayload.files[0].path, 'src/search-precise.js');
  assert.match(multiTermSearchPayload.files[0].text, /SearchWidget ranked-path anchor-signal/);

  async function postProjectRead(body) {
    return fetch(`${projectOrigin}/api/project-read`, {
      method: 'POST',
      headers: projectPostHeaders(projectOrigin, projectToken),
      body: JSON.stringify(body),
    });
  }

  async function assertProjectReadError(body, status, code) {
    const response = await postProjectRead(body);
    assert.equal(response.status, status, `${code} HTTP status`);
    const payload = await response.json();
    assert.equal(payload.ok, false, `${code} ok flag`);
    assert.equal(payload.error.code, code);
    assert.equal(typeof payload.error.message, 'string');
    assert.doesNotMatch(JSON.stringify(payload), /needle-secret|SHOULD_NOT_LEAK|PRIVATE KEY|outside allowlist/i);
  }

  const readResponse = await postProjectRead({ rootId: envRoot.id, path: 'docs/readme.md', maxBytes: 4096 });
  assert.equal(readResponse.status, 200);
  const readPayload = await readResponse.json();
  assert.equal(readPayload.ok, true);
  assert.equal(readPayload.file.path, 'docs/readme.md');
  assert.match(readPayload.file.text, /Alpha needle/);
  assert.equal(readPayload.readOnly, true);
  assert.ok(readPayload.meta && Number.isFinite(readPayload.meta.bytesRead));

  const rangedReadResponse = await postProjectRead({ rootId: envRoot.id, path: 'docs/readme.md', startLine: 2, endLine: 2, contextLines: 1, maxBytes: 4096 });
  assert.equal(rangedReadResponse.status, 200);
  const rangedReadPayload = await rangedReadResponse.json();
  assert.equal(rangedReadPayload.ok, true);
  assert.equal(rangedReadPayload.file.path, 'docs/readme.md');
  assert.equal(rangedReadPayload.file.startLine, 1);
  assert.equal(rangedReadPayload.file.endLine, 3);
  assert.equal(rangedReadPayload.file.lineCount >= rangedReadPayload.file.endLine, true);
  assert.match(rangedReadPayload.file.text, /Alpha needle/);
  assert.equal(rangedReadPayload.file.text.split(/\r?\n/).length, 3);
  assert.equal(rangedReadPayload.meta.ranged, true);
  assert.equal(rangedReadPayload.meta.requestedStartLine, 2);
  assert.equal(rangedReadPayload.meta.requestedEndLine, 2);
  assert.equal(rangedReadPayload.meta.contextLines, 1);

  const rootPathReadResponse = await postProjectRead({ rootPath: projectRoot, path: 'docs/readme.md', maxBytes: 4096 });
  assert.equal(rootPathReadResponse.status, 200);
  assert.equal((await rootPathReadResponse.json()).root.id, envRoot.id);

  await assertProjectReadError({ rootId: 'R999', path: 'docs/readme.md' }, 403, 'not_allowed');
  await assertProjectReadError({ rootId: envRoot.id, path: '../outside-project/outside.txt' }, 403, 'not_allowed');
  await assertProjectReadError({ rootId: envRoot.id, path: 'missing.md' }, 404, 'not_found');
  await assertProjectReadError({ rootId: envRoot.id, path: 'large.txt', maxBytes: 4096 }, 413, 'too_large');
  await assertProjectReadError({ rootId: envRoot.id, path: 'binary.bin' }, 415, 'binary_or_secret');
  await assertProjectReadError({ rootId: envRoot.id, path: '.env.local' }, 415, 'binary_or_secret');
  await assertProjectReadError({ rootId: envRoot.id, path: '.npmrc' }, 415, 'binary_or_secret');
  await assertProjectReadError({ rootId: envRoot.id, path: '.local/service-note.txt' }, 415, 'binary_or_secret');
  await assertProjectReadError({ rootId: envRoot.id, path: 'secret.txt' }, 415, 'binary_or_secret');
  await assertProjectReadError({ rootId: envRoot.id, path: 'docs/leaky-note.md' }, 415, 'binary_or_secret');
  await assertProjectReadError({ rootId: envRoot.id, path: 'private.pem' }, 415, 'binary_or_secret');
  await assertProjectReadError({ rootId: envRoot.id, path: 'deep/a/b/c/d/e/too-deep.txt', maxDepth: 3 }, 403, 'depth_limit');

  const readOnlyBefore = await readFile(join(projectRoot, 'docs', 'readme.md'), 'utf8');
  await assertProjectReadError({
    rootId: envRoot.id,
    path: 'docs/readme.md',
    mode: 'write',
  }, 403, 'not_allowed');
  await assertProjectReadError({
    rootId: envRoot.id,
    path: 'docs/readme.md',
    write: true,
    content: 'MUST_NOT_WRITE',
  }, 403, 'not_allowed');
  const readOnlyAfter = await readFile(join(projectRoot, 'docs', 'readme.md'), 'utf8');
  assert.equal(readOnlyAfter, readOnlyBefore);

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

  const searchOutsideResponse = await fetch(`${projectOrigin}/api/project-search`, {
    method: 'POST',
    headers: projectPostHeaders(projectOrigin, projectToken),
    body: JSON.stringify({ rootId: envRoot.id, path: join(outsideRoot, 'outside.txt'), query: 'needle' }),
  });
  assert.equal(searchOutsideResponse.status, 403);

  if (linkedOutside) {
    await assertProjectReadError({ rootId: envRoot.id, path: 'linked-out/outside.txt' }, 403, 'not_allowed');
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
    'GET root html',
    'HEAD without body',
    '405 through child process and fetch',
    'static secret file block',
    'static .local service file block',
    'static symlink escape block',
    `project roots from WEB_CHAT_PROJECT_ROOTS split by ${JSON.stringify(delimiter)}`,
    'project roots from CLI --project-root',
    'project index metadata and deduplicated files',
    'project index scoped path and public file shape',
    'project index modern code file extensions',
    'project search rejects empty query',
    'project search scores and file ranges',
    'project search rewards multi-term coverage',
    'project read-on-demand read-only file contract',
    'project read-on-demand blocks write mode and secret content',
    'project read-on-demand structured safe errors',
    'project path allowlist rootPath and search outside block',
    'project API traversal block',
    'project API symlink escape block',
    'project API secret, binary and large file exclusions',
    'project API bare popular token exclusions',
    'project API visited entries limit',
    'project API stepwise directory walk marker',
    'project API empty roots no_project_roots',
    'project API loopback-only guard',
    'project API POST token and same-origin guard',
    'mutable project root store add and dedupe',
    'project roots select guards before folder dialog',
    'project roots select ignores browser-provided path',
    'project roots select cancel returns existing roots',
    'project roots select route markers',
    'web search SearXNG provider contract',
    'web search domain filter allowlist',
    'web search provider missing config error',
  ],
}, null, 2));
