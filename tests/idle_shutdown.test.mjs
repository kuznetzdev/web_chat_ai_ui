import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { createProjectRootStore, createSessionMonitor, createStaticServer } from '../server.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const root = resolve(__dirname, '..');

// ---------------------------------------------------------------------------
// Session monitor logic (deterministic clock, no timers)
// ---------------------------------------------------------------------------

{
  let clock = 1000;
  const monitor = createSessionMonitor({ idleMs: 200, startupGraceMs: 500, now: () => clock });

  assert.equal(monitor.activeSessions(), 0);
  assert.equal(monitor.shouldShutdown(), false, 'fresh server must wait for the first browser tab');

  clock = 1000 + 499;
  assert.equal(monitor.shouldShutdown(), false, 'startup grace must not expire early');

  clock = 1000 + 501;
  assert.equal(monitor.shouldShutdown(), true, 'server must stop when no tab ever connected');
}

{
  let clock = 0;
  const monitor = createSessionMonitor({ idleMs: 200, startupGraceMs: 500, now: () => clock });

  monitor.heartbeat('tab-a');
  assert.equal(monitor.activeSessions(), 1);
  assert.equal(monitor.shouldShutdown(), false);

  clock = 100;
  monitor.heartbeat('tab-b');
  assert.equal(monitor.activeSessions(), 2, 'each tab must be counted separately');

  clock = 150;
  monitor.close('tab-a');
  assert.equal(monitor.activeSessions(), 1, 'closing one tab must keep the server alive');
  assert.equal(monitor.shouldShutdown(), false);

  clock = 200;
  monitor.close('tab-b');
  assert.equal(monitor.activeSessions(), 0);
  assert.equal(monitor.shouldShutdown(), false, 'idle timeout must start after the last tab closed');

  clock = 200 + 199;
  assert.equal(monitor.shouldShutdown(), false);

  clock = 200 + 201;
  assert.equal(monitor.shouldShutdown(), true, 'server must stop after the idle timeout');
}

{
  let clock = 0;
  const monitor = createSessionMonitor({ idleMs: 200, startupGraceMs: 500, now: () => clock });

  monitor.heartbeat('tab-killed');
  clock = 201;
  assert.equal(monitor.activeSessions(), 0, 'a tab without heartbeats must expire');
  assert.equal(monitor.shouldShutdown(), true, 'a killed browser must not keep the server forever');

  monitor.heartbeat('tab-reopened');
  assert.equal(monitor.activeSessions(), 1);
  assert.equal(monitor.shouldShutdown(), false, 'a new tab must cancel the pending shutdown');
}

{
  const monitor = createSessionMonitor({ idleMs: 200, startupGraceMs: 500 });
  assert.equal(typeof monitor.snapshot().idleMs, 'number');
  assert.equal(monitor.snapshot().idleMs, 200);
  assert.equal(monitor.snapshot().startupGraceMs, 500);
}

// ---------------------------------------------------------------------------
// HTTP contract
// ---------------------------------------------------------------------------

const tempRoot = await mkdtemp(join(tmpdir(), 'web-chat-idle-'));
const projectRootsFile = join(tempRoot, '.local', 'web-chat-roots.json');

async function withServer(server, run) {
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const address = server.address();
  try {
    await run(address.port);
  } finally {
    await new Promise((resolveClose) => {
      server.close(resolveClose);
    });
  }
}

function heartbeatRequest(port, { body, headers = {}, method = 'POST', origin } = {}) {
  const requestHeaders = {
    'content-type': 'application/json',
    origin: origin === undefined ? `http://127.0.0.1:${port}` : origin,
    ...headers,
  };
  if (requestHeaders.origin === null) {
    delete requestHeaders.origin;
  }

  return fetch(`http://127.0.0.1:${port}/api/session-heartbeat`, {
    method,
    headers: requestHeaders,
    body: method === 'POST' ? JSON.stringify(body ?? {}) : undefined,
  });
}

{
  const serverWithoutMonitor = createStaticServer(root, { projectRootsFile });
  await withServer(serverWithoutMonitor, async (port) => {
    const response = await heartbeatRequest(port, { body: { sessionId: 'tab-1' } });
    assert.equal(response.status, 503, 'heartbeat must be disabled unless a session monitor is provided');
    const payload = await response.json();
    assert.equal(payload.ok, false);
    assert.equal(payload.error.code, 'idle_shutdown_disabled');
  });
}

{
  const projectRootStore = createProjectRootStore({ localFile: projectRootsFile });
  const token = projectRootStore.token;
  let clock = 0;
  const monitor = createSessionMonitor({ idleMs: 5000, startupGraceMs: 5000, now: () => clock });
  const server = createStaticServer(root, { projectRootStore, sessionMonitor: monitor });

  await withServer(server, async (port) => {
    const notAllowed = await heartbeatRequest(port, { method: 'GET' });
    assert.equal(notAllowed.status, 405, 'heartbeat must accept POST only');

    const noOrigin = await heartbeatRequest(port, { body: { sessionId: 'tab-1' }, origin: null });
    assert.equal(noOrigin.status, 403);
    assert.equal((await noOrigin.json()).error.code, 'same_origin_required');

    const foreignOrigin = await heartbeatRequest(port, {
      body: { sessionId: 'tab-1' },
      origin: 'http://127.0.0.1:1',
    });
    assert.equal(foreignOrigin.status, 403, 'a different port must be rejected');

    const wrongContentType = await heartbeatRequest(port, {
      body: { sessionId: 'tab-1' },
      headers: { 'content-type': 'text/plain' },
    });
    assert.equal(wrongContentType.status, 415);

    const badToken = await heartbeatRequest(port, {
      body: { sessionId: 'tab-1' },
      headers: { 'x-web-chat-token': 'nope' },
    });
    assert.equal(badToken.status, 403);
    assert.equal((await badToken.json()).error.code, 'bad_token');

    const missingSession = await heartbeatRequest(port, {
      body: {},
      headers: { 'x-web-chat-token': token },
    });
    assert.equal(missingSession.status, 400);
    assert.equal((await missingSession.json()).error.code, 'invalid_session');

    const headerToken = await heartbeatRequest(port, {
      body: { sessionId: 'tab-1' },
      headers: { 'x-web-chat-token': token },
    });
    assert.equal(headerToken.status, 200);
    assert.equal((await headerToken.json()).activeSessions, 1);

    // navigator.sendBeacon cannot set request headers, so the token may travel in the body.
    const bodyToken = await heartbeatRequest(port, { body: { sessionId: 'tab-2', token } });
    assert.equal(bodyToken.status, 200);
    assert.equal((await bodyToken.json()).activeSessions, 2);

    const closing = await heartbeatRequest(port, { body: { sessionId: 'tab-2', token, closing: true } });
    assert.equal(closing.status, 200);
    assert.equal((await closing.json()).activeSessions, 1);

    assert.equal(monitor.activeSessions(), 1);
  });
}

await rm(tempRoot, { recursive: true, force: true });

// ---------------------------------------------------------------------------
// Wiring markers
// ---------------------------------------------------------------------------

const serverSource = await readFile(resolve(root, 'server.js'), 'utf8');
for (const marker of [
  '/api/session-heartbeat',
  'createSessionMonitor',
  'WEB_CHAT_IDLE_SHUTDOWN_MS',
  'idle_shutdown_disabled',
]) {
  assert.ok(serverSource.includes(marker), `server must contain idle shutdown marker: ${marker}`);
}
assert.match(
  serverSource,
  /rawPath === '\/api\/session-heartbeat'[\s\S]{0,220}isLoopbackRequest/,
  'heartbeat route must stay behind the loopback guard',
);

const appSource = await readFile(resolve(root, 'src', 'app.js'), 'utf8');
for (const marker of [
  '/api/session-heartbeat',
  'sendBeacon',
  'visibilitychange',
  'pagehide',
]) {
  assert.ok(appSource.includes(marker), `client must contain heartbeat marker: ${marker}`);
}
assert.match(
  appSource,
  /\.catch\(error=>console\.warn\('Session close signal failed',error\)\)/,
  'pagehide keepalive fallback must report a rejected close signal',
);
assert.doesNotMatch(
  appSource,
  /fetch\('\/api\/session-heartbeat',[\s\S]{0,320}\.catch\(\s*\(\s*\)\s*=>\s*\{\s*\}\s*\)/,
  'pagehide keepalive fallback must not silently swallow a rejected close signal',
);

const publicApiMatch = appSource.match(/window\.LocalChatAI\.app\s*=\s*\{[\s\S]*?\};/);
assert.ok(publicApiMatch, 'public app API assignment must be present');
for (const marker of ['startSessionHeartbeat', 'sessionHeartbeat', 'stopSessionHeartbeat']) {
  assert.equal(
    publicApiMatch[0].includes(marker),
    false,
    `public app API must not expose heartbeat helper: ${marker}`,
  );
}

const launcherSource = await readFile(resolve(root, 'tools', 'start-web-chat.ps1'), 'utf8');
assert.ok(
  launcherSource.includes('WEB_CHAT_IDLE_SHUTDOWN_MS'),
  'launcher must pass the idle shutdown budget to the server process',
);
const browserHarnessSource = await readFile(resolve(root, 'tests', 'browser_harness.mjs'), 'utf8');
assert.match(browserHarnessSource, /createSessionMonitor\(\{\s*idleMs:\s*BROWSER_IDLE_SHUTDOWN_MS,[\s\S]*const server = createStaticServer\([^\n]*\{ projectRootStore, sessionMonitor, workspaceBackupDir \}\)/, 'live browser harness must expose idle shutdown while isolating workspace backups');
assert.match(
  browserHarnessSource,
  /const BROWSER_IDLE_SHUTDOWN_MS = 180_000;[\s\S]*idleShutdownMs: \$\{BROWSER_IDLE_SHUTDOWN_MS\}[\s\S]*createSessionMonitor\(\{ idleMs: BROWSER_IDLE_SHUTDOWN_MS,/,
  'monitored browser mock must expose the same positive idle shutdown budget used by its server monitor',
);
assert.match(
  browserHarnessSource,
  /mockApiInitScript\(projectRootToken\)[\s\S]*token:\s*\$\{JSON\.stringify\(projectRootToken\)\}/,
  'browser project-roots mock must expose the real server project token',
);
assert.match(
  browserHarnessSource,
  /createProjectRootStore\([\s\S]*token:\s*BROWSER_PROJECT_ROOT_TOKEN[\s\S]*createStaticServer\([\s\S]*projectRootStore,\s*sessionMonitor/,
  'browser heartbeat server and project-roots mock must share one explicit token',
);
assert.match(
  browserHarnessSource,
  /url\.pathname === '\/api\/session-heartbeat'[\s\S]*requestedAt:[\s\S]*responseStatus:[\s\S]*completedAt:/,
  'browser harness must retain bounded heartbeat request timing and response diagnostics',
);
const browserRuntimeSource = await readFile(resolve(root, 'tests', 'browser_chat_runtime.test.mjs'), 'utf8');
const browserAcceptanceChecksSource = await readFile(resolve(root, 'tests', 'browser_acceptance_checks.mjs'), 'utf8');
const browserTestNames = (await readdir(resolve(root, 'tests')))
  .filter((name) => name.startsWith('browser') && name.endsWith('.mjs'));
const browserTestSource = (await Promise.all(
  browserTestNames.map((name) => readFile(resolve(root, 'tests', name), 'utf8')),
)).join('\n');
const staleBrowserRootToken = ['mock', 'root', 'token'].join('-');
const sharedBrowserRootToken = ['browser', 'acceptance', 'root', 'token'].join('-');
assert.equal(
  browserTestSource.includes(staleBrowserRootToken),
  false,
  'browser tests must not retain the stale project-root token literal',
);
assert.equal(
  browserTestSource.split(sharedBrowserRootToken).length - 1,
  1,
  'the browser project-root token literal must exist only in its named constant declaration',
);
assert.match(
  browserAcceptanceChecksSource,
  /import\s*\{[\s\S]*BROWSER_PROJECT_ROOT_TOKEN[\s\S]*\}\s*from '\.\/browser_harness\.mjs'/,
  'browser assertions must consume the shared project-root token constant',
);
for (const marker of ['assertSessionHeartbeatLifecycle', 'sessionMonitor.activeSessions()', "new Event('pagehide')"]) {
  assert.ok(browserRuntimeSource.includes(marker), `live browser heartbeat contract marker: ${marker}`);
}
for (const marker of ['sessionMonitor.snapshot()', 'idleShutdownMs', 'visibilityState', 'heartbeatRequests']) {
  assert.ok(browserRuntimeSource.includes(marker), `live browser heartbeat failure diagnostic marker: ${marker}`);
}
assert.match(
  browserRuntimeSource,
  /page\.waitFor\([\s\S]*request\.path === '\/api\/session-heartbeat'[\s\S]*request\.completedAt !== null[\s\S]*request\.responseStatus === 200[\s\S]*new Event\('pagehide'\)/,
  'live browser test must observe a completed HTTP 200 heartbeat before checking pagehide cleanup',
);

console.log(JSON.stringify({
  ok: true,
  checks: [
    'session monitor startup grace',
    'session monitor multi-tab',
    'session monitor expiry',
    'heartbeat disabled without monitor',
    'heartbeat http contract',
    'server and client wiring',
  ],
}));
