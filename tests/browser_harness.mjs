import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { existsSync } from 'node:fs';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { spawn } from 'node:child_process';

const HOST = '127.0.0.1';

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
  });
}

function sleep(ms) {
  return new Promise((resolveSleep) => {
    setTimeout(resolveSleep, ms);
  });
}

async function removeBrowserUserDataDir(path) {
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
  if (lastError) {
    console.warn(`Browser profile cleanup skipped after retries: ${lastError.code || lastError.message}`);
  }
}

async function readDevToolsPort(userDataDir, browserProcess) {
  const activePortPath = join(userDataDir, 'DevToolsActivePort');
  const deadline = Date.now() + 10_000;

  while (Date.now() < deadline) {
    if (browserProcess.exitCode !== null) {
      throw new Error(`Browser exited before DevTools became available: ${browserProcess.exitCode}`);
    }

    try {
      const raw = await readFile(activePortPath, 'utf8');
      const [portLine] = raw.split(/\r?\n/);
      const port = Number(portLine);
      if (Number.isInteger(port) && port > 0) return port;
    } catch (error) {
      if (!['ENOENT', 'EBUSY', 'EPERM'].includes(error?.code)) throw error;
    }

    await sleep(50);
  }

  throw new Error('Timed out waiting for browser DevTools port');
}

async function fetchBrowserWebSocketUrl(port) {
  const response = await fetch(`http://${HOST}:${port}/json/version`);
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

    socket.addEventListener('message', (event) => {
      void this.handleMessage(event.data);
    });
    socket.addEventListener('close', () => {
      for (const { reject } of this.pending.values()) {
        reject(new Error('CDP socket closed'));
      }
      this.pending.clear();
    });
  }

  static async connect(url) {
    assert.equal(typeof WebSocket, 'function', 'Node.js WebSocket is required for browser acceptance tests');

    const socket = new WebSocket(url);
    await new Promise((resolveOpen, rejectOpen) => {
      socket.addEventListener('open', resolveOpen, { once: true });
      socket.addEventListener('error', rejectOpen, { once: true });
    });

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
    const id = this.nextId++;
    const payload = { id, method, params };
    if (sessionId) payload.sessionId = sessionId;

    return new Promise((resolveSend, rejectSend) => {
      this.pending.set(id, { resolve: resolveSend, reject: rejectSend });
      this.socket.send(JSON.stringify(payload));
    });
  }

  close() {
    this.socket.close();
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
    await this.connection.send('Page.navigate', { url }, this.sessionId);
    await this.waitFor('document.readyState === "interactive" || document.readyState === "complete"', 10_000);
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
  constructor(browserProcess, userDataDir, connection) {
    this.browserProcess = browserProcess;
    this.userDataDir = userDataDir;
    this.connection = connection;
  }

  static async launch(executablePath) {
    const userDataDir = await mkdtemp(join(tmpdir(), 'web-chat-ai-browser-'));
    const browserProcess = spawn(executablePath, [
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

    let stderr = '';
    browserProcess.stderr.setEncoding('utf8');
    browserProcess.stderr.on('data', (chunk) => {
      stderr += chunk;
    });

    try {
      const port = await readDevToolsPort(userDataDir, browserProcess);
      const webSocketUrl = await fetchBrowserWebSocketUrl(port);
      const connection = await CdpConnection.connect(webSocketUrl);
      return new BrowserController(browserProcess, userDataDir, connection);
    } catch (error) {
      browserProcess.kill();
      await removeBrowserUserDataDir(userDataDir);
      throw new Error(`${error.message}${stderr ? `\nBrowser stderr:\n${stderr}` : ''}`);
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
    try {
      await this.connection.send('Browser.close');
    } catch (error) {
      console.warn(`Browser.close failed: ${error.message}`);
    }

    const exited = await Promise.race([
      new Promise((resolveExit) => {
        this.browserProcess.once('exit', () => resolveExit(true));
      }),
      sleep(1_500).then(() => false),
    ]);

    if (!exited) this.browserProcess.kill();
    this.connection.close();
    await removeBrowserUserDataDir(this.userDataDir);
  }
}
