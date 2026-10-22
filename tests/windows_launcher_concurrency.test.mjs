import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createServer } from 'node:net';
import { cp, mkdir, mkdtemp, readFile, realpath, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

if (process.platform !== 'win32') {
  console.log('SKIP: Windows PowerShell 5.1 launcher concurrency requires Windows');
  process.exit(0);
}

const root = process.env.WEB_CHAT_LAUNCHER_TEST_SOURCE
  ? resolve(process.env.WEB_CHAT_LAUNCHER_TEST_SOURCE)
  : resolve(dirname(fileURLToPath(import.meta.url)), '..');
const sourceNodePath = process.env.WEB_CHAT_LAUNCHER_TEST_SOURCE
  ? join(root, 'runtime', 'node', 'node.exe')
  : process.execPath;
const portableRoot = await mkdtemp(join(tmpdir(), 'web-chat-concurrent-'));
const nodePath = join(portableRoot, 'runtime', 'node', 'node.exe');
const powershell = join(process.env.SystemRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
const launchEnvironment = { ...process.env, PORT: '', WEB_CHAT_CONCURRENT_NODE: nodePath, WEB_CHAT_CONCURRENT_ROOT: portableRoot };
const fixtureUrls = new Set();
let heartbeatBusy = false;
const canonicalOccupierSockets = new Set();
const canonicalOccupier = createServer((socket) => {
  canonicalOccupierSockets.add(socket);
  socket.once('close', () => canonicalOccupierSockets.delete(socket));
});
const canonicalOccupierOwned = await new Promise((resolveListen) => {
  canonicalOccupier.once('error', () => resolveListen(false));
  canonicalOccupier.listen(4173, '127.0.0.1', () => resolveListen(true));
});
const heartbeatTimer = setInterval(async () => {
  if (heartbeatBusy) return;
  heartbeatBusy = true;
  try {
    for (const url of fixtureUrls) {
      const origin = new URL(url).origin;
      const config = await fetch(origin + '/api/project-roots', { signal: AbortSignal.timeout(1000) }).then((response) => response.json());
      await fetch(origin + '/api/session-heartbeat', {
        method: 'POST', signal: AbortSignal.timeout(1000),
        headers: { origin, 'content-type': 'application/json', 'x-web-chat-token': config.token },
        body: JSON.stringify({ sessionId: 'launcher-concurrency-fixture' }),
      });
    }
  } catch (error) {
    if (!(error instanceof TypeError) && error.name !== 'TimeoutError') throw error;
  } finally { heartbeatBusy = false; }
}, 300);

function run(file, args) {
  return new Promise((resolveRun, reject) => {
    const child = spawn(file, args, { cwd: portableRoot, env: launchEnvironment, windowsHide: true });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (chunk) => {
      stdout += chunk;
      const url = stdout.match(/WEB_CHAT_URL=(http[^\s]+)/)?.[1];
      if (url) fixtureUrls.add(url);
    });
    child.stderr.on('data', (chunk) => { stderr += chunk; });
    const timeout = setTimeout(() => { child.kill(); reject(new Error(`Launcher timeout: ${stderr}`)); }, 90000);
    child.once('error', (error) => { clearTimeout(timeout); reject(error); });
    // Detached server descendants can inherit pipe handles; launcher exit is the contract.
    child.once('exit', (code) => {
      clearTimeout(timeout);
      child.stdout.destroy();
      child.stderr.destroy();
      resolveRun({ code, stdout, stderr });
    });
  });
}

const psArgs = ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-STA'];
const ownProcesses = "@(Get-CimInstance Win32_Process -Filter \"Name = 'node.exe'\" | Where-Object { $_.ExecutablePath -eq $env:WEB_CHAT_CONCURRENT_NODE -and $_.CommandLine -match 'server\\.js' })";

let primaryFailure = null;
try {
  await mkdir(join(portableRoot, 'tools'));
  await mkdir(dirname(nodePath), { recursive: true });
  await Promise.all([
    cp(sourceNodePath, nodePath),
    ...['src', 'server.js', 'package.json', 'local_chat_ui.html', 'Запустить Web Chat.cmd'].map((path) =>
      cp(join(root, path), join(portableRoot, path), { recursive: true, preserveTimestamps: true })),
    cp(join(root, 'tools', 'start-web-chat.ps1'), join(portableRoot, 'tools', 'start-web-chat.ps1')),
    cp(join(root, 'tools', 'stop-web-chat.ps1'), join(portableRoot, 'tools', 'stop-web-chat.ps1')),
  ]);
  // Win32_Process.ExecutablePath is canonical, but Windows TEMP can use a short 8.3 alias.
  // Compare canonical binary paths, not a textual spelling of the same file.
  launchEnvironment.WEB_CHAT_CONCURRENT_NODE = await realpath(nodePath);

  // Both entry points reach the same launcher before either has published metadata.
  const launches = await Promise.all([
    run(powershell, [...psArgs, '-Command', "& (Get-ChildItem -LiteralPath $env:WEB_CHAT_CONCURRENT_ROOT -Filter '*.cmd').FullName --diagnostic; exit $LASTEXITCODE"]),
    run(powershell, [...psArgs, '-File', join(portableRoot, 'tools', 'start-web-chat.ps1'), '--diagnostic']),
  ]);
  const urls = launches.map((result) => result.stdout.match(/WEB_CHAT_URL=(http[^\s]+)/)?.[1]);
  const metadata = JSON.parse((await readFile(join(portableRoot, '.local', 'web-chat.json'), 'utf8')).replace(/^\uFEFF/, ''));
  const inspection = await run(powershell, [...psArgs, '-Command', `${ownProcesses} | Select-Object -ExpandProperty ProcessId`]);
  const pids = inspection.stdout.trim().split(/\s+/).filter(Boolean).map(Number);
  console.log(JSON.stringify({ launches: launches.map(({ code }) => code), urls, pids, metadataPid: metadata.pid, metadataUrl: metadata.url }));
  if(!pids.length){
    const diagnosis = await run(powershell,[...psArgs,'-Command',
      `Get-CimInstance Win32_Process -Filter "ProcessId = ${Number(metadata.pid)}" | Select-Object ProcessId,ExecutablePath,CommandLine | ConvertTo-Json -Compress`]);
    console.error('Owned server process diagnostic:',JSON.stringify({ expectedPath: launchEnvironment.WEB_CHAT_CONCURRENT_NODE, inspection: inspection.stdout, inspectionError: inspection.stderr, process: diagnosis.stdout, diagnosticError: diagnosis.stderr }));
  }
  for (const result of launches) assert.equal(result.code, 0, result.stderr);
  assert.ok(urls.every(Boolean), 'both launchers must return a ready URL');
  assert.equal(new Set(urls).size, 1, 'concurrent entry points must reuse one URL');
  assert.deepEqual(pids, [metadata.pid], 'one owned server must exist and match published metadata');
  assert.equal(new URL(urls[0]).origin, new URL(metadata.url).origin);
  const response = await fetch(metadata.url, { method: 'HEAD' });
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('x-web-chat-server'), 'web-chat-ai-ui');
  assert.ok(response.headers.get('x-web-chat-asset-stamp'));
  const reuse = await run(powershell, [...psArgs, '-File', join(portableRoot, 'tools', 'start-web-chat.ps1'), '--diagnostic']);
  assert.equal(reuse.code, 0, reuse.stderr);
  assert.ok(reuse.stdout.includes(urls[0]), 'a later launch must reuse the same ready URL after lock release');
  const reusedMetadata = JSON.parse((await readFile(join(portableRoot, '.local', 'web-chat.json'), 'utf8')).replace(/^\uFEFF/, ''));
  assert.equal(reusedMetadata.pid, metadata.pid, 'lock release must preserve the original server');

  assert.notEqual(metadata.port, 4173, 'occupied canonical port must force an alternate port');
  await import('node:fs/promises').then(({ writeFile }) => writeFile(join(portableRoot, '.local', 'web-chat.pid'), 'not-a-pid'));
  const recoveredStop = await run(powershell, [...psArgs, '-File', join(portableRoot, 'tools', 'stop-web-chat.ps1'), '-NoPopup']);
  assert.equal(recoveredStop.code, 0, recoveredStop.stderr);
  await assert.rejects(fetch(metadata.url, { method: 'HEAD' }), 'valid metadata must stop only its own alternate-port server');
  assert.equal(canonicalOccupierOwned || (await fetch('http://127.0.0.1:4173/', { method: 'HEAD' }).then(() => true).catch(() => false)), true, 'foreign canonical listener must remain alive');

  const foreignPort = metadata.port + 1;
  const foreign = spawn(sourceNodePath, [join(portableRoot, 'server.js')], {
    cwd: portableRoot,
    env: { ...launchEnvironment, PORT: String(foreignPort) },
    windowsHide: true,
  });
  for (let attempt = 0; attempt < 30; attempt += 1) {
    try { if ((await fetch(`http://127.0.0.1:${foreignPort}/`, { method: 'HEAD' })).ok) break; } catch {}
    await new Promise((resolveWait) => setTimeout(resolveWait, 100));
  }
  const forgedMetadata = { ...metadata, pid: foreign.pid, port: foreignPort, url: `http://127.0.0.1:${foreignPort}/`, processStartedAt: new Date(0).toISOString() };
  await import('node:fs/promises').then(({ writeFile }) => writeFile(join(portableRoot, '.local', 'web-chat.json'), JSON.stringify(forgedMetadata)));
  await import('node:fs/promises').then(({ writeFile }) => writeFile(join(portableRoot, '.local', 'web-chat.pid'), 'not-a-pid'));
  const forgedStop = await run(powershell, [...psArgs, '-File', join(portableRoot, 'tools', 'stop-web-chat.ps1'), '-NoPopup']);
  assert.equal(forgedStop.code, 0, forgedStop.stderr);
  assert.equal((await fetch(`http://127.0.0.1:${foreignPort}/`, { method: 'HEAD' })).ok, true, 'foreign full-path Node listener must remain alive');
  const foreignExited = new Promise(resolveExit => foreign.once('exit', resolveExit));
  foreign.kill();
  await foreignExited;

  const launcherSource = await readFile(join(portableRoot, 'tools', 'start-web-chat.ps1'), 'utf8');
  const lockFunction = launcherSource.match(/function Enter-WebChatLaunchLock \{[\s\S]*?\r?\n\}/)?.[0];
  assert.ok(lockFunction, 'launcher must provide the shared installation lock');
  const lockCheck = await run(powershell, [...psArgs, '-Command', [
    "$ErrorActionPreference = 'Stop'",
    "$localDir = Join-Path $env:WEB_CHAT_CONCURRENT_ROOT '.local'",
    lockFunction,
    '$firstLock = Enter-WebChatLaunchLock',
    '$clock = [System.Diagnostics.Stopwatch]::StartNew()',
    'try {',
    '  try { $unexpectedLock = Enter-WebChatLaunchLock -TimeoutSeconds 1; $unexpectedLock.Dispose(); throw "Lock was not exclusive" }',
    '  catch { if ($_.Exception.Message -notmatch "1 с") { throw } }',
    '  if ($clock.Elapsed.TotalSeconds -lt 1 -or $clock.Elapsed.TotalSeconds -gt 5) { throw "Lock timeout was not bounded" }',
    '} finally { $firstLock.Dispose() }',
    '$releasedLock = Enter-WebChatLaunchLock -TimeoutSeconds 1',
    '$releasedLock.Dispose()',
    '"PASS: bounded lock wait and release"',
  ].join('\n')]);
  assert.equal(lockCheck.code, 0, lockCheck.stderr);
  console.log('PASS: concurrent CMD + PowerShell launches share one ready process');
} catch (error) {
  primaryFailure = error;
  throw error;
} finally {
  clearInterval(heartbeatTimer);
  // Cleanup failures must never hide the assertion that originally failed.
  let cleanupFailure = null;
  try {
    // Stop only node.exe copied into this unique fixture, never a port owner or a generic node process.
    const cleanup = await run(powershell, [...psArgs, '-Command', `${ownProcesses} | ForEach-Object { Stop-Process -Id $_.ProcessId -ErrorAction Stop; Wait-Process -Id $_.ProcessId -Timeout 10 -ErrorAction SilentlyContinue }`]);
    assert.equal(cleanup.code, 0, cleanup.stderr);
    assert.ok(portableRoot.startsWith(join(tmpdir(), 'web-chat-concurrent-')));
    await rm(portableRoot, { recursive: true, force: true, maxRetries: 8, retryDelay: 200 });
  } catch (error) { cleanupFailure = error; }
  if (canonicalOccupierOwned) {
    try {
      const closePromise = new Promise((resolveClose, rejectClose) => {
        canonicalOccupier.close((error) => error ? rejectClose(error) : resolveClose());
      });
      for (const socket of canonicalOccupierSockets) socket.destroy();
      await closePromise;
    } catch (error) { cleanupFailure ||= error; }
  }
  if (cleanupFailure) {
    if (primaryFailure) console.error('Additional fixture cleanup failure:', cleanupFailure);
    else throw cleanupFailure;
  }
}
