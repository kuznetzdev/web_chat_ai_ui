import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { existsSync } from 'node:fs';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { spawn } from 'node:child_process';

import { createProjectRootStore, createSessionMonitor, createStaticServer } from '../server.js';

const HOST = '127.0.0.1';
const BROWSER_IDLE_SHUTDOWN_MS = 180_000;
export const BROWSER_PROJECT_ROOT_TOKEN = 'browser-acceptance-root-token';
const BROWSER_DEVTOOLS_STARTUP_TIMEOUT_MS = 30_000;
const BROWSER_STDERR_TAIL_MAX_CHARS = 8_000;
const BLOCKED_BROWSER_TEST_URLS = [
  'https://fonts.googleapis.com/*',
  'https://fonts.gstatic.com/*',
];

export function findBrowserExecutable() {
  const candidates = [
    process.env.BROWSER_EXECUTABLE_PATH,
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
    'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
  ].filter(Boolean);

  return candidates.find((candidate) => existsSync(candidate)) ?? null;
}

export async function listen(server) {
  await new Promise((resolveListen, rejectListen) => {
    const onError = (error) => {
      server.off('listening', onListening);
      rejectListen(error);
    };
    const onListening = () => {
      server.off('error', onError);
      resolveListen();
    };
    server.once('error', onError);
    server.once('listening', onListening);
    server.listen(0, HOST);
  });

  const address = server.address();
  assert.equal(typeof address, 'object');
  assert.notEqual(address, null);

  return `http://${HOST}:${address.port}`;
}

export async function closeServer(server) {
  if (!server.listening) return;
  await new Promise((resolveClose, rejectClose) => {
    server.close((error) => {
      if (error) rejectClose(error);
      else resolveClose();
    });
    server.closeAllConnections?.();
  });
}

export async function createIsolatedWorkspaceBackupDir(prefix = 'web-chat-browser-test-backups') {
  return mkdtemp(join(tmpdir(), `${prefix}-${process.pid}-`));
}

export async function closeBrowserTestServer(server, workspaceBackupDir) {
  try {
    await closeServer(server);
  } finally {
    await rm(workspaceBackupDir, { recursive: true, force: true });
  }
}

function sleep(ms) {
  return new Promise((resolveSleep) => {
    setTimeout(resolveSleep, ms);
  });
}

async function waitForBrowserProcessExit(browserProcess, timeoutMs = 2_000) {
  if (!browserProcess || browserProcess.exitCode !== null || browserProcess.signalCode !== null) return true;
  return Promise.race([
    new Promise((resolveExit) => {
      browserProcess.once('exit', () => resolveExit(true));
    }),
    sleep(timeoutMs).then(() => false),
  ]);
}

async function terminateBrowserProcess(browserProcess) {
  if (!browserProcess || browserProcess.exitCode !== null || browserProcess.signalCode !== null) return;
  browserProcess.kill();
  const exited = await waitForBrowserProcessExit(browserProcess);
  if (!exited && browserProcess.exitCode === null && browserProcess.signalCode === null) {
    browserProcess.kill('SIGKILL');
    await waitForBrowserProcessExit(browserProcess);
  }
}

async function removeTemporaryDirectory(path, label) {
  if (!path) return;
  let lastError = null;
  for (let attempt = 0; attempt < 12; attempt += 1) {
    try {
      await rm(path, { recursive: true, force: true });
      return;
    } catch (error) {
      lastError = error;
      if (!['EBUSY', 'EPERM', 'ENOTEMPTY'].includes(error?.code)) throw error;
      await sleep(300 + attempt * 250);
    }
  }
  if (lastError) throw new Error(`${label} cleanup failed after retries: ${lastError.code || lastError.message}`, { cause: lastError });
}

async function removeBrowserUserDataDir(path) {
  await removeTemporaryDirectory(path, 'Browser profile');
}

async function removeBrowserDownloadDir(path) {
  await removeTemporaryDirectory(path, 'Browser download directory');
}

async function removeBrowserTemporaryDirectories(userDataDir, downloadDir) {
  const results = await Promise.allSettled([
    removeBrowserUserDataDir(userDataDir),
    removeBrowserDownloadDir(downloadDir),
  ]);
  const failures = results.filter((result) => result.status === 'rejected').map((result) => result.reason);
  if (failures.length) throw new AggregateError(failures, 'Browser temporary directory cleanup failed');
}

async function readDevToolsPort(
  userDataDir,
  browserProcess,
  { timeoutMs = BROWSER_DEVTOOLS_STARTUP_TIMEOUT_MS, readStderr = () => '' } = {},
) {
  const activePortPath = join(userDataDir, 'DevToolsActivePort');
  const startedAt = Date.now();
  let elapsedMs = 0;
  let lastReadError = null;

  while (true) {
    elapsedMs = Date.now() - startedAt;
    if (browserProcess.exitCode !== null || browserProcess.signalCode !== null) {
      const stderrTail = String(readStderr() || '').slice(-2_000) || '<empty>';
      throw new Error(
        `Browser exited before DevTools became available; elapsedMs=${elapsedMs}; activePortPath=${activePortPath}; exitCode=${browserProcess.exitCode}; signalCode=${browserProcess.signalCode}; stderrTail=${stderrTail}`,
      );
    }

    try {
      const raw = await readFile(activePortPath, 'utf8');
      const [portLine] = raw.split(/\r?\n/);
      const port = Number(portLine);
      if (Number.isInteger(port) && port > 0) return port;
      lastReadError = new Error(`Invalid DevTools port value: ${JSON.stringify(portLine)}`);
    } catch (error) {
      if (!['ENOENT', 'EBUSY', 'EPERM'].includes(error?.code)) throw error;
      lastReadError = error;
    }

    elapsedMs = Date.now() - startedAt;
    if (elapsedMs >= timeoutMs) {
      const stderrTail = String(readStderr() || '').slice(-2_000) || '<empty>';
      const readError = lastReadError ? `${lastReadError.code || lastReadError.message}` : '<none>';
      throw new Error(
        `Timed out waiting for browser DevTools port; elapsedMs=${elapsedMs}; timeoutMs=${timeoutMs}; activePortPath=${activePortPath}; lastReadError=${readError}; stderrTail=${stderrTail}`,
      );
    }

    await sleep(Math.min(50, Math.max(1, timeoutMs - elapsedMs)));
  }
}

function raceBrowserExit(operation, browserProcess, timeoutMs, timeoutMessage) {
  return new Promise((resolveRace, rejectRace) => {
    let settled = false;
    const finish = (callback, value) => { if (settled) return; settled = true; clearTimeout(timer); browserProcess?.off('exit', onExit); callback(value); };
    const onExit = (code, signal) => finish(rejectRace, new Error(`Browser exited during ${timeoutMessage}: ${code ?? signal ?? 'unknown'}`));
    const timer = setTimeout(() => finish(rejectRace, new Error(timeoutMessage)), timeoutMs);
    browserProcess?.once('exit', onExit);
    Promise.resolve(operation).then((value) => finish(resolveRace, value), (error) => finish(rejectRace, error));
  });
}

async function fetchBrowserWebSocketUrl(port, browserProcess) {
  const controller = new AbortController();
  const abortTimer = setTimeout(() => controller.abort(), 5_000);
  let response;
  try {
    response = await raceBrowserExit(fetch(`http://${HOST}:${port}/json/version`, { signal: controller.signal }), browserProcess, 5_000, 'DevTools version endpoint timed out');
  } finally { clearTimeout(abortTimer); }
  assert.equal(response.ok, true, `DevTools version endpoint failed: ${response.status}`);
  const version = await response.json();
  assert.equal(typeof version.webSocketDebuggerUrl, 'string');
  return version.webSocketDebuggerUrl;
}

function stringifyRemoteValue(remoteObject) {
  if (!remoteObject) return '';
  if ('value' in remoteObject) return String(remoteObject.value);
  return String(remoteObject.description ?? remoteObject.type ?? '');
}

export class CdpConnection extends EventEmitter {
  constructor(socket) {
    super();
    this.socket = socket;
    this.nextId = 1;
    this.pending = new Map();
    this.closing = false;

    socket.addEventListener('message', (event) => {
      void this.handleMessage(event.data);
    });
    socket.addEventListener('close', () => {
      for (const { reject } of this.pending.values()) {
        reject(new Error(this.closing ? 'CDP socket closed during cleanup' : 'CDP socket closed unexpectedly'));
      }
      this.pending.clear();
    });
  }

  static async connect(url, browserProcess) {
    assert.equal(typeof WebSocket, 'function', 'Node.js WebSocket is required for browser acceptance tests');

    const socket = new WebSocket(url);
    await raceBrowserExit(new Promise((resolveOpen, rejectOpen) => {
      socket.addEventListener('open', resolveOpen, { once: true });
      socket.addEventListener('error', rejectOpen, { once: true });
    }), browserProcess, 5_000, 'DevTools WebSocket connection timed out');

    return new CdpConnection(socket);
  }

  async handleMessage(data) {
    let text;
    if (typeof data === 'string') {
      text = data;
    } else if (data instanceof ArrayBuffer) {
      text = Buffer.from(data).toString('utf8');
    } else if (ArrayBuffer.isView(data)) {
      text = Buffer.from(data.buffer, data.byteOffset, data.byteLength).toString('utf8');
    } else if (data && typeof data.text === 'function') {
      text = await data.text();
    } else {
      text = String(data);
    }

    const message = JSON.parse(text);
    if (message.id !== undefined) {
      const pending = this.pending.get(message.id);
      if (!pending) return;
      this.pending.delete(message.id);

      if (message.error) {
        pending.reject(new Error(`${message.error.message}: ${message.error.data ?? ''}`.trim()));
      } else {
        pending.resolve(message.result ?? {});
      }
      return;
    }

    this.emit(message.method, message);
  }

  send(method, params = {}, sessionId = undefined) {
    if (this.socket.readyState !== WebSocket.OPEN) {
      return Promise.reject(new Error(`CDP socket is not open for ${method}`));
    }
    const id = this.nextId++;
    const payload = { id, method, params };
    if (sessionId) payload.sessionId = sessionId;

    return new Promise((resolveSend, rejectSend) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        rejectSend(new Error(`CDP command timed out: ${method}`));
      }, 15_000);
      const resolve = (value) => {
        clearTimeout(timer);
        resolveSend(value);
      };
      const reject = (error) => {
        clearTimeout(timer);
        rejectSend(error);
      };
      this.pending.set(id, { resolve, reject });
      try {
        this.socket.send(JSON.stringify(payload));
      } catch (error) {
        this.pending.delete(id);
        reject(error);
      }
    });
  }

  close() {
    this.closing = true;
    this.socket.close();
  }

  beginClose() {
    this.closing = true;
  }
}

export class BrowserPage {
  constructor(connection, sessionId) {
    this.connection = connection;
    this.sessionId = sessionId;
    this.consoleErrors = [];
    this.exceptions = [];

    connection.on('Runtime.consoleAPICalled', (message) => {
      if (message.sessionId !== sessionId) return;
      const { type, args = [] } = message.params;
      if (type === 'error' || type === 'assert') {
        this.consoleErrors.push(args.map(stringifyRemoteValue).join(' '));
      }
    });

    connection.on('Runtime.exceptionThrown', (message) => {
      if (message.sessionId !== sessionId) return;
      const details = message.params.exceptionDetails;
      this.exceptions.push(details.exception?.description ?? details.text ?? 'Runtime exception');
    });
  }

  async enable() {
    await this.connection.send('Network.enable', {}, this.sessionId);
    await this.connection.send('Network.setBlockedURLs', { urls: BLOCKED_BROWSER_TEST_URLS }, this.sessionId);
    await this.connection.send('Runtime.enable', {}, this.sessionId);
    await this.connection.send('Page.enable', {}, this.sessionId);
  }

  async addInitScript(source) {
    await this.connection.send('Page.addScriptToEvaluateOnNewDocument', { source }, this.sessionId);
  }

  async setViewport({ width, height, mobile = false, deviceScaleFactor = 1 }) {
    await this.connection.send('Emulation.setDeviceMetricsOverride', {
      width,
      height,
      mobile,
      deviceScaleFactor,
    }, this.sessionId);
  }

  async navigate(url) {
    const frameNavigated = this.waitForPageEvent(
      'Page.frameNavigated',
      (message) => message.params.frame.parentId === undefined && message.params.frame.url === url,
      10_000,
      `main frame navigation to ${url}`,
    );
    let result;
    try {
      result = await this.connection.send('Page.navigate', { url }, this.sessionId);
    } catch (error) {
      frameNavigated.cancel();
      throw error;
    }

    if (result.errorText) {
      frameNavigated.cancel();
      throw new Error(`Navigation failed for ${url}: ${result.errorText}`);
    }

    try {
      await frameNavigated.promise;
    } catch (error) {
      frameNavigated.cancel();
      throw error;
    }
  }

  async evaluate(expression) {
    const result = await this.connection.send('Runtime.evaluate', {
      expression,
      awaitPromise: true,
      returnByValue: true,
      userGesture: true,
    }, this.sessionId);

    if (result.exceptionDetails) {
      const details = result.exceptionDetails;
      throw new Error(details.exception?.description ?? details.text ?? 'Runtime evaluation failed');
    }

    return result.result?.value;
  }

  waitForPageEvent(method, predicate, timeoutMs, label) {
    let timeoutId;
    let settled = false;
    let cleanup = () => {};

    const promise = new Promise((resolveEvent, rejectEvent) => {
      cleanup = () => {
        clearTimeout(timeoutId);
        this.connection.off(method, onMessage);
      };
      const settle = (callback, value) => {
        if (settled) return;
        settled = true;
        cleanup();
        callback(value);
      };
      const onMessage = (message) => {
        if (message.sessionId !== this.sessionId) return;
        if (!predicate(message)) return;
        settle(resolveEvent, message);
      };

      timeoutId = setTimeout(() => {
        settle(rejectEvent, new Error(`Timed out waiting for page event: ${label}`));
      }, timeoutMs);

      this.connection.on(method, onMessage);
    });

    return {
      promise,
      cancel: () => {
        if (settled) return;
        settled = true;
        cleanup();
      },
    };
  }

  async waitFor(expression, timeoutMs = 5_000) {
    const deadline = Date.now() + timeoutMs;
    let lastError = null;

    while (Date.now() < deadline) {
      try {
        const value = await this.evaluate(`Boolean(${expression})`);
        if (value) return;
      } catch (error) {
        lastError = error;
      }

      await sleep(50);
    }

    throw new Error(`Timed out waiting for: ${expression}${lastError ? `; last error: ${lastError.message}` : ''}`);
  }

  async click(selector) {
    await this.evaluate(`(() => {
      const element = document.querySelector(${JSON.stringify(selector)});
      if (!element) throw new Error('Missing element: ${selector}');
      element.click();
      return true;
    })()`);
  }

  async fill(selector, value) {
    await this.evaluate(`(() => {
      const element = document.querySelector(${JSON.stringify(selector)});
      if (!element) throw new Error('Missing element: ${selector}');
      element.value = ${JSON.stringify(value)};
      element.dispatchEvent(new Event('input', { bubbles: true }));
      element.dispatchEvent(new Event('change', { bubbles: true }));
      return true;
    })()`);
  }

  async setChecked(selector, checked) {
    await this.evaluate(`(() => {
      const element = document.querySelector(${JSON.stringify(selector)});
      if (!element) throw new Error('Missing element: ${selector}');
      if (element.checked !== ${checked ? 'true' : 'false'}) {
        element.checked = ${checked ? 'true' : 'false'};
        element.dispatchEvent(new Event('change', { bubbles: true }));
      }
      return element.checked;
    })()`);
  }

  assertNoBrowserErrors() {
    assert.deepEqual(this.exceptions, [], 'Browser runtime exceptions must not occur');
    assert.deepEqual(this.consoleErrors, [], 'Browser console errors must not occur');
  }
}

export class BrowserController {
  constructor(browserProcess, userDataDir, downloadDir, connection, ownsUserDataDir = true) {
    this.browserProcess = browserProcess;
    this.userDataDir = userDataDir;
    this.downloadDir = downloadDir;
    this.connection = connection;
    this.ownsUserDataDir = ownsUserDataDir;
  }

  static async launch(executablePath, { userDataDir: suppliedUserDataDir = null } = {}) {
    let userDataDir = null;
    let downloadDir = null;
    let browserProcess = null;
    let connection = null;
    let stderrTail = '';

    try {
      userDataDir = suppliedUserDataDir || await mkdtemp(join(tmpdir(), 'web-chat-ai-browser-'));
      downloadDir = await mkdtemp(join(tmpdir(), 'web-chat-ai-downloads-'));
      browserProcess = spawn(executablePath, [
        '--headless=new',
        '--remote-debugging-port=0',
        `--user-data-dir=${userDataDir}`,
        '--disable-background-networking',
        '--disable-default-apps',
        '--disable-extensions',
        '--disable-gpu',
        '--disable-sync',
        '--hide-scrollbars',
        '--no-first-run',
        '--no-default-browser-check',
        'about:blank',
      ], {
        cwd: resolve(import.meta.dirname, '..'),
        stdio: ['ignore', 'ignore', 'pipe'],
        windowsHide: true,
      });
      browserProcess.stderr.setEncoding('utf8');
      browserProcess.stderr.on('data', (chunk) => {
        stderrTail = `${stderrTail}${chunk}`.slice(-BROWSER_STDERR_TAIL_MAX_CHARS);
      });
      browserProcess.once('exit', (code, signal) => {
        if (code && signal === null) {
          console.warn(`Browser exited with code ${code}: ${stderrTail.slice(-2_000)}`);
        }
      });

      const port = await readDevToolsPort(userDataDir, browserProcess, { readStderr: () => stderrTail });
      const webSocketUrl = await fetchBrowserWebSocketUrl(port, browserProcess);
      connection = await CdpConnection.connect(webSocketUrl, browserProcess);
      await connection.send('Browser.setDownloadBehavior', {
        behavior: 'allow',
        downloadPath: downloadDir,
        eventsEnabled: true,
      });
      return new BrowserController(browserProcess, userDataDir, downloadDir, connection, !suppliedUserDataDir);
    } catch (error) {
      connection?.close();
      const failures = [error];
      try {
        await terminateBrowserProcess(browserProcess);
      } catch (terminationError) {
        failures.push(terminationError);
      }
      try {
        await removeBrowserTemporaryDirectories(suppliedUserDataDir ? null : userDataDir, downloadDir);
      } catch (cleanupError) {
        failures.push(cleanupError);
      }
      throw new AggregateError(failures, `${error.message}${stderrTail ? `\nBrowser stderr tail:\n${stderrTail}` : ''}`);
    }
  }

  async newPage() {
    const { targetId } = await this.connection.send('Target.createTarget', { url: 'about:blank' });
    const { sessionId } = await this.connection.send('Target.attachToTarget', {
      targetId,
      flatten: true,
    });
    const page = new BrowserPage(this.connection, sessionId);
    await page.enable();
    return page;
  }

  async close() {
    this.connection.beginClose();
    const closeRequest = this.connection.send('Browser.close').then(
      () => true,
      (error) => {
        console.warn(`Browser.close failed: ${error.message}`);
        return false;
      },
    );
    await Promise.race([closeRequest, sleep(1_500).then(() => false)]);
    this.connection.close();
    const exited = await waitForBrowserProcessExit(this.browserProcess, 1_500);
    if (!exited) await terminateBrowserProcess(this.browserProcess);
    await removeBrowserTemporaryDirectories(this.ownsUserDataDir ? this.userDataDir : null, this.downloadDir);
  }
}

export const MOCK_MODELS = [
  'browser-mock',
  'builder-mock',
  'compact-long',
  'compare-alpha',
  'compare-beta',
  'deepseek-chat',
  'vision-small',
  'openrouter/anthropic-claude-3.5-sonnet',
  'local/llama-3.1-70b-instruct',
  'mistral-large-latest',
  'qwen/qwen2.5-coder-32b-instruct',
  'very-long-provider-name/model-with-extremely-long-name-for-layout-testing',
];

function mockApiInitScript(projectRootToken) {
  return String.raw`
(() => {
  const realFetch = window.fetch.bind(window);
  const requests = [];
  const streamErrors = [];
  window.__browserAcceptance = { requests, streamErrors };

  function jsonResponse(body, status = 200) {
    return new Response(JSON.stringify(body), {
      status,
      headers: { 'Content-Type': 'application/json; charset=utf-8' },
    });
  }

  function abortableDelay(ms, signal) {
    if (!ms) {
      if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
      return Promise.resolve();
    }
    return new Promise((resolve, reject) => {
      if (signal?.aborted) {
        reject(new DOMException('Aborted', 'AbortError'));
        return;
      }
      const timer = setTimeout(resolve, ms);
      signal?.addEventListener('abort', () => {
        clearTimeout(timer);
        reject(new DOMException('Aborted', 'AbortError'));
      }, { once: true });
    });
  }

  function lastUserText(body) {
    const messages = Array.isArray(body.messages) ? body.messages : [];
    const last = [...messages].reverse().find((message) => message.role === 'user');
    return String(last?.content || '');
  }

  function delayedStreamPlan(text) {
    if (text.includes('parallel-A')) return { delay: 650, content: 'parallel-answer-A' };
    if (text.includes('parallel-B')) return { delay: 250, content: 'parallel-answer-B' };
    if (text.includes('stop-A')) return { delay: 650, content: 'stop-answer-A' };
    if (text.includes('stop-B')) return { delay: 900, content: 'stop-answer-B' };
    if (text.includes('race-old')) return { delay: 500, content: 'race-old-answer' };
    if (text.includes('race-new')) return { delay: 650, content: 'race-new-answer' };
    if (text.includes('delete-active')) return { delay: 500, content: 'deleted-answer' };
    if (text.includes('stream-stabilize')) return { delay: 650, content: 'stream-stabilized-answer' };
    return null;
  }

  function partialAbortableStream(content, signal) {
    const encoder = new TextEncoder();
    const newline = String.fromCharCode(10);
    let abortHandler = null;
    const stream = new ReadableStream({
      start(controller) {
        controller.enqueue(encoder.encode('data: ' + JSON.stringify({ choices: [{ delta: { content } }] }) + newline + newline));
        abortHandler = () => {
          try {
            controller.error(new DOMException('Aborted', 'AbortError'));
          } catch (error) {
            streamErrors.push(String(error?.message || error));
          }
        };
        if (signal?.aborted) abortHandler();
        else signal?.addEventListener('abort', abortHandler, { once: true });
      },
      cancel() {
        if (signal && abortHandler) signal.removeEventListener('abort', abortHandler);
      },
    });
    return new Response(stream, {
      status: 200,
      headers: { 'Content-Type': 'text/event-stream; charset=utf-8' },
    });
  }

  function scheduledSseStream(events, signal) {
    const encoder = new TextEncoder();
    const newline = String.fromCharCode(10);
    const timers = [];
    let abortHandler = null;
    let closed = false;
    const cleanup = () => {
      while (timers.length) clearTimeout(timers.pop());
      if (signal && abortHandler) signal.removeEventListener('abort', abortHandler);
    };
    const encodeEvent = (event) => {
      if (event === '[DONE]') return 'data: [DONE]' + newline + newline;
      return 'data: ' + JSON.stringify(event) + newline + newline;
    };
    const stream = new ReadableStream({
      start(controller) {
        abortHandler = () => {
          if (closed) return;
          closed = true;
          cleanup();
          try {
            controller.error(new DOMException('Aborted', 'AbortError'));
          } catch (error) {
            streamErrors.push(String(error?.message || error));
          }
        };
        if (signal?.aborted) {
          abortHandler();
          return;
        }
        signal?.addEventListener('abort', abortHandler, { once: true });
        for (const item of events) {
          const timer = setTimeout(() => {
            if (closed) return;
            try {
              controller.enqueue(encoder.encode(encodeEvent(item.event)));
              if (item.event === '[DONE]') {
                closed = true;
                cleanup();
                controller.close();
              }
            } catch (error) {
              streamErrors.push(String(error?.message || error));
              closed = true;
              cleanup();
            }
          }, item.delay || 0);
          timers.push(timer);
        }
      },
      cancel() {
        closed = true;
        cleanup();
      },
    });
    return new Response(stream, {
      status: 200,
      headers: { 'Content-Type': 'text/event-stream; charset=utf-8' },
    });
  }

  function invalidOnlySseStream() {
    const newline = String.fromCharCode(10);
    return new Response('data: {not-json}' + newline + newline, {
      status: 200,
      headers: { 'Content-Type': 'text/event-stream; charset=utf-8' },
    });
  }

  window.fetch = async (input, init = {}) => {
    const rawUrl = typeof input === 'string' ? input : input?.url;
    const url = new URL(rawUrl, location.href);

    if (url.pathname === '/models') {
      const headers = new Headers(init.headers || {});
      requests.push({
        path: url.pathname,
        method: init.method || 'GET',
        authPresent: Boolean(headers.get('Authorization')),
      });
      return jsonResponse({ data: ${JSON.stringify(MOCK_MODELS.map((id) => ({ id })))} });
    }

    if (url.pathname === '/api/project-roots') {
      requests.push({ path: url.pathname, method: init.method || 'GET', requestedAt: Date.now() });
      return jsonResponse({
        ok: true,
        token: ${JSON.stringify(projectRootToken)},
        roots: [{ id: 'R1', path: 'C:/mock/project', label: 'Mock Project' }],
        idleShutdownMs: ${BROWSER_IDLE_SHUTDOWN_MS},
      });
    }

    if (url.pathname === '/api/session-heartbeat') {
      const heartbeatRequest = {
        path: url.pathname,
        method: init.method || 'GET',
        requestedAt: Date.now(),
        responseStatus: null,
        completedAt: null,
      };
      requests.push(heartbeatRequest);
      const response = await realFetch(input, init);
      heartbeatRequest.responseStatus = response.status;
      heartbeatRequest.completedAt = Date.now();
      return response;
    }

    if (url.pathname === '/api/runtime-origin') {
      const headers = new Headers(init.headers || {});
      requests.push({
        path: url.pathname,
        method: init.method || 'GET',
        token: headers.get('X-Web-Chat-Token') || '',
        responseStatus: 503,
      });
      return jsonResponse({
        ok: false,
        error: {
          code: 'runtime_origin_unavailable',
          message: 'Runtime origin status is unavailable in browser acceptance tests.',
        },
      }, 503);
    }

    if (url.pathname === '/api/project-roots/select') {
      const headers = new Headers(init.headers || {});
      requests.push({
        path: url.pathname,
        method: init.method || 'POST',
        token: headers.get('X-Web-Chat-Token') || '',
      });
      return jsonResponse({
        ok: true,
        token: ${JSON.stringify(projectRootToken)},
        root: { id: 'R1', path: 'C:/mock/project', label: 'Mock Project' },
        roots: [{ id: 'R1', path: 'C:/mock/project', label: 'Mock Project' }],
      });
    }

    if (url.pathname === '/api/project-index') {
      const headers = new Headers(init.headers || {});
      const body = JSON.parse(String(init.body || '{}'));
      requests.push({ path: url.pathname, method: init.method || 'POST', body, token: headers.get('X-Web-Chat-Token') || '' });
      return jsonResponse({
        ok: true,
        root: { id: body.rootId || 'R1', path: 'C:/mock/project', label: 'Mock Project' },
        meta: { filesIndexed: 2, files: 2, indexFingerprint: 'mock-fingerprint' },
        files: [
          { fileId: 'PF-alpha', path: 'src/alpha.js', realPathKey: 'rk-alpha', hash: 'h-alpha', size: 120, lineCount: 8, language: 'javascript', textPreview: 'alpha project source text' },
          { fileId: 'PF-beta', path: 'src/beta.js', realPathKey: 'rk-beta', hash: 'h-beta', size: 160, lineCount: 18, language: 'javascript', textPreview: 'beta project source text' },
        ],
        chunks: [],
      });
    }

    if (url.pathname === '/api/project-search') {
      const headers = new Headers(init.headers || {});
      const body = JSON.parse(String(init.body || '{}'));
      requests.push({ path: url.pathname, method: init.method || 'POST', body, token: headers.get('X-Web-Chat-Token') || '' });
      return jsonResponse({
        ok: true,
        root: { id: body.rootId || 'R1', path: 'C:/mock/project', label: 'Mock Project' },
        files: [
          { sourceId: 'P1', fileId: 'PF-beta', path: 'src/beta.js', text: 'beta project source text ' + (body.query || ''), score: 9, startLine: 10, endLine: 18, ranges: [{ startLine: 10, endLine: 18, text: 'beta project source text ' + (body.query || ''), score: 9 }] },
        ],
        chunks: [],
      });
    }

    if (url.pathname === '/api/project-read') {
      const headers = new Headers(init.headers || {});
      const body = JSON.parse(String(init.body || '{}'));
      requests.push({ path: url.pathname, method: init.method || 'POST', body, token: headers.get('X-Web-Chat-Token') || '' });
      if (String(body.path || '').includes('.env')) {
        return jsonResponse({ ok: false, error: { code: 'binary_or_secret', message: 'project file is not readable by this endpoint' } }, 415);
      }
      return jsonResponse({
        ok: true,
        readOnly: true,
        root: { id: body.rootId || 'R1', path: 'C:/mock/project', label: 'Mock Project' },
        file: {
          path: body.path || 'src/beta.js',
          text: 'full beta project read content from /api/project-read',
          size: 57,
        },
        meta: { bytesRead: 57, maxBytes: body.maxBytes || body.maxFileBytes || 65536, depth: 2, maxDepth: body.maxDepth || 3, indexed: true, scanCacheHit: true },
      });
    }

    if (url.pathname === '/chat/completions') {
      const body = JSON.parse(String(init.body || '{}'));
      requests.push({ path: url.pathname, method: init.method || 'POST', body });

      const isAvailabilityCheck = lastUserText(body).includes('[model availability check]');
      if (isAvailabilityCheck) {
        await new Promise((resolve) => setTimeout(resolve, body.model === 'browser-mock' ? 180 : 35));
        if (body.model === 'vision-small') {
          return jsonResponse({ error: { message: 'model is not available for chat' } }, 404);
        }
        return jsonResponse({ choices: [{ message: { content: 'ok' } }] });
      }

      const isCompact = (body.messages || []).some((message) => String(message.content || '').includes('[CHAT COMPACT SOURCE]'));
      if (isCompact) {
        await new Promise((resolve) => setTimeout(resolve, body.model === 'browser-mock' ? 800 : 80));
        if (body.model === 'compact-fail') {
          return jsonResponse({ error: { message: 'compact model failed' } }, 500);
        }
        if (body.model === 'compact-long') {
          return jsonResponse({
            choices: [{
              message: {
                content: '## Слишком длинное summary\\n' + 'LONG_SUMMARY_SHOULD_NOT_BE_APPLIED '.repeat(2600),
              },
            }],
          });
        }
        return jsonResponse({
          choices: [{
            message: {
              content: [
                '## Цель',
                '- Сохранить смысл старой части чата для следующих запросов.',
                '## Решения',
                '- Использовать compact summary вместо старой истории.',
                '## Факты',
                '- Вложения переданы только как метаданные.',
                '## Ограничения',
                '- Не выдумывать отсутствующие сведения.',
                '## Файлы и ссылки',
                '- Учесть имена файлов и sourceId.',
                '## Открытые вопросы',
                '- Не указано.',
                '## Текущий статус',
                '- Контекст готов к использованию.',
                '## Следующий шаг',
                '- Продолжить работу с кратким контекстом.',
              ].join('\\n'),
            },
          }],
          usage: { prompt_tokens: 120, completion_tokens: 80, total_tokens: 200 },
        });
      }

      const isBuilder = (body.messages || []).some((message) => String(message.content || '').includes('<agent-config>'));
      if (isBuilder) {
        return jsonResponse({
          choices: [{
            message: {
              content: [
                'Готово.',
                '<agent-config>',
                JSON.stringify({
                  name: 'Browser Agent',
                  systemPrompt: 'Отвечай только по проверенным данным из загруженных файлов.',
                  temperature: 0.2,
                  modes: {
                    filesOnly: true,
                    citeFiles: true,
                    autoCompact: true,
                    stream: false,
                  },
                  retrieval: {
                    enabled: true,
                    topK: 4,
                    chunkSize: 800,
                    chunkOverlap: 80,
                    threshold: 0.2,
                  },
                  retryPolicy: {
                    maxRetries: 2,
                    timeoutMs: 45000,
                  },
                  outputStyle: {
                    language: 'ru',
                    verbosity: 'concise',
                    format: 'markdown',
                  },
                }),
                '</agent-config>',
              ].join('\n'),
            },
          }],
        });
      }

      if (body.stream) {
        if (lastUserText(body).includes('ui006-partial-stop')) {
          return partialAbortableStream('ui006 partial answer before stop', init.signal);
        }
        if (lastUserText(body).includes('ui008-progressive-stream')) {
          return scheduledSseStream([
            { delay: 40, event: { choices: [{ delta: { reasoning_content: 'ui008 reasoning step' } }] } },
            { delay: 110, event: { choices: [{ delta: { content: 'ui008 first chunk [F1]' } }] } },
            { delay: 230, event: { choices: [{ delta: { content: '\\n\\nui008 second chunk' } }], usage: { prompt_tokens: 12, completion_tokens: 6, total_tokens: 18 } } },
            { delay: 320, event: '[DONE]' },
          ], init.signal);
        }
        if (lastUserText(body).includes('ui008-stream-fallback')) {
          return jsonResponse({ message: 'stream not supported by this mock route' });
        }
        if (lastUserText(body).includes('ui008-invalid-stream')) {
          return invalidOnlySseStream();
        }

        const plan = delayedStreamPlan(lastUserText(body));
        if (plan) {
          await abortableDelay(plan.delay, init.signal);
          const chunks = [
            'data: ' + JSON.stringify({ choices: [{ delta: { content: plan.content } }] }),
            '',
            'data: [DONE]',
            '',
          ].join('\n');
          return new Response(chunks, {
            status: 200,
            headers: { 'Content-Type': 'text/event-stream; charset=utf-8' },
          });
        }

        const chunks = [
          'data: {"choices":[{"delta":{"reasoning_content":"Проверяю приложенные источники."}}]}',
          '',
          'data: {"choices":[{"delta":{"content":"Ответ из mock API по файлам [F1]."}}]}',
          '',
          'data: [DONE]',
          '',
        ].join('\n');

        return new Response(chunks, {
          status: 200,
          headers: { 'Content-Type': 'text/event-stream; charset=utf-8' },
        });
      }

      const titlePrompt = (body.messages || []).some((message) => String(message.content || '').includes('короткое русское название чата'));
      if (titlePrompt) {
        return jsonResponse({
          choices: [{
            message: {
              content: 'Анализ загруженных файлов',
            },
          }],
        });
      }

      return jsonResponse({
        choices: [{
          message: {
            content: 'Нестриминговый ответ из mock API.',
          },
        }],
      });
    }

    if (url.pathname === '/images/generations') {
      const body = JSON.parse(String(init.body || '{}'));
      requests.push({ path: url.pathname, method: init.method || 'POST', body });
      const count = Math.max(1, Math.min(4, Number(body.n) || 1));
      return jsonResponse({
        data: Array.from({ length: count }, (_item, index) => ({
          b64_json: 'iVBORw0KGgo=',
          revised_prompt: 'mock image ' + (index + 1),
        })),
        usage: { prompt_tokens: 4, total_tokens: 4 },
      });
    }

    if (url.pathname === '/embeddings') {
      const body = JSON.parse(String(init.body || '{}'));
      requests.push({ path: url.pathname, method: init.method || 'POST', body });
      return jsonResponse({
        model: body.model,
        data: [{ index: 0, embedding: [0.11, -0.22, 0.33, 0.44] }],
        usage: { prompt_tokens: 5, total_tokens: 5 },
      });
    }

    return realFetch(input, init);
  };
})();
`;
}

export async function openApp(page, origin, viewport, projectRootToken) {
  await page.setViewport(viewport);
  await page.addInitScript(mockApiInitScript(projectRootToken));
  await page.navigate(`${origin}/`);
  await waitForAppReady(page);
}

export async function waitForAppReady(page) {
  await page.waitFor('window.LocalChatAI?.app && document.querySelector("#messageInput")', 10_000);
  await page.waitFor(
    'Boolean(window.LocalChatAI.app.state.currentChatId) && document.querySelector("#appDot")?.classList.contains("ready") && document.querySelector("#appStatus")?.textContent.trim().length > 0',
    10_000,
  );
}

export async function assertRuntimeOriginFailureDoesNotBlockStartup(page) {
  await page.waitFor(
    'window.__browserAcceptance?.requests?.some((request) => request.path === "/api/runtime-origin" && request.responseStatus === 503)',
    5_000,
  );
  const result = await page.evaluate(`(() => {
    const app = window.LocalChatAI?.app;
    const requests = window.__browserAcceptance?.requests || [];
    const runtimeRequests = requests.filter((request) => request.path === '/api/runtime-origin');
    return {
      currentChatId: String(app?.state?.currentChatId || ''),
      appStatus: document.querySelector('#appStatus')?.textContent?.trim() || '',
      allRequests: requests,
      runtimeRequests,
      hasPublicLoader: Object.prototype.hasOwnProperty.call(app || {}, 'loadRuntimeOriginStatus'),
      hasPublicStatus: Object.prototype.hasOwnProperty.call(app || {}, 'runtimeOriginStatus'),
    };
  })()`);

  assert.ok(result.currentChatId, 'runtime-origin failure must not block storage/chat startup');
  assert.equal(result.appStatus, 'Выберите модель', 'runtime-origin failure must not replace the preflight readiness state');
  assert.deepEqual(result.runtimeRequests, [{
    path: '/api/runtime-origin',
    method: 'GET',
    token: BROWSER_PROJECT_ROOT_TOKEN,
    responseStatus: 503,
  }], `browser startup must exercise the unavailable runtime-origin API with the local session token; requests=${JSON.stringify(result.allRequests)}`);
  assert.equal(result.hasPublicLoader, false, 'runtime-origin loader must stay outside window.LocalChatAI.app');
  assert.equal(result.hasPublicStatus, false, 'runtime-origin status must stay outside window.LocalChatAI.app');
  const browserBackupCount = await page.evaluate(`(async () => {
    const response = await fetch('/api/workspace-backup', { headers: { 'X-Web-Chat-Token': ${JSON.stringify(BROWSER_PROJECT_ROOT_TOKEN)} } });
    const data = await response.json();
    return Array.isArray(data.backups) ? data.backups.length : -1;
  })()`);
  assert.equal(browserBackupCount, 0, 'browser tests must use isolated workspace snapshots, never the developer local backups');
}

export async function closeTransientUi(page) {
  await page.evaluate(`(() => {
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    document.querySelector('#chatMenuDropdown')?.classList.add('hidden');
    document.querySelectorAll('[data-chat-menu]').forEach((button) => button.setAttribute('aria-expanded', 'false'));
    return true;
  })()`);
}

export async function openSettingsPanel(page) {
  await waitForAppReady(page);
  await closeTransientUi(page);
  await page.evaluate(`(() => {
    const panel = document.querySelector('#settingsPanel');
    if (!panel) throw new Error('Missing settings panel');
    if (!panel.classList.contains('open')) document.querySelector('#openSettingsBtn')?.click();
    return panel.classList.contains('open');
  })()`);
  await page.waitFor('document.querySelector("#settingsPanel")?.classList.contains("open") && document.querySelector("#settingsPanel")?.inert === false', 5_000);
}

export async function configureMockConnection(page, origin) {
  await openSettingsPanel(page);
  await page.click('#createProfileBtn');
  await page.fill('#profileName', 'Browser acceptance connection');
  await page.fill('#baseUrl', origin);
  await page.evaluate(`(() => {
    const authMode = document.querySelector('#authModeSelect');
    if (!authMode) throw new Error('Missing auth mode select');
    authMode.value = 'bearer';
    authMode.dispatchEvent(new Event('change', { bubbles: true }));
  })()`);
  await page.waitFor(`document.querySelector('#apiKey')?.disabled === false && document.querySelector('#apiKey')?.getClientRects().length > 0`);
  await page.fill('#apiKey', 'test-key');
  await page.fill('#modelInput', 'browser-mock');
  await page.click('#profileEditorSaveBtn');
  await page.evaluate(`(() => {
    if (document.querySelector('#dialogBackdrop')?.classList.contains('visible')) {
      if (document.querySelector('#dialogTitle')?.textContent !== 'Изменить получателя истории?') throw new Error('Unexpected confirmation dialog');
      document.querySelector('#dialogOk')?.click();
    }
  })()`);
  await page.waitFor(`!document.querySelector('#profileSelect').disabled && document.querySelector('#settingsPanel').dataset.profileEditorMode === 'view' && window.LocalChatAI.app.state.profiles.some(profile => profile.id === window.LocalChatAI.app.state.currentProfileId && profile.name === 'Browser acceptance connection')`);
  assert.equal(await page.evaluate(`(async () => { const stored = await idbGet(META_STORE, 'app'); return stored?.currentProfileId === window.LocalChatAI.app.state.currentProfileId; })()`), true, 'Mock connection must be committed to IndexedDB');
  await page.waitFor('document.querySelector("#loadModelsBtn")?.disabled === false');
  await page.click('#loadModelsBtn');
  await page.waitFor(`window.LocalChatAI.app.state.modelCatalog?.models?.length === ${MOCK_MODELS.length} && window.LocalChatAI.app.state.models.length === ${MOCK_MODELS.length}`);
  await page.setChecked('#thinkingToggle', true);
}


export async function runBrowserAcceptanceSuite(suiteName, runChecks) {
  const executablePath = findBrowserExecutable();
  if (!executablePath) {
    if (process.env.REQUIRE_BROWSER === '1') {
      throw new Error('REQUIRE_BROWSER=1 but no Chromium-compatible browser executable was found');
    }
    console.log(JSON.stringify({
      ok: true,
      skipped: true,
      suite: suiteName,
      reason: 'Chromium-compatible browser executable was not found',
    }, null, 2));
    return;
  }

  const sessionMonitor = createSessionMonitor({ idleMs: BROWSER_IDLE_SHUTDOWN_MS, startupGraceMs: 120_000 });
  const projectRootStore = createProjectRootStore({
    env: {},
    argv: [],
    cwd: resolve(import.meta.dirname, '..'),
    localFile: join(tmpdir(), `web-chat-browser-roots-${process.pid}-${Date.now()}.json`),
    token: BROWSER_PROJECT_ROOT_TOKEN,
  });
  const workspaceBackupDir = await mkdtemp(join(tmpdir(), `web-chat-browser-backups-${process.pid}-`));
  const server = createStaticServer(resolve(import.meta.dirname, '..'), { projectRootStore, sessionMonitor, workspaceBackupDir });
  let browser = null;

  try {
    const origin = await listen(server);
    browser = await BrowserController.launch(executablePath);
    const page = await browser.newPage();
    await openApp(page, origin, { width: 1366, height: 900, mobile: false }, projectRootStore.token);
    await assertRuntimeOriginFailureDoesNotBlockStartup(page);
    await configureMockConnection(page, origin);
    const checks = await runChecks({
      page,
      origin,
      executablePath,
      downloadDir: browser.downloadDir,
      sessionMonitor,
    });
    page.assertNoBrowserErrors();
    console.log(JSON.stringify({
      ok: true,
      suite: suiteName,
      browser: executablePath,
      origin,
      checks,
    }, null, 2));
  } finally {
    let browserCloseError = null;
    try {
      if (browser) await browser.close();
    } catch (error) {
      browserCloseError = error;
    } finally {
      try {
        await closeServer(server);
      } catch (serverCloseError) {
        if (browserCloseError) throw new AggregateError([browserCloseError, serverCloseError], 'Browser and server cleanup failed');
        throw serverCloseError;
      } finally {
        await rm(workspaceBackupDir, { recursive: true, force: true });
      }
    }
    if (browserCloseError) throw browserCloseError;
  }
}
