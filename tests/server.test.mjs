import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { delimiter, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawn } from 'node:child_process';

import { contentType, createStaticServer, safeResolve } from '../server.js';
import { MAX_VISITED_ENTRIES } from '../src/project_files.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const root = resolve(__dirname, '..');

const projectFilesSource = await readFile(resolve(root, 'src', 'project_files.js'), 'utf8');
assert.match(projectFilesSource, /\bopendir\b/, 'project file walk must use stepwise directory reads');
assert.doesNotMatch(projectFilesSource, /\breaddir\b/, 'project file walk must not fully materialize directories');
assert.doesNotMatch(projectFilesSource, /entries\.sort\s*\(/, 'project file walk must not sort a fully materialized directory');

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
await writeFile(join(tempRoot, 'private.key'), 'STATIC_PRIVATE_KEY=1', 'utf8');
await writeFile(join(externalStaticRoot, 'outside-static.txt'), 'needle outside static root', 'utf8');
const projectRoot = join(tempRoot, 'project-a');
const cliProjectRoot = join(tempRoot, 'project-cli');
const outsideRoot = join(tempRoot, 'outside-project');
await mkdir(join(projectRoot, 'docs'), { recursive: true });
await mkdir(join(projectRoot, 'src'), { recursive: true });
await mkdir(join(projectRoot, 'node_modules', 'hidden'), { recursive: true });
await mkdir(cliProjectRoot, { recursive: true });
await mkdir(outsideRoot, { recursive: true });
await writeFile(join(projectRoot, 'docs', 'readme.md'), 'Alpha needle\nsecond line\nthird line', 'utf8');
await writeFile(join(projectRoot, 'src', 'app.js'), 'export function run() {\n  return "needle from source";\n}\n', 'utf8');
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

try {
  await waitForServer();
  tempStaticServer = createStaticServer(tempRoot);
  tempStaticServer.listen(0, '127.0.0.1');
  await once(tempStaticServer, 'listening');
  const tempStaticPort = tempStaticServer.address().port;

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

  for (const blockedStaticPath of ['/.env', '/.envproduction', '/.npmrc', '/.git/config', '/private.key', '/project-a/.env.local']) {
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

  const indexResponse = await fetch(`http://127.0.0.1:${port}/api/project-index`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ rootId: envRoot.id }),
  });
  assert.equal(indexResponse.status, 200);
  const indexPayload = await indexResponse.json();
  assert.equal(indexPayload.ok, true);
  assert.equal(indexPayload.root.id, envRoot.id);
  assert.ok(indexPayload.meta.filesIndexed >= 2);
  assert.ok(indexPayload.chunks.length >= 2);
  assert.ok(indexPayload.chunks.every((chunk) => /^P\d+$/.test(chunk.sourceId)));
  assert.ok(indexPayload.chunks.every((chunk) => Number.isFinite(chunk.score)));
  assert.ok(indexPayload.chunks.every((chunk) => chunk.startLine >= 1 && chunk.endLine >= chunk.startLine));
  assert.ok(indexPayload.chunks.some((chunk) => chunk.path === 'docs/readme.md'));
  assert.ok(indexPayload.chunks.some((chunk) => chunk.path === 'src/app.js'));
  assert.ok(indexPayload.chunks.every((chunk) => !chunk.path.includes('\\')));
  assert.ok(indexPayload.chunks.every((chunk) => !chunk.path.includes('node_modules')));
  assert.ok(indexPayload.chunks.every((chunk) => !chunk.path.includes('.env')));
  assert.ok(indexPayload.chunks.every((chunk) => !chunk.path.includes('secret')));
  assert.ok(indexPayload.chunks.every((chunk) => !chunk.path.includes('openai.txt')));
  assert.ok(indexPayload.chunks.every((chunk) => !chunk.path.includes('aws.txt')));
  assert.ok(indexPayload.chunks.every((chunk) => !chunk.path.includes('auth.txt')));
  assert.ok(indexPayload.chunks.every((chunk) => !chunk.path.includes('private.pem')));
  for (const [fileName, value] of bareTokenFixtures) {
    assert.ok(indexPayload.chunks.every((chunk) => chunk.path !== fileName), `${fileName} must not be indexed`);
    assert.ok(indexPayload.chunks.every((chunk) => !chunk.text.includes(value)), `${fileName} token must not leak`);
  }
  assert.ok(indexPayload.chunks.every((chunk) => !chunk.text.includes('SHOULD_NOT_LEAK')));
  assert.ok(indexPayload.chunks.every((chunk) => !chunk.text.includes('needle-secret')));
  assert.ok(indexPayload.chunks.every((chunk) => !chunk.text.includes('PRIVATE KEY')));

  const entryLimitResponse = await fetch(`http://127.0.0.1:${port}/api/project-index`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ rootId: cliRoot.id, path: 'entry-limit' }),
  });
  assert.equal(entryLimitResponse.status, 200);
  const entryLimitPayload = await entryLimitResponse.json();
  assert.equal(entryLimitPayload.ok, true);
  assert.equal(entryLimitPayload.meta.entriesVisited, MAX_VISITED_ENTRIES);
  assert.equal(entryLimitPayload.meta.entryLimitReached, true);
  assert.equal(entryLimitPayload.meta.filesIndexed, 0);

  const searchResponse = await fetch(`http://127.0.0.1:${port}/api/project-search`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ rootId: envRoot.id, query: 'needle', limit: 5 }),
  });
  assert.equal(searchResponse.status, 200);
  const searchPayload = await searchResponse.json();
  assert.equal(searchPayload.ok, true);
  assert.ok(searchPayload.chunks.length >= 2);
  assert.ok(searchPayload.chunks[0].score > 0);
  assert.ok(searchPayload.chunks.every((chunk) => chunk.text.toLowerCase().includes('needle') || chunk.path.toLowerCase().includes('needle')));
  assert.ok(searchPayload.chunks.every((chunk) => !chunk.path.includes('node_modules')));
  assert.ok(searchPayload.chunks.every((chunk) => !chunk.text.includes('needle-secret')));
  for (const value of bareTokenFixtures.values()) {
    assert.ok(searchPayload.chunks.every((chunk) => !chunk.text.includes(value)));
  }

  const emptyQueryResponse = await fetch(`http://127.0.0.1:${port}/api/project-search`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ rootId: envRoot.id, query: '' }),
  });
  assert.equal(emptyQueryResponse.status, 400);

  const traversalApiResponse = await fetch(`http://127.0.0.1:${port}/api/project-index`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ rootId: envRoot.id, path: '../outside-project' }),
  });
  assert.equal(traversalApiResponse.status, 403);

  const absoluteOutsideResponse = await fetch(`http://127.0.0.1:${port}/api/project-index`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ path: join(outsideRoot, 'outside.txt') }),
  });
  assert.equal(absoluteOutsideResponse.status, 403);

  if (linkedOutside) {
    const symlinkResponse = await fetch(`http://127.0.0.1:${port}/api/project-index`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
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
    'static symlink escape block',
    `project roots from WEB_CHAT_PROJECT_ROOTS split by ${JSON.stringify(delimiter)}`,
    'project roots from CLI --project-root',
    'project index metadata and P* chunks',
    'project search scores and chunks',
    'project API traversal block',
    'project API symlink escape block',
    'project API secret, binary and large file exclusions',
    'project API bare popular token exclusions',
    'project API visited entries limit',
    'project API stepwise directory walk marker',
  ],
}, null, 2));
