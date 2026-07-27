import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtemp, readFile, readdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { Readable } from 'node:stream';
import { fileURLToPath } from 'node:url';

import { createProjectRootStore, createStaticServer } from '../server.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const root = resolve(__dirname, '..');

const BACKUP_ROUTE = '/api/workspace-backup';
const READ_ROUTE = '/api/workspace-backup/read';

const serverSource = await readFile(resolve(root, 'server.js'), 'utf8');
for (const marker of [BACKUP_ROUTE, '.local/backups', 'workspace-']) {
  assert.ok(serverSource.includes(marker), `server must declare workspace backup marker: ${marker}`);
}

function cleanBackupPayload(extra = {}) {
  return {
    schemaVersion: 4,
    dbSchemaVersion: 5,
    appVersion: '0.18.1',
    exportedAt: '2026-07-26T12:00:00.000Z',
    settings: { apiKey: '', apiKeyConfigured: false, model: 'test-model' },
    chats: [{ id: 'c1', title: 'Первый чат', messages: [{ role: 'user', content: 'привет' }] }],
    projects: [],
    profiles: [{ id: 'p1', name: 'Локальный', baseUrl: 'http://127.0.0.1:1234/v1', apiKey: '', saveKey: false }],
    promptProfiles: [],
    agents: [],
    personas: [],
    files: [],
    projectMemories: {},
    compactionSettings: {},
    ...extra,
  };
}

async function withBackupServer(run, { backupDir, projectRootStore } = {}) {
  const tempRoot = await mkdtemp(join(tmpdir(), 'web-chat-backup-'));
  await writeFile(join(tempRoot, 'local_chat_ui.html'), '<!doctype html><title>ok</title>', 'utf8');
  const store = projectRootStore ?? createProjectRootStore({
    env: {},
    argv: [],
    cwd: tempRoot,
    localFile: join(tempRoot, '.local', 'web-chat-roots.json'),
    selectProjectRoot: async () => null,
  });
  const options = { projectRootStore: store };
  if (backupDir !== undefined) {
    options.workspaceBackupDir = backupDir;
  } else {
    options.workspaceBackupDir = join(tempRoot, '.local', 'backups');
  }

  const server = createStaticServer(tempRoot, options);
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const { port } = server.address();

  try {
    await run({
      port,
      origin: `http://127.0.0.1:${port}`,
      token: store.token,
      tempRoot,
      backupDir: options.workspaceBackupDir,
      server,
    });
  } finally {
    await new Promise((closed) => {
      server.close(closed);
    });
  }
}

function backupHeaders(origin, token) {
  return {
    'Content-Type': 'application/json',
    Origin: origin,
    'X-Web-Chat-Token': token,
  };
}

async function requestServerDirectly(server, { url, method = 'GET', headers = {}, remoteAddress = '127.0.0.1', body = '' }) {
  const listener = server.listeners('request')[0];
  assert.equal(typeof listener, 'function');

  const req = Readable.from(body ? [Buffer.from(body)] : []);
  req.url = url;
  req.method = method;
  req.headers = headers;
  req.socket = { remoteAddress };

  return new Promise((done) => {
    const chunks = [];
    const res = {
      statusCode: 200,
      headersSent: false,
      setHeader() {},
      getHeader() {
        return undefined;
      },
      writeHead(status) {
        res.statusCode = status;
        return res;
      },
      write(chunk) {
        if (chunk) {
          chunks.push(Buffer.from(chunk));
        }
        return true;
      },
      end(chunk) {
        if (chunk) {
          chunks.push(Buffer.from(chunk));
        }
        done({ status: res.statusCode, body: Buffer.concat(chunks).toString('utf8') });
      },
    };
    listener(req, res);
  });
}

async function listBackupFiles(backupDir) {
  try {
    const entries = await readdir(backupDir);
    return entries.filter((name) => name.endsWith('.json')).sort();
  } catch {
    return [];
  }
}

// 1. Успешная запись снимка: сервер сам задаёт имя и кладёт файл только в свой каталог.
await withBackupServer(async ({ origin, token, backupDir }) => {
  const response = await fetch(`${origin}${BACKUP_ROUTE}`, {
    method: 'POST',
    headers: backupHeaders(origin, token),
    body: JSON.stringify({ backup: cleanBackupPayload(), name: '../../escape.json' }),
  });
  assert.equal(response.status, 200, 'clean backup must be accepted');
  const payload = await response.json();
  assert.equal(payload.ok, true);
  assert.match(payload.name, /^workspace-\d{8}-\d{6}-[0-9a-z]{4,}\.json$/, 'server must generate the snapshot name');
  assert.equal(typeof payload.savedAt, 'string');
  assert.ok(Number(payload.bytes) > 0);

  const files = await listBackupFiles(backupDir);
  assert.deepEqual(files, [payload.name], 'exactly one snapshot must exist in the backup directory');
  const written = JSON.parse(await readFile(join(backupDir, payload.name), 'utf8'));
  assert.equal(written.chats[0].id, 'c1');
  assert.equal(written.settings.apiKey, '');
});

// 2. Список снимков и чтение конкретного снимка для восстановления.
await withBackupServer(async ({ origin, token }) => {
  const first = await (await fetch(`${origin}${BACKUP_ROUTE}`, {
    method: 'POST',
    headers: backupHeaders(origin, token),
    body: JSON.stringify({ backup: cleanBackupPayload() }),
  })).json();

  const listResponse = await fetch(`${origin}${BACKUP_ROUTE}`, {
    headers: { Origin: origin, 'X-Web-Chat-Token': token },
  });
  assert.equal(listResponse.status, 200);
  const listPayload = await listResponse.json();
  assert.equal(listPayload.ok, true);
  assert.ok(Array.isArray(listPayload.backups));
  assert.equal(listPayload.backups.length, 1);
  assert.equal(listPayload.backups[0].name, first.name);
  assert.equal(typeof listPayload.backups[0].savedAt, 'string');
  assert.ok(Number(listPayload.backups[0].bytes) > 0);
  assert.equal(Object.hasOwn(listPayload.backups[0], 'path'), false, 'list must not leak absolute disk paths');

  const readResponse = await fetch(`${origin}${READ_ROUTE}`, {
    method: 'POST',
    headers: backupHeaders(origin, token),
    body: JSON.stringify({ name: first.name }),
  });
  assert.equal(readResponse.status, 200);
  const readPayload = await readResponse.json();
  assert.equal(readPayload.ok, true);
  assert.equal(readPayload.name, first.name);
  assert.equal(readPayload.backup.chats[0].id, 'c1');
});

// 3. Чтение защищено от traversal и неизвестных имён.
await withBackupServer(async ({ origin, token }) => {
  for (const name of ['../../server.js', '..\\server.js', '/etc/passwd', 'workspace-2026.json/../server.js', '']) {
    const response = await fetch(`${origin}${READ_ROUTE}`, {
      method: 'POST',
      headers: backupHeaders(origin, token),
      body: JSON.stringify({ name }),
    });
    assert.equal(response.status, 400, `traversal-like name must be rejected: ${name}`);
    assert.equal((await response.json()).error.code, 'bad_backup_name');
  }

  const missing = await fetch(`${origin}${READ_ROUTE}`, {
    method: 'POST',
    headers: backupHeaders(origin, token),
    body: JSON.stringify({ name: 'workspace-20260726-120000-abcd.json' }),
  });
  assert.equal(missing.status, 404);
  assert.equal((await missing.json()).error.code, 'backup_not_found');
});

// 4. Секреты в снимке отклоняются до записи на диск.
await withBackupServer(async ({ origin, token, backupDir }) => {
  const cases = [
    cleanBackupPayload({ settings: { apiKey: 'sk-live-secret', apiKeyConfigured: true } }),
    cleanBackupPayload({
      profiles: [{ id: 'p1', name: 'Ключ', baseUrl: 'http://127.0.0.1:1234/v1', apiKey: 'sk-secret', saveKey: true }],
    }),
    cleanBackupPayload({
      profiles: [{ id: 'p1', name: 'Ключ', baseUrl: 'http://127.0.0.1:1234/v1', apiKey: '', saveKey: true }],
    }),
  ];

  for (const backup of cases) {
    const response = await fetch(`${origin}${BACKUP_ROUTE}`, {
      method: 'POST',
      headers: backupHeaders(origin, token),
      body: JSON.stringify({ backup }),
    });
    assert.equal(response.status, 400, 'snapshot with secrets must be rejected');
    assert.equal((await response.json()).error.code, 'secret_in_backup');
  }

  assert.deepEqual(await listBackupFiles(backupDir), [], 'rejected snapshots must not touch disk');
});

// 5. Структурно неполный снимок отклоняется.
await withBackupServer(async ({ origin, token, backupDir }) => {
  for (const backup of [null, 'text', [], {}, { chats: {}, settings: {} }, { chats: [] }]) {
    const response = await fetch(`${origin}${BACKUP_ROUTE}`, {
      method: 'POST',
      headers: backupHeaders(origin, token),
      body: JSON.stringify({ backup }),
    });
    assert.equal(response.status, 400, `invalid backup shape must be rejected: ${JSON.stringify(backup)}`);
    assert.equal((await response.json()).error.code, 'invalid_backup');
  }

  assert.deepEqual(await listBackupFiles(backupDir), []);
});

// 6. Ретенция: остаются только последние снимки.
await withBackupServer(async ({ origin, token, backupDir }) => {
  const limitResponse = await fetch(`${origin}${BACKUP_ROUTE}`, {
    headers: { Origin: origin, 'X-Web-Chat-Token': token },
  });
  const { retention } = await limitResponse.json();
  assert.equal(Number.isInteger(retention), true, 'list response must expose retention limit');
  assert.ok(retention >= 3 && retention <= 50);

  const names = [];
  for (let index = 0; index < retention + 2; index += 1) {
    const saved = await (await fetch(`${origin}${BACKUP_ROUTE}`, {
      method: 'POST',
      headers: backupHeaders(origin, token),
      body: JSON.stringify({ backup: cleanBackupPayload({ chats: [{ id: `c${index}`, title: `Чат ${index}`, messages: [] }] }) }),
    })).json();
    assert.equal(saved.ok, true);
    names.push(saved.name);
  }

  const files = await listBackupFiles(backupDir);
  assert.equal(files.length, retention, 'retention must cap stored snapshots');
  for (const staleName of names.slice(0, 2)) {
    assert.equal(files.includes(staleName), false, `stale snapshot must be removed: ${staleName}`);
  }
  for (const keptName of names.slice(2)) {
    assert.equal(files.includes(keptName), true, `recent snapshot must be kept: ${keptName}`);
  }
});

// 7. Ретенция не трогает посторонние файлы в каталоге.
await withBackupServer(async ({ origin, token, backupDir }) => {
  await fetch(`${origin}${BACKUP_ROUTE}`, {
    method: 'POST',
    headers: backupHeaders(origin, token),
    body: JSON.stringify({ backup: cleanBackupPayload() }),
  });
  await writeFile(join(backupDir, 'keep-me.txt'), 'not a snapshot', 'utf8');

  const limit = (await (await fetch(`${origin}${BACKUP_ROUTE}`, {
    headers: { Origin: origin, 'X-Web-Chat-Token': token },
  })).json()).retention;
  for (let index = 0; index < limit + 3; index += 1) {
    await fetch(`${origin}${BACKUP_ROUTE}`, {
      method: 'POST',
      headers: backupHeaders(origin, token),
      body: JSON.stringify({ backup: cleanBackupPayload() }),
    });
  }

  const entries = await readdir(backupDir);
  assert.equal(entries.includes('keep-me.txt'), true, 'retention must only remove generated snapshots');
});

// 8. Слишком большой снимок отклоняется.
await withBackupServer(async ({ origin, token, backupDir }) => {
  const huge = cleanBackupPayload({
    chats: [{ id: 'big', title: 'big', messages: [{ role: 'user', content: 'x'.repeat(40 * 1024 * 1024) }] }],
  });
  // Сервер отвечает 413 и закрывает соединение, поэтому клиент может увидеть либо ответ, либо обрыв.
  let rejectedStatus = 'network-error';
  try {
    const response = await fetch(`${origin}${BACKUP_ROUTE}`, {
      method: 'POST',
      headers: backupHeaders(origin, token),
      body: JSON.stringify({ backup: huge }),
    });
    rejectedStatus = response.status;
    if (response.status === 413) {
      assert.equal((await response.json()).error.code, 'payload_too_large');
    } else {
      await response.text();
    }
  } catch {
    rejectedStatus = 'network-error';
  }
  assert.equal(
    rejectedStatus === 413 || rejectedStatus === 'network-error',
    true,
    `oversized snapshot must be refused, got ${rejectedStatus}`,
  );
  assert.deepEqual(await listBackupFiles(backupDir), [], 'oversized snapshot must not touch disk');
});

// 9. Транспортные границы: content-type, origin, token, метод.
await withBackupServer(async ({ origin, token, backupDir }) => {
  const wrongType = await fetch(`${origin}${BACKUP_ROUTE}`, {
    method: 'POST',
    headers: { 'Content-Type': 'text/plain', Origin: origin, 'X-Web-Chat-Token': token },
    body: JSON.stringify({ backup: cleanBackupPayload() }),
  });
  assert.equal(wrongType.status, 415);
  assert.equal((await wrongType.json()).error.code, 'json_required');

  const foreignOrigin = await fetch(`${origin}${BACKUP_ROUTE}`, {
    method: 'POST',
    headers: backupHeaders('http://attacker.test', token),
    body: JSON.stringify({ backup: cleanBackupPayload() }),
  });
  assert.equal(foreignOrigin.status, 403);
  assert.equal((await foreignOrigin.json()).error.code, 'same_origin_required');

  const badToken = await fetch(`${origin}${BACKUP_ROUTE}`, {
    method: 'POST',
    headers: backupHeaders(origin, 'wrong-token-value'),
    body: JSON.stringify({ backup: cleanBackupPayload() }),
  });
  assert.equal(badToken.status, 403);
  assert.equal((await badToken.json()).error.code, 'bad_token');

  const noTokenList = await fetch(`${origin}${BACKUP_ROUTE}`, { headers: { Origin: origin } });
  assert.equal(noTokenList.status, 403);
  assert.equal((await noTokenList.json()).error.code, 'bad_token');

  const wrongMethod = await fetch(`${origin}${BACKUP_ROUTE}`, {
    method: 'DELETE',
    headers: backupHeaders(origin, token),
  });
  assert.equal(wrongMethod.status, 405);

  assert.deepEqual(await listBackupFiles(backupDir), [], 'rejected transport must not write snapshots');
});

// 10. Не-loopback клиент не имеет доступа к каталогу бэкапов.
{
  const tempRoot = await mkdtemp(join(tmpdir(), 'web-chat-backup-remote-'));
  await writeFile(join(tempRoot, 'local_chat_ui.html'), '<!doctype html><title>ok</title>', 'utf8');
  const store = createProjectRootStore({
    env: {},
    argv: [],
    cwd: tempRoot,
    localFile: join(tempRoot, '.local', 'web-chat-roots.json'),
    selectProjectRoot: async () => null,
  });
  const server = createStaticServer(tempRoot, {
    projectRootStore: store,
    workspaceBackupDir: join(tempRoot, '.local', 'backups'),
  });

  for (const route of [BACKUP_ROUTE, READ_ROUTE]) {
    const response = await requestServerDirectly(server, {
      url: route,
      method: 'POST',
      remoteAddress: '10.0.0.5',
      headers: {
        host: '127.0.0.1:4173',
        origin: 'http://127.0.0.1:4173',
        'content-type': 'application/json',
        'x-web-chat-token': store.token,
      },
      body: JSON.stringify({ backup: cleanBackupPayload(), name: 'workspace-20260726-120000-abcd.json' }),
    });
    assert.equal(response.status, 403, `${route} must be loopback-only`);
    assert.equal(JSON.parse(response.body).error.code, 'loopback_required');
  }

  const spoofedHost = await requestServerDirectly(server, {
    url: BACKUP_ROUTE,
    method: 'GET',
    remoteAddress: '127.0.0.1',
    headers: { host: 'attacker.test', 'x-web-chat-token': store.token },
  });
  assert.equal(spoofedHost.status, 403);

  assert.deepEqual(await listBackupFiles(join(tempRoot, '.local', 'backups')), []);
}

// 11. Каталог снимков закрыт от статической раздачи.
await withBackupServer(async ({ origin, token }) => {
  const saved = await (await fetch(`${origin}${BACKUP_ROUTE}`, {
    method: 'POST',
    headers: backupHeaders(origin, token),
    body: JSON.stringify({ backup: cleanBackupPayload() }),
  })).json();

  for (const path of [`/.local/backups/${saved.name}`, '/.local/backups/', `/.LOCAL/backups/${saved.name}`]) {
    const response = await fetch(`${origin}${path}`);
    assert.equal(response.status === 403 || response.status === 404, true, `static access must be blocked: ${path}`);
    const body = await response.text();
    assert.equal(body.includes('"chats"'), false, 'snapshot content must never be served over HTTP');
  }
});

console.log('workspace backup disk contract: PASS');
