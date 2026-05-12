import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawn } from 'node:child_process';

import { contentType, safeResolve } from '../server.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const root = resolve(__dirname, '..');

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
await writeFile(join(tempRoot, 'local_chat_ui.html'), '<!doctype html><title>ok</title>', 'utf8');

const port = 43000 + Math.floor(Math.random() * 1000);
const serverProcess = spawn(process.execPath, [resolve(root, 'server.js')], {
  cwd: tempRoot,
  env: {
    ...process.env,
    PORT: String(port),
  },
  stdio: ['ignore', 'pipe', 'pipe'],
});

let serverOutput = '';
let serverErrorOutput = '';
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
} finally {
  serverProcess.kill();
  await Promise.race([
    once(serverProcess, 'exit'),
    new Promise((resolveTimer) => {
      setTimeout(resolveTimer, 1000);
    }),
  ]);
  await rm(tempRoot, { recursive: true, force: true });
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
  ],
}, null, 2));
