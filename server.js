import { execFile } from 'node:child_process';
import { randomBytes, timingSafeEqual } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { mkdir, readFile, readdir, realpath, rename, stat, unlink, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { basename, dirname, extname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import {
  buildProjectRoots,
  createProjectIndex,
  ProjectFileError,
  publicRoot,
  publicRoots,
  readProjectFileOnDemand,
  searchProject,
} from './src/project_files.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const DEFAULT_PORT = 4173;
const HOST = '127.0.0.1';
const DEFAULT_PROJECT_ROOTS_FILE = '.local/web-chat-roots.json';
const DEFAULT_RUNTIME_ORIGIN_FILE = '.local/web-chat-origin.json';
const RUNTIME_ORIGIN_FILE_NAME = 'web-chat-origin.json';
const WEB_CHAT_TOKEN_HEADER = 'X-Web-Chat-Token';
const WEB_CHAT_SERVER_HEADER = 'X-Web-Chat-Server';
const WEB_CHAT_SERVER_MARKER = 'web-chat-ai-ui';

const WINDOWS_FOLDER_DIALOG_SCRIPT = `
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
Add-Type -AssemblyName System.Windows.Forms
[System.Windows.Forms.Application]::EnableVisualStyles()
$dialog = New-Object System.Windows.Forms.FolderBrowserDialog
$dialog.Description = 'Выберите кодовую папку. В Web Chat её можно сменить кнопкой "Код".'
$dialog.ShowNewFolderButton = $false
$result = $dialog.ShowDialog()
if ($result -eq [System.Windows.Forms.DialogResult]::OK -and -not [string]::IsNullOrWhiteSpace($dialog.SelectedPath)) {
  Write-Output $dialog.SelectedPath
}
`;

const MIME_TYPES = new Map([
  ['.html', 'text/html; charset=utf-8'],
  ['.js', 'text/javascript; charset=utf-8'],
  ['.mjs', 'text/javascript; charset=utf-8'],
  ['.css', 'text/css; charset=utf-8'],
  ['.json', 'application/json; charset=utf-8'],
  ['.md', 'text/markdown; charset=utf-8'],
  ['.svg', 'image/svg+xml'],
  ['.png', 'image/png'],
  ['.jpg', 'image/jpeg'],
  ['.jpeg', 'image/jpeg'],
  ['.webp', 'image/webp'],
  ['.ico', 'image/x-icon'],
  ['.woff2', 'font/woff2'],
  ['.txt', 'text/plain; charset=utf-8'],
  ['.map', 'application/json; charset=utf-8'],
]);

const NO_CACHE_HEADERS = {
  'Cache-Control': 'no-store, no-cache, must-revalidate, max-age=0, proxy-revalidate',
  Pragma: 'no-cache',
  Expires: '0',
  'X-Content-Type-Options': 'nosniff',
};

function sanitizeAssetCacheStamp(stamp) {
  const cleaned = String(stamp || '').replace(/[^0-9A-Za-z._-]/g, '');
  return cleaned || 'dev';
}

function isExternalAssetUrl(url) {
  return /^(?:[a-z][a-z0-9+.-]*:|\/\/)/i.test(String(url || ''));
}

export function applyAssetCacheBust(html, stamp) {
  const safeStamp = sanitizeAssetCacheStamp(stamp);
  const rewrite = (rawUrl) => {
    const url = String(rawUrl || '');
    if (!url || isExternalAssetUrl(url)) {
      return url;
    }
    const hashIndex = url.indexOf('#');
    const withoutHash = hashIndex >= 0 ? url.slice(0, hashIndex) : url;
    const hash = hashIndex >= 0 ? url.slice(hashIndex) : '';
    const queryIndex = withoutHash.indexOf('?');
    const path = queryIndex >= 0 ? withoutHash.slice(0, queryIndex) : withoutHash;
    const query = queryIndex >= 0 ? withoutHash.slice(queryIndex + 1) : '';
    const params = new URLSearchParams(query);
    params.set('v', safeStamp);
    return `${path}?${params.toString()}${hash}`;
  };

  return String(html || '')
    .replace(/(<script\b[^>]*\bsrc=")([^"]+)(")/gi, (_match, prefix, url, suffix) => `${prefix}${rewrite(url)}${suffix}`)
    .replace(/(<link\b[^>]*\bhref=")([^"]+)(")/gi, (_match, prefix, url, suffix) => `${prefix}${rewrite(url)}${suffix}`);
}

export async function resolveAssetCacheStamp(root = __dirname) {
  const resolvedRoot = resolve(root);
  let version = '0';
  try {
    const packageJson = JSON.parse(await readFile(resolve(resolvedRoot, 'package.json'), 'utf8'));
    version = sanitizeAssetCacheStamp(packageJson?.version) || '0';
  } catch {
    version = '0';
  }

  const stampFiles = [
    'local_chat_ui.html',
    'src/styles.css',
    'src/constants.js',
    'src/app_views.js',
    'src/app.js',
  ];
  const parts = [version];
  for (const relativePath of stampFiles) {
    try {
      const fileStat = await stat(resolve(resolvedRoot, relativePath));
      parts.push(String(Math.trunc(fileStat.mtimeMs)));
    } catch {
      parts.push('0');
    }
  }
  return parts.join('-');
}

const BLOCKED_ROOT_FILES = new Set([
  'package.json',
  'package-lock.json',
  'pnpm-lock.yaml',
  'yarn.lock',
  'server.js',
]);
const BLOCKED_STATIC_DIR_NAMES = new Set(['.git', '.local']);
const BLOCKED_STATIC_FILE_NAMES = new Set([
  '.npmrc',
  '.pypirc',
  '.netrc',
  'id_rsa',
  'id_dsa',
  'id_ecdsa',
  'id_ed25519',
]);
const BLOCKED_STATIC_FILE_EXTENSIONS = new Set(['.key', '.pem', '.p12', '.pfx', '.ppk']);

const MAX_JSON_BODY_BYTES = 64 * 1024;
const MAX_WEB_SEARCH_BODY_BYTES = 16 * 1024;
const MAX_SESSION_HEARTBEAT_BODY_BYTES = 4 * 1024;
const DEFAULT_IDLE_SHUTDOWN_MS = 180000;
const DEFAULT_IDLE_STARTUP_GRACE_MS = 120000;
const SESSION_SHUTDOWN_POLL_MS = 15000;
const MAX_SESSION_ID_CHARS = 200;
const DEFAULT_WORKSPACE_BACKUP_DIR = '.local/backups';
const MAX_WORKSPACE_BACKUP_BODY_BYTES = 24 * 1024 * 1024;
const WORKSPACE_BACKUP_RETENTION = 10;
const WORKSPACE_BACKUP_NAME_PATTERN = /^workspace-\d{8}-\d{6}-[0-9a-z]{4,}\.json$/;
const WORKSPACE_BACKUP_SECRET_KEYS = new Set([
  'apikey',
  'api_key',
  'secret',
  'password',
  'token',
  'authorization',
  'accesstoken',
  'access_token',
  'refreshtoken',
  'refresh_token',
]);
const WEB_SEARCH_MAX_QUERY_CHARS = 4000;
const WEB_SEARCH_MAX_RESULTS = 8;
const WEB_SEARCH_TIMEOUT_MS = 8000;
const DEFAULT_WEB_SEARCH_ENGINE = 'duckduckgo';

export function safeResolve(root, reqPath) {
  const normalizedRoot = resolve(root);
  const rootPrefix = normalizedRoot.endsWith(sep) ? normalizedRoot : `${normalizedRoot}${sep}`;

  let decodedPath;
  try {
    decodedPath = decodeURIComponent(reqPath);
  } catch {
    return null;
  }

  if (decodedPath.includes('\0')) {
    return null;
  }

  const urlPath = decodedPath.replaceAll('\\', '/');
  const absoluteUrlPath = urlPath.startsWith('/') ? urlPath : `/${urlPath}`;
  const routePath = absoluteUrlPath === '/' ? '/local_chat_ui.html' : absoluteUrlPath;
  const segments = routePath.split('/');

  if (segments.includes('..') || isBlockedStaticRoute(segments)) {
    return null;
  }

  if (segments.length === 2 && BLOCKED_ROOT_FILES.has(segments[1])) {
    return null;
  }

  const filePath = resolve(normalizedRoot, `.${routePath}`);
  const pathFromRoot = relative(normalizedRoot, filePath);

  if (pathFromRoot.startsWith('..') || isAbsolute(pathFromRoot)) {
    return null;
  }

  if (filePath !== normalizedRoot && !filePath.startsWith(rootPrefix)) {
    return null;
  }

  return filePath;
}

function isBlockedStaticRoute(segments) {
  return segments.some((segment, index) => {
    if (!segment) {
      return false;
    }

    const lowerSegment = segment.toLowerCase();
    if (BLOCKED_STATIC_DIR_NAMES.has(lowerSegment)) {
      return true;
    }

    if (index !== segments.length - 1) {
      return false;
    }

    return (
      lowerSegment.startsWith('.env')
      || BLOCKED_STATIC_FILE_NAMES.has(lowerSegment)
      || BLOCKED_STATIC_FILE_EXTENSIONS.has(extname(lowerSegment))
    );
  });
}

export function contentType(filePath) {
  return MIME_TYPES.get(extname(filePath).toLowerCase()) ?? 'application/octet-stream';
}

function isLoopbackRequest(req) {
  const address = req.socket?.remoteAddress || '';
  return address === '127.0.0.1' || address === '::1' || address === '::ffff:127.0.0.1';
}

export function sendHeaders(res, status, type) {
  res.statusCode = status;
  for (const [name, value] of Object.entries(NO_CACHE_HEADERS)) {
    res.setHeader(name, value);
  }
  res.setHeader(WEB_CHAT_SERVER_HEADER, WEB_CHAT_SERVER_MARKER);
  res.setHeader('Content-Type', type);
}

function sendJson(res, status, payload, method = 'GET') {
  const body = JSON.stringify(payload);
  sendHeaders(res, status, 'application/json; charset=utf-8');
  res.setHeader('Content-Length', String(Buffer.byteLength(body)));
  res.end(method === 'HEAD' ? undefined : body);
}

function sendMethodNotAllowed(res, allow, method = 'GET') {
  sendHeaders(res, 405, 'text/plain; charset=utf-8');
  res.setHeader('Allow', allow);
  res.end(method === 'HEAD' ? undefined : 'Method Not Allowed');
}

async function readJsonBody(req, { maxBytes = MAX_JSON_BODY_BYTES } = {}) {
  const chunks = [];
  let size = 0;

  for await (const chunk of req) {
    size += chunk.length;
    if (size > maxBytes) {
      throw new ProjectFileError(413, 'payload_too_large', 'JSON body is too large');
    }
    chunks.push(chunk);
  }

  if (chunks.length === 0) {
    return {};
  }

  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch {
    throw new ProjectFileError(400, 'invalid_json', 'request body must be valid JSON');
  }
}

export function createProjectRootStore({
  env = process.env,
  argv = process.argv.slice(2),
  cwd = process.cwd(),
  localFile = resolve(__dirname, DEFAULT_PROJECT_ROOTS_FILE),
  selectProjectRoot: selectProjectRootDialog = selectWindowsProjectRoot,
  token = createSessionToken(),
} = {}) {
  const roots = [];
  const rootsByKey = new Map();
  const persistedRootKeys = new Set();
  const persistedRootPaths = [];

  const ready = initialize();
  let mutationQueue = Promise.resolve();

  async function initialize() {
    const configuredRoots = await buildProjectRoots({ env, argv, cwd });
    for (const root of configuredRoots) {
      addRealRoot(root.realPath);
    }

    const storedPaths = await readStoredProjectRootPaths(localFile);
    for (const storedPath of storedPaths) {
      const root = await addPathAsRoot(storedPath, { ignoreMissing: true });
      if (root) {
        rememberPersistedRoot(root.realPath);
      }
    }
  }

  function addRealRoot(rootRealPath) {
    const key = normalizeProjectRootKey(rootRealPath);
    const existingRoot = rootsByKey.get(key);
    if (existingRoot) {
      return existingRoot;
    }

    const root = {
      id: `R${roots.length + 1}`,
      path: rootRealPath,
      name: basename(rootRealPath) || rootRealPath,
      realPath: rootRealPath,
    };
    rootsByKey.set(key, root);
    roots.push(root);
    return root;
  }

  async function addPathAsRoot(rawRoot, { ignoreMissing = false } = {}) {
    const rootRealPath = await resolveProjectRootPath(rawRoot, { cwd, ignoreMissing });
    if (!rootRealPath) {
      return null;
    }

    return addRealRoot(rootRealPath);
  }

  function rememberPersistedRoot(rootRealPath) {
    const key = normalizeProjectRootKey(rootRealPath);
    if (persistedRootKeys.has(key)) {
      return false;
    }

    persistedRootKeys.add(key);
    persistedRootPaths.push(rootRealPath);
    return true;
  }

  function enqueueMutation(task) {
    const result = mutationQueue.then(task, task);
    mutationQueue = result.catch(() => {});
    return result;
  }

  async function savePersistedRoots() {
    await mkdir(dirname(localFile), { recursive: true });
    const payload = `${JSON.stringify({ roots: persistedRootPaths }, null, 2)}\n`;
    await writeFile(localFile, payload, 'utf8');
  }

  return {
    token,
    ready,
    async getRoots() {
      await ready;
      return cloneProjectRoots(roots);
    },
    async addRoot(rawRoot, { persist = true } = {}) {
      await ready;
      return enqueueMutation(async () => {
        const root = await addPathAsRoot(rawRoot);
        if (persist && rememberPersistedRoot(root.realPath)) {
          await savePersistedRoots();
        }
        return cloneProjectRoot(root);
      });
    },
    async selectProjectRoot() {
      await ready;
      return selectProjectRootDialog();
    },
  };
}

function createSessionToken() {
  return randomBytes(32).toString('base64url');
}

function cloneProjectRoot(root) {
  return {
    id: root.id,
    path: root.path,
    name: root.name,
    realPath: root.realPath,
  };
}

function cloneProjectRoots(roots) {
  return roots.map((root) => cloneProjectRoot(root));
}

async function resolveProjectRootPath(rawRoot, { cwd, ignoreMissing = false }) {
  const rawRootText = typeof rawRoot === 'string' ? rawRoot.trim() : '';
  if (!rawRootText || rawRootText.includes('\0')) {
    if (ignoreMissing) {
      return '';
    }
    throw new ProjectFileError(400, 'invalid_project_root', 'project root must be an existing directory');
  }

  const resolvedRoot = resolve(cwd, rawRootText);
  let rootStat;
  let rootRealPath;
  try {
    rootStat = await stat(resolvedRoot);
    rootRealPath = await realpath(resolvedRoot);
  } catch (error) {
    if (ignoreMissing && isMissingPathError(error)) {
      return '';
    }
    if (isMissingPathError(error)) {
      throw new ProjectFileError(400, 'invalid_project_root', 'project root was not found');
    }
    throw error;
  }

  if (!rootStat.isDirectory()) {
    if (ignoreMissing) {
      return '';
    }
    throw new ProjectFileError(400, 'invalid_project_root', 'project root must be a directory');
  }

  return rootRealPath;
}

async function readStoredProjectRootPaths(localFile) {
  let rawText;
  try {
    rawText = await readFile(localFile, 'utf8');
  } catch (error) {
    if (isMissingPathError(error)) {
      return [];
    }
    console.warn('Failed to read project roots file', error);
    return [];
  }

  let data;
  try {
    data = JSON.parse(rawText);
  } catch (error) {
    console.warn('Failed to parse project roots file', error);
    return [];
  }

  const roots = Array.isArray(data) ? data : data?.roots;
  if (!Array.isArray(roots)) {
    return [];
  }

  return roots
    .map((item) => (typeof item === 'string' ? item.trim() : ''))
    .filter(Boolean);
}

function normalizeProjectRootKey(value) {
  return process.platform === 'win32' ? value.toLowerCase() : value;
}

function isMissingPathError(error) {
  return Boolean(error && typeof error === 'object' && 'code' in error && error.code === 'ENOENT');
}

async function selectWindowsProjectRoot() {
  if (process.platform !== 'win32') {
    throw new ProjectFileError(501, 'folder_dialog_unavailable', 'Folder selection is available only on Windows');
  }

  return new Promise((resolveSelect, rejectSelect) => {
    execFile(
      'powershell.exe',
      ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-STA', '-Command', WINDOWS_FOLDER_DIALOG_SCRIPT],
      { encoding: 'utf8', windowsHide: true },
      (error, stdout, stderr) => {
        if (error) {
          console.error('FolderBrowserDialog failed', stderr || error);
          rejectSelect(new ProjectFileError(500, 'folder_dialog_failed', 'Failed to open folder selection dialog'));
          return;
        }

        const selectedPath = stdout
          .split(/\r?\n/)
          .map((line) => line.trim())
          .find(Boolean);
        resolveSelect(selectedPath ?? null);
      },
    );
  });
}

function validateProjectPostRequest(req, token) {
  if (!isJsonContentType(req)) {
    return {
      status: 415,
      code: 'json_required',
      message: 'Content-Type must be application/json',
    };
  }

  if (!isAllowedSameOrigin(req)) {
    return {
      status: 403,
      code: 'same_origin_required',
      message: 'Origin must match this Web Chat server',
    };
  }

  if (!hasValidProjectRootToken(req, token)) {
    return {
      status: 403,
      code: 'bad_token',
      message: `${WEB_CHAT_TOKEN_HEADER} is missing or invalid`,
    };
  }

  return null;
}

function validateLocalJsonPostRequest(req) {
  if (!isJsonContentType(req)) {
    return {
      status: 415,
      code: 'json_required',
      message: 'Content-Type must be application/json',
    };
  }

  if (!isAllowedSameOrigin(req)) {
    return {
      status: 403,
      code: 'same_origin_required',
      message: 'Origin must match this Web Chat server',
    };
  }

  return null;
}

function validateProjectRootsReadRequest(req) {
  if (!isLoopbackHostHeader(req.headers.host)) {
    return {
      status: 403,
      code: 'same_origin_required',
      message: 'Host must match this Web Chat server',
    };
  }

  if (req.headers.origin !== undefined && !isAllowedSameOrigin(req)) {
    return {
      status: 403,
      code: 'same_origin_required',
      message: 'Origin must match this Web Chat server',
    };
  }

  return null;
}

function isJsonContentType(req) {
  const value = req.headers['content-type'];
  if (typeof value !== 'string') {
    return false;
  }

  return value.split(';', 1)[0].trim().toLowerCase() === 'application/json';
}

function isAllowedSameOrigin(req) {
  const origin = req.headers.origin;
  const host = req.headers.host;
  if (typeof origin !== 'string' || typeof host !== 'string' || !origin || !host) {
    return false;
  }

  try {
    const originUrl = new URL(origin);
    const hostUrl = new URL(`http://${host}`);
    if (originUrl.protocol !== 'http:') {
      return false;
    }
    if (!isLoopbackHostname(originUrl.hostname) || !isLoopbackHostname(hostUrl.hostname)) {
      return false;
    }
    const originPort = originUrl.port || '80';
    const hostPort = hostUrl.port || '80';
    return originPort === hostPort;
  } catch {
    return false;
  }
}

function isLoopbackHostHeader(host) {
  if (typeof host !== 'string' || !host.trim()) {
    return false;
  }

  try {
    const hostUrl = new URL(`http://${host}`);
    return isLoopbackHostname(hostUrl.hostname);
  } catch {
    return false;
  }
}

function isLoopbackHostname(hostname) {
  const normalized = String(hostname || '').trim().toLowerCase().replace(/^\[|\]$/g, '');
  return (
    normalized === 'localhost' ||
    normalized === '127.0.0.1' ||
    normalized === '::1' ||
    normalized === '0:0:0:0:0:0:0:1'
  );
}

function hasValidProjectRootToken(req, token) {
  const value = req.headers[WEB_CHAT_TOKEN_HEADER.toLowerCase()];
  if (typeof value !== 'string') {
    return false;
  }

  return matchesSessionToken(value, token);
}

function matchesSessionToken(value, token) {
  if (typeof value !== 'string' || typeof token !== 'string' || !token) {
    return false;
  }

  const actual = Buffer.from(value, 'utf8');
  const expected = Buffer.from(token, 'utf8');
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}

// navigator.sendBeacon cannot attach request headers, so the heartbeat also accepts a body token.
function hasValidHeartbeatToken(req, token, bodyToken) {
  return hasValidProjectRootToken(req, token) || matchesSessionToken(bodyToken, token);
}

export function normalizeRuntimeOrigin(rawOrigin) {
  let parsed;
  try {
    parsed = new URL(String(rawOrigin || '').trim());
  } catch {
    throw new RangeError('Runtime origin must be a valid loopback HTTP origin');
  }

  if (
    parsed.protocol !== 'http:'
    || !isLoopbackHostname(parsed.hostname)
    || parsed.username
    || parsed.password
  ) {
    throw new RangeError('Runtime origin must be a valid loopback HTTP origin');
  }

  return parsed.origin;
}

function resolveRuntimeOriginFile(rawFile) {
  const localFile = resolve(String(rawFile || ''));
  if (
    basename(localFile).toLowerCase() !== RUNTIME_ORIGIN_FILE_NAME
    || basename(dirname(localFile)).toLowerCase() !== '.local'
  ) {
    throw new RangeError(`Runtime origin marker must be ${RUNTIME_ORIGIN_FILE_NAME} inside a .local directory`);
  }
  return localFile;
}

const RUNTIME_ORIGIN_FILE_OPS = Object.freeze({
  mkdir,
  readFile,
  rename,
  unlink,
  writeFile,
});

class RuntimeOriginUnavailableError extends Error {
  constructor(cause) {
    super('Runtime origin marker is unavailable', { cause });
    this.name = 'RuntimeOriginUnavailableError';
    this.code = 'runtime_origin_unavailable';
  }
}

async function writeRuntimeOriginAtomically(localFile, origin, fileOps) {
  await fileOps.mkdir(dirname(localFile), { recursive: true });
  const tempName = `.${RUNTIME_ORIGIN_FILE_NAME}.${process.pid}-${randomBytes(6).toString('hex')}.tmp`;
  const tempFile = join(dirname(localFile), tempName);
  try {
    await fileOps.writeFile(tempFile, `${JSON.stringify({ origin }, null, 2)}\n`, { encoding: 'utf8', flag: 'wx' });
    await fileOps.rename(tempFile, localFile);
  } catch (error) {
    await fileOps.unlink(tempFile).catch((cleanupError) => {
      if (cleanupError?.code !== 'ENOENT') {
        console.warn('Failed to clean temporary runtime origin marker', cleanupError);
      }
    });
    throw error;
  }
}

export function createRuntimeOriginStore({
  currentOrigin,
  localFile,
  fileOps = RUNTIME_ORIGIN_FILE_OPS,
} = {}) {
  const normalizedCurrentOrigin = normalizeRuntimeOrigin(currentOrigin);
  const normalizedLocalFile = resolveRuntimeOriginFile(localFile);
  let previousOrigin = '';
  let changed = false;
  let initializationError = null;

  const ready = (async () => {
    let storedOrigin = '';
    try {
      const stored = JSON.parse(await fileOps.readFile(normalizedLocalFile, 'utf8'));
      storedOrigin = normalizeRuntimeOrigin(stored?.origin);
    } catch (error) {
      if (error?.code !== 'ENOENT' && !(error instanceof SyntaxError) && !(error instanceof RangeError)) {
        throw error;
      }
    }

    if (storedOrigin && storedOrigin !== normalizedCurrentOrigin) {
      previousOrigin = storedOrigin;
      changed = true;
    }
    if (storedOrigin !== normalizedCurrentOrigin) {
      await writeRuntimeOriginAtomically(normalizedLocalFile, normalizedCurrentOrigin, fileOps);
    }
  })().catch((error) => {
    initializationError = error;
  });

  return {
    ready,
    async getStatus() {
      await ready;
      if (initializationError) {
        throw new RuntimeOriginUnavailableError(initializationError);
      }
      return {
        currentOrigin: normalizedCurrentOrigin,
        previousOrigin,
        changed,
      };
    },
  };
}

async function handleProjectApi(req, res, projectRootStore, sessionMonitor = null) {
  const rawTarget = req.url ?? '/';
  const routePath = rawTarget.split(/[?#]/, 1)[0] || '/';

  try {
    if (routePath === '/api/project-roots') {
      if (req.method !== 'GET' && req.method !== 'HEAD') {
        sendMethodNotAllowed(res, 'GET, HEAD', req.method);
        return;
      }

      const guardError = validateProjectRootsReadRequest(req);
      if (guardError) {
        sendJson(res, guardError.status, { ok: false, error: { code: guardError.code, message: guardError.message } }, req.method);
        return;
      }

      const roots = await projectRootStore.getRoots();
      sendJson(res, 200, {
        ok: true,
        roots: publicRoots(roots),
        token: projectRootStore.token,
        idleShutdownMs: sessionMonitor ? sessionMonitor.snapshot().idleMs : 0,
      }, req.method);
      return;
    }

    if (routePath === '/api/project-roots/select') {
      if (req.method !== 'POST') {
        sendMethodNotAllowed(res, 'POST', req.method);
        return;
      }

      const guardError = validateProjectPostRequest(req, projectRootStore.token);
      if (guardError) {
        sendJson(res, guardError.status, { ok: false, error: { code: guardError.code, message: guardError.message } }, req.method);
        return;
      }

      const body = await readJsonBody(req);
      if (!body || typeof body !== 'object' || Array.isArray(body)) {
        throw new ProjectFileError(400, 'invalid_json', 'request body must be a JSON object');
      }

      const selectedPath = await projectRootStore.selectProjectRoot();
      if (!selectedPath) {
        const roots = await projectRootStore.getRoots();
        sendJson(res, 200, { ok: true, cancelled: true, roots: publicRoots(roots) }, req.method);
        return;
      }

      const root = await projectRootStore.addRoot(selectedPath);
      const roots = await projectRootStore.getRoots();
      sendJson(res, 200, { ok: true, root: publicRoot(root), roots: publicRoots(roots) }, req.method);
      return;
    }

    if (routePath === '/api/project-index' || routePath === '/api/project-search' || routePath === '/api/project-read') {
      if (req.method !== 'POST') {
        sendMethodNotAllowed(res, 'POST', req.method);
        return;
      }

      const guardError = validateProjectPostRequest(req, projectRootStore.token);
      if (guardError) {
        sendJson(res, guardError.status, { ok: false, error: { code: guardError.code, message: guardError.message } }, req.method);
        return;
      }

      const body = await readJsonBody(req);
      if (!body || typeof body !== 'object' || Array.isArray(body)) {
        throw new ProjectFileError(400, 'invalid_json', 'request body must be a JSON object');
      }

      const roots = await projectRootStore.getRoots();
      const payload = routePath === '/api/project-index'
        ? await createProjectIndex(roots, body)
        : routePath === '/api/project-search'
          ? await searchProject(roots, body)
          : await readProjectFileOnDemand(roots, body);
      sendJson(res, 200, payload, req.method);
      return;
    }

    sendJson(res, 404, { ok: false, error: { code: 'not_found', message: 'API route was not found' } }, req.method);
  } catch (error) {
    if (error instanceof ProjectFileError) {
      sendJson(res, error.status, { ok: false, error: { code: error.code, message: error.message } }, req.method);
      return;
    }

    console.error('Project API failed', error);
    sendJson(res, 500, { ok: false, error: { code: 'internal_error', message: 'Internal Server Error' } }, req.method);
  }
}

let workspaceBackupSequence = 0;

function nextWorkspaceBackupName(now = new Date()) {
  const pad = (value, size = 2) => String(value).padStart(size, '0');
  const stamp = `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}-${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`;
  workspaceBackupSequence = (workspaceBackupSequence + 1) % 1296;
  const ordered = `${pad(now.getMilliseconds(), 3)}${workspaceBackupSequence.toString(36).padStart(2, '0')}`;
  return `workspace-${stamp}-${ordered}.json`;
}

function findWorkspaceBackupSecret(value, keyPath = []) {
  if (Array.isArray(value)) {
    for (let index = 0; index < value.length; index += 1) {
      const found = findWorkspaceBackupSecret(value[index], [...keyPath, String(index)]);
      if (found) {
        return found;
      }
    }
    return null;
  }

  if (!value || typeof value !== 'object') {
    return null;
  }

  for (const [key, child] of Object.entries(value)) {
    const normalizedKey = key.toLowerCase();
    if (WORKSPACE_BACKUP_SECRET_KEYS.has(normalizedKey) && typeof child === 'string' && child.trim()) {
      return [...keyPath, key].join('.');
    }
    if (normalizedKey === 'savekey' && child === true) {
      return [...keyPath, key].join('.');
    }
    const found = findWorkspaceBackupSecret(child, [...keyPath, key]);
    if (found) {
      return found;
    }
  }

  return null;
}

function isPlainObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function assertUsableWorkspaceBackup(backup) {
  if (!isPlainObject(backup)) {
    throw new ProjectFileError(400, 'invalid_backup', 'backup must be a JSON object');
  }
  if (!Array.isArray(backup.chats)) {
    throw new ProjectFileError(400, 'invalid_backup', 'backup.chats must be an array');
  }
  if (!isPlainObject(backup.settings)) {
    throw new ProjectFileError(400, 'invalid_backup', 'backup.settings must be an object');
  }
  if (!Array.isArray(backup.profiles)) {
    throw new ProjectFileError(400, 'invalid_backup', 'backup.profiles must be an array');
  }

  const secretPath = findWorkspaceBackupSecret(backup);
  if (secretPath) {
    throw new ProjectFileError(400, 'secret_in_backup', `backup must not carry secrets: ${secretPath}`);
  }
}

export function createWorkspaceBackupStore({ dir, retention = WORKSPACE_BACKUP_RETENTION } = {}) {
  const backupDir = resolve(dir);
  const limit = Math.max(1, Math.floor(Number(retention) || WORKSPACE_BACKUP_RETENTION));

  async function listNames() {
    let entries;
    try {
      entries = await readdir(backupDir);
    } catch (error) {
      if (error && error.code === 'ENOENT') {
        return [];
      }
      throw error;
    }

    return entries.filter((name) => WORKSPACE_BACKUP_NAME_PATTERN.test(name)).sort().reverse();
  }

  async function applyRetention() {
    const names = await listNames();
    for (const staleName of names.slice(limit)) {
      try {
        await unlink(join(backupDir, staleName));
      } catch (error) {
        if (!error || error.code !== 'ENOENT') {
          console.warn('Failed to remove stale workspace snapshot', staleName, error);
        }
      }
    }
  }

  return {
    retention: limit,
    async save(backup) {
      assertUsableWorkspaceBackup(backup);
      const name = nextWorkspaceBackupName();
      const body = JSON.stringify(backup);
      await mkdir(backupDir, { recursive: true });
      const target = join(backupDir, name);
      if (!isPathInside(backupDir, target)) {
        throw new ProjectFileError(400, 'bad_backup_name', 'snapshot path escaped the backup directory');
      }
      await writeFile(target, body, 'utf8');
      await applyRetention();
      const info = await stat(target);
      return { name, savedAt: info.mtime.toISOString(), bytes: info.size };
    },
    async list() {
      const names = await listNames();
      const items = [];
      for (const name of names) {
        try {
          const info = await stat(join(backupDir, name));
          items.push({ name, savedAt: info.mtime.toISOString(), bytes: info.size });
        } catch (error) {
          if (!error || error.code !== 'ENOENT') {
            throw error;
          }
        }
      }
      return items;
    },
    async read(rawName) {
      const name = String(rawName || '');
      if (!WORKSPACE_BACKUP_NAME_PATTERN.test(name)) {
        throw new ProjectFileError(400, 'bad_backup_name', 'snapshot name has an unexpected shape');
      }

      const target = join(backupDir, name);
      if (!isPathInside(backupDir, target)) {
        throw new ProjectFileError(400, 'bad_backup_name', 'snapshot path escaped the backup directory');
      }

      let raw;
      let info;
      try {
        info = await stat(target);
        raw = await readFile(target, 'utf8');
      } catch (error) {
        if (error && error.code === 'ENOENT') {
          throw new ProjectFileError(404, 'backup_not_found', 'snapshot was not found');
        }
        throw error;
      }

      try {
        return { name, savedAt: info.mtime.toISOString(), bytes: info.size, backup: JSON.parse(raw) };
      } catch {
        throw new ProjectFileError(422, 'backup_unreadable', 'snapshot is not valid JSON');
      }
    },
  };
}

function validateWorkspaceBackupReadRequest(req, token) {
  if (!isLoopbackHostHeader(req.headers.host)) {
    return {
      status: 403,
      code: 'same_origin_required',
      message: 'Host must match this Web Chat server',
    };
  }

  if (req.headers.origin !== undefined && !isAllowedSameOrigin(req)) {
    return {
      status: 403,
      code: 'same_origin_required',
      message: 'Origin must match this Web Chat server',
    };
  }

  if (!hasValidProjectRootToken(req, token)) {
    return {
      status: 403,
      code: 'bad_token',
      message: `${WEB_CHAT_TOKEN_HEADER} is missing or invalid`,
    };
  }

  return null;
}

async function handleRuntimeOriginApi(req, res, runtimeOriginStore, token) {
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    sendMethodNotAllowed(res, 'GET, HEAD', req.method);
    return;
  }

  const guardError = validateWorkspaceBackupReadRequest(req, token);
  if (guardError) {
    sendJson(res, guardError.status, { ok: false, error: { code: guardError.code, message: guardError.message } }, req.method);
    return;
  }

  if (!runtimeOriginStore) {
    sendJson(res, 503, {
      ok: false,
      error: {
        code: 'runtime_origin_unavailable',
        message: 'Runtime origin status is unavailable for this server process',
      },
    }, req.method);
    return;
  }

  try {
    const status = await runtimeOriginStore.getStatus();
    sendJson(res, 200, { ok: true, ...status }, req.method);
  } catch (error) {
    if (error instanceof RuntimeOriginUnavailableError) {
      console.error('Runtime origin status unavailable', error.cause ?? error);
      sendJson(res, 503, {
        ok: false,
        error: {
          code: 'runtime_origin_unavailable',
          message: 'Runtime origin status is unavailable for this server process',
        },
      }, req.method);
      return;
    }
    console.error('Runtime origin status failed', error);
    sendJson(res, 500, { ok: false, error: { code: 'internal_error', message: 'Internal Server Error' } }, req.method);
  }
}

export function createSessionMonitor({
  idleMs = DEFAULT_IDLE_SHUTDOWN_MS,
  startupGraceMs = DEFAULT_IDLE_STARTUP_GRACE_MS,
  now = () => Date.now(),
} = {}) {
  const sessions = new Map();
  const startedAt = now();
  let lastActivityAt = startedAt;
  let sawSession = false;

  // A tab that stops sending heartbeats is treated as gone after one idle budget.
  function dropExpiredSessions(current) {
    for (const [sessionId, seenAt] of sessions) {
      if (current - seenAt > idleMs) {
        sessions.delete(sessionId);
      }
    }
  }

  function activeSessions() {
    dropExpiredSessions(now());
    return sessions.size;
  }

  return {
    heartbeat(sessionId) {
      const current = now();
      dropExpiredSessions(current);
      sessions.set(String(sessionId), current);
      sawSession = true;
      lastActivityAt = current;
      return sessions.size;
    },
    close(sessionId) {
      const current = now();
      dropExpiredSessions(current);
      sessions.delete(String(sessionId));
      sawSession = true;
      lastActivityAt = current;
      return sessions.size;
    },
    activeSessions,
    shouldShutdown() {
      const current = now();
      dropExpiredSessions(current);
      if (sessions.size > 0) {
        return false;
      }
      if (!sawSession) {
        return current - startedAt > startupGraceMs;
      }
      return current - lastActivityAt > idleMs;
    },
    snapshot() {
      return {
        idleMs,
        startupGraceMs,
        startedAt,
        lastActivityAt,
        activeSessions: activeSessions(),
      };
    },
  };
}

async function handleSessionHeartbeatApi(req, res, sessionMonitor, token) {
  if (req.method !== 'POST') {
    sendMethodNotAllowed(res, 'POST', req.method);
    return;
  }

  if (!sessionMonitor) {
    sendJson(res, 503, {
      ok: false,
      error: {
        code: 'idle_shutdown_disabled',
        message: 'Idle shutdown is not enabled for this server process',
      },
    }, req.method);
    return;
  }

  const guardError = validateLocalJsonPostRequest(req);
  if (guardError) {
    sendJson(res, guardError.status, { ok: false, error: { code: guardError.code, message: guardError.message } }, req.method);
    return;
  }

  let body;
  try {
    body = await readJsonBody(req, { maxBytes: MAX_SESSION_HEARTBEAT_BODY_BYTES });
  } catch (error) {
    const status = error instanceof ProjectFileError ? error.status : 400;
    const code = error instanceof ProjectFileError ? error.code : 'invalid_json';
    sendJson(res, status, { ok: false, error: { code, message: 'request body must be valid JSON' } }, req.method);
    return;
  }

  if (!hasValidHeartbeatToken(req, token, body?.token)) {
    sendJson(res, 403, {
      ok: false,
      error: { code: 'bad_token', message: `${WEB_CHAT_TOKEN_HEADER} is missing or invalid` },
    }, req.method);
    return;
  }

  const sessionId = typeof body?.sessionId === 'string' ? body.sessionId.trim() : '';
  if (!sessionId || sessionId.length > MAX_SESSION_ID_CHARS) {
    sendJson(res, 400, {
      ok: false,
      error: { code: 'invalid_session', message: 'sessionId must be a non-empty short string' },
    }, req.method);
    return;
  }

  const activeSessions = body?.closing === true
    ? sessionMonitor.close(sessionId)
    : sessionMonitor.heartbeat(sessionId);

  sendJson(res, 200, { ok: true, activeSessions }, req.method);
}

async function handleWorkspaceBackupApi(req, res, backupStore, token) {
  const rawTarget = req.url ?? '/';
  const routePath = rawTarget.split(/[?#]/, 1)[0] || '/';

  try {
    if (routePath === '/api/workspace-backup' && (req.method === 'GET' || req.method === 'HEAD')) {
      const guardError = validateWorkspaceBackupReadRequest(req, token);
      if (guardError) {
        sendJson(res, guardError.status, { ok: false, error: { code: guardError.code, message: guardError.message } }, req.method);
        return;
      }

      const backups = await backupStore.list();
      sendJson(res, 200, { ok: true, backups, retention: backupStore.retention }, req.method);
      return;
    }

    if (routePath === '/api/workspace-backup' && req.method === 'POST') {
      const guardError = validateProjectPostRequest(req, token);
      if (guardError) {
        sendJson(res, guardError.status, { ok: false, error: { code: guardError.code, message: guardError.message } }, req.method);
        return;
      }

      const body = await readJsonBody(req, { maxBytes: MAX_WORKSPACE_BACKUP_BODY_BYTES });
      if (!isPlainObject(body)) {
        throw new ProjectFileError(400, 'invalid_json', 'request body must be a JSON object');
      }

      const saved = await backupStore.save(body.backup);
      sendJson(res, 200, { ok: true, ...saved, retention: backupStore.retention }, req.method);
      return;
    }

    if (routePath === '/api/workspace-backup/read' && req.method === 'POST') {
      const guardError = validateProjectPostRequest(req, token);
      if (guardError) {
        sendJson(res, guardError.status, { ok: false, error: { code: guardError.code, message: guardError.message } }, req.method);
        return;
      }

      const body = await readJsonBody(req, { maxBytes: MAX_JSON_BODY_BYTES });
      if (!isPlainObject(body)) {
        throw new ProjectFileError(400, 'invalid_json', 'request body must be a JSON object');
      }

      const snapshot = await backupStore.read(body.name);
      sendJson(res, 200, { ok: true, ...snapshot }, req.method);
      return;
    }

    if (routePath === '/api/workspace-backup') {
      sendMethodNotAllowed(res, 'GET, HEAD, POST', req.method);
      return;
    }

    if (routePath === '/api/workspace-backup/read') {
      sendMethodNotAllowed(res, 'POST', req.method);
      return;
    }

    sendJson(res, 404, { ok: false, error: { code: 'not_found', message: 'API route was not found' } }, req.method);
  } catch (error) {
    if (error instanceof ProjectFileError) {
      if (error.code === 'payload_too_large') {
        // Тело не дочитано, поэтому соединение нельзя переиспользовать.
        res.setHeader('Connection', 'close');
      }
      sendJson(res, error.status, { ok: false, error: { code: error.code, message: error.message } }, req.method);
      if (error.code === 'payload_too_large') {
        req.destroy();
      }
      return;
    }

    console.error('Workspace backup API failed', error);
    sendJson(res, 500, { ok: false, error: { code: 'internal_error', message: 'Internal Server Error' } }, req.method);
  }
}

function decodeHtmlEntities(value) {
  return String(value || '')
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>');
}

function htmlToPlainText(value) {
  return decodeHtmlEntities(String(value || '').replace(/<[^>]*>/g, ' ')).replace(/\s+/g, ' ').trim();
}

function resolveDuckDuckGoResultUrl(value) {
  const raw = decodeHtmlEntities(value).trim();
  if (!raw) {
    return '';
  }

  try {
    const url = new URL(raw, 'https://duckduckgo.com');
    const target = url.searchParams.get('uddg');
    if (target) {
      return new URL(target).href;
    }
    return url.href;
  } catch {
    return '';
  }
}

function normalizeWebSearchItem(item, index) {
  const source = item && typeof item === 'object' ? item : {};
  const url = String(source.url || source.href || source.link || '').trim();
  if (!/^https?:\/\//i.test(url)) {
    return null;
  }

  return {
    sourceId: `W${index + 1}`,
    title: htmlToPlainText(source.title || url).slice(0, 180) || url,
    url,
    snippet: htmlToPlainText(source.snippet || source.content || source.text || '').slice(0, 1600),
    publishedAt: htmlToPlainText(source.publishedAt || source.date || '').slice(0, 80),
    score: Number.isFinite(Number(source.score)) ? Number(source.score) : null,
  };
}

export function parseDuckDuckGoHtmlResults(html, limit = WEB_SEARCH_MAX_RESULTS) {
  const results = [];
  const blocks = String(html || '').split(/<div[^>]+class="[^"]*\bresult\b[^"]*"[^>]*>/i).slice(1);
  for (const block of blocks) {
    const linkMatch = block.match(/<a[^>]+class="[^"]*\bresult__a\b[^"]*"[^>]+href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/i);
    if (!linkMatch) {
      continue;
    }
    const snippetMatch = block.match(/<a[^>]+class="[^"]*\bresult__snippet\b[^"]*"[^>]*>([\s\S]*?)<\/a>/i)
      || block.match(/<div[^>]+class="[^"]*\bresult__snippet\b[^"]*"[^>]*>([\s\S]*?)<\/div>/i);
    const url = resolveDuckDuckGoResultUrl(linkMatch[1]);
    const item = normalizeWebSearchItem({
      title: htmlToPlainText(linkMatch[2]),
      url,
      snippet: htmlToPlainText(snippetMatch?.[1] || ''),
    }, results.length);
    if (item) {
      results.push(item);
    }
    if (results.length >= limit) {
      break;
    }
  }
  return results;
}

function readFirstEnv(env, names) {
  for (const name of names) {
    const value = env?.[name];
    if (typeof value === 'string' && value.trim()) {
      return value.trim();
    }
  }
  return '';
}

function configuredWebSearchEngine(env = process.env) {
  return readFirstEnv(env, ['WEB_CHAT_WEB_SEARCH_ENGINE', 'WEB_SEARCH_ENGINE'])
    .toLowerCase()
    .replace(/[_\s]+/g, '-')
    || DEFAULT_WEB_SEARCH_ENGINE;
}

function normalizeWebSearchDomainFilterEntry(value) {
  const raw = String(value || '').trim().toLowerCase();
  if (!raw) {
    return '';
  }
  const withoutProtocol = raw.replace(/^https?:\/\//, '');
  const host = withoutProtocol
    .split('/')[0]
    .split(':')[0]
    .trim()
    .replace(/^\.+/, '');
  if (!host || host === '*' || !/^[a-z0-9*.-]+$/.test(host)) {
    return '';
  }
  return host;
}

function webSearchDomainFilterList(env = process.env) {
  const raw = readFirstEnv(env, ['WEB_CHAT_WEB_SEARCH_DOMAIN_FILTER_LIST', 'WEB_SEARCH_DOMAIN_FILTER_LIST']);
  if (!raw) {
    return [];
  }
  let entries = [];
  try {
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed)) {
      entries = parsed;
    }
  } catch {
    entries = [];
  }
  if (!entries.length) {
    entries = raw.split(/[,\n;]/);
  }
  const seen = new Set();
  const normalized = [];
  for (const entry of entries) {
    const value = normalizeWebSearchDomainFilterEntry(entry);
    if (!value || seen.has(value)) {
      continue;
    }
    seen.add(value);
    normalized.push(value);
    if (normalized.length >= 32) {
      break;
    }
  }
  return normalized;
}

function webSearchResultMatchesDomainFilter(item, domainFilter) {
  if (!domainFilter.length) {
    return true;
  }
  const rawUrl = String(item?.url || item?.href || item?.link || '').trim();
  try {
    const host = new URL(rawUrl).hostname.toLowerCase().replace(/^\.+/, '');
    return domainFilter.some((filter) => {
      if (filter.startsWith('*.')) {
        const base = filter.slice(2);
        return host.endsWith(`.${base}`);
      }
      return host === filter || host.endsWith(`.${filter}`);
    });
  } catch {
    return false;
  }
}

function parseSearxngJsonResults(payload, limit = WEB_SEARCH_MAX_RESULTS) {
  const results = [];
  const rawItems = Array.isArray(payload?.results) ? payload.results : [];
  for (const raw of rawItems) {
    const item = normalizeWebSearchItem({
      title: raw?.title,
      url: raw?.url,
      snippet: raw?.content || raw?.snippet,
      publishedAt: raw?.publishedDate || raw?.publishedAt || raw?.date,
      score: raw?.score,
    }, results.length);
    if (item) {
      results.push(item);
    }
    if (results.length >= limit) {
      break;
    }
  }
  return results;
}

async function searxngWebSearchProvider({ query, limit, fetchImpl = fetch, env = process.env, signal }) {
  const queryUrl = readFirstEnv(env, ['WEB_CHAT_SEARXNG_QUERY_URL', 'SEARXNG_QUERY_URL']);
  if (!queryUrl) {
    throw new ProjectFileError(502, 'web_search_provider_not_configured', 'SEARXNG_QUERY_URL is required for SearXNG web search');
  }
  let url;
  try {
    url = new URL(queryUrl);
  } catch {
    throw new ProjectFileError(502, 'web_search_provider_not_configured', 'SEARXNG_QUERY_URL must be an absolute URL');
  }
  url.searchParams.set('q', query);
  url.searchParams.set('format', 'json');
  url.searchParams.set('pageno', '1');
  url.searchParams.set('categories', 'general');
  url.searchParams.set('safesearch', '1');
  const language = readFirstEnv(env, ['WEB_CHAT_SEARXNG_LANGUAGE', 'SEARXNG_LANGUAGE']);
  if (language) {
    url.searchParams.set('language', language);
  }
  const response = await fetchImpl(url.href, {
    method: 'GET',
    headers: {
      'User-Agent': 'Mozilla/5.0 WebChatAI/0.17 local web search',
      Accept: 'application/json',
    },
    signal,
  });
  if (!response.ok) {
    throw new ProjectFileError(502, 'web_search_failed', `SearXNG returned HTTP ${response.status}`);
  }
  let payload;
  try {
    payload = await response.json();
  } catch {
    throw new ProjectFileError(502, 'web_search_failed', 'SearXNG returned invalid JSON');
  }
  return { engine: 'searxng', results: parseSearxngJsonResults(payload, limit) };
}

async function duckDuckGoHtmlWebSearchProvider({ query, limit, fetchImpl = fetch, signal }) {
  const url = new URL('https://html.duckduckgo.com/html/');
  url.searchParams.set('q', query);
  const response = await fetchImpl(url.href, {
    method: 'GET',
    headers: {
      'User-Agent': 'Mozilla/5.0 WebChatAI/0.17 local web search',
      Accept: 'text/html,application/xhtml+xml',
    },
    signal,
  });
  if (!response.ok) {
    throw new ProjectFileError(502, 'web_search_failed', `web search provider returned HTTP ${response.status}`);
  }
  const html = await response.text();
  return { engine: 'duckduckgo-html', results: parseDuckDuckGoHtmlResults(html, limit) };
}

async function defaultWebSearchProvider({ query, limit, fetchImpl = fetch, env = process.env }) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), WEB_SEARCH_TIMEOUT_MS);
  try {
    const engine = configuredWebSearchEngine(env);
    if (engine === 'searxng' || engine === 'searx') {
      return await searxngWebSearchProvider({ query, limit, fetchImpl, env, signal: controller.signal });
    }
    if (engine === 'duckduckgo' || engine === 'duckduckgo-html' || engine === 'ddg') {
      return await duckDuckGoHtmlWebSearchProvider({ query, limit, fetchImpl, signal: controller.signal });
    }
    throw new ProjectFileError(502, 'web_search_provider_not_configured', `Unsupported web search engine: ${engine}`);
  } finally {
    clearTimeout(timer);
  }
}

async function handleWebSearchApi(req, res, webSearchProvider = defaultWebSearchProvider, providerOptions = {}) {
  try {
    if (req.method !== 'POST') {
      sendMethodNotAllowed(res, 'POST', req.method);
      return;
    }

    const guardError = validateLocalJsonPostRequest(req);
    if (guardError) {
      sendJson(res, guardError.status, { ok: false, error: { code: guardError.code, message: guardError.message } }, req.method);
      return;
    }

    const body = await readJsonBody(req, { maxBytes: MAX_WEB_SEARCH_BODY_BYTES });
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      throw new ProjectFileError(400, 'invalid_json', 'request body must be a JSON object');
    }

    const query = String(body.query || '').replace(/\s+/g, ' ').trim().slice(0, WEB_SEARCH_MAX_QUERY_CHARS);
    if (!query) {
      throw new ProjectFileError(400, 'bad_query', 'query must be a non-empty string');
    }

    const limit = Math.max(1, Math.min(WEB_SEARCH_MAX_RESULTS, Math.floor(Number(body.limit) || 5)));
    const env = providerOptions.env ?? process.env;
    const domainFilter = webSearchDomainFilterList(env);
    const providerResult = await webSearchProvider({
      query,
      limit: domainFilter.length ? WEB_SEARCH_MAX_RESULTS : limit,
      fetchImpl: providerOptions.fetchImpl ?? fetch,
      env,
    });
    const rawResults = Array.isArray(providerResult) ? providerResult : providerResult?.results;
    const results = [];
    for (const item of Array.isArray(rawResults) ? rawResults : []) {
      if (!webSearchResultMatchesDomainFilter(item, domainFilter)) {
        continue;
      }
      const normalized = normalizeWebSearchItem(item, results.length);
      if (normalized) {
        results.push(normalized);
      }
      if (results.length >= limit) {
        break;
      }
    }

    sendJson(res, 200, {
      ok: true,
      engine: String(providerResult?.engine || 'web'),
      query,
      ...(domainFilter.length ? { domainFilter } : {}),
      results,
    }, req.method);
  } catch (error) {
    if (error instanceof ProjectFileError) {
      sendJson(res, error.status, { ok: false, error: { code: error.code, message: error.message } }, req.method);
      return;
    }
    console.error('Web search API failed', error);
    sendJson(res, 502, { ok: false, error: { code: 'web_search_failed', message: 'Web search failed' } }, req.method);
  }
}

async function sendStaticFile(req, res, root) {
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    sendHeaders(res, 405, 'text/plain; charset=utf-8');
    res.setHeader('Allow', 'GET, HEAD');
    res.end('Method Not Allowed');
    return;
  }

  const rawTarget = req.url ?? '/';
  const rawPath = rawTarget.split(/[?#]/, 1)[0] || '/';
  const filePath = safeResolve(root, rawPath);

  if (filePath === null) {
    sendHeaders(res, 403, 'text/plain; charset=utf-8');
    res.end(req.method === 'HEAD' ? undefined : 'Forbidden');
    return;
  }

  let fileStat;
  let realFilePath;
  try {
    fileStat = await stat(filePath);
    realFilePath = await realpath(filePath);
  } catch (error) {
    if (error && typeof error === 'object' && 'code' in error && error.code === 'ENOENT') {
      sendHeaders(res, 404, 'text/plain; charset=utf-8');
      res.end(req.method === 'HEAD' ? undefined : 'Not Found');
      return;
    }

    console.error('Failed to stat static file', error);
    sendHeaders(res, 500, 'text/plain; charset=utf-8');
    res.end(req.method === 'HEAD' ? undefined : 'Internal Server Error');
    return;
  }

  if (!fileStat.isFile()) {
    sendHeaders(res, 404, 'text/plain; charset=utf-8');
    res.end(req.method === 'HEAD' ? undefined : 'Not Found');
    return;
  }

  let realRoot;
  try {
    realRoot = await realpath(root);
  } catch (error) {
    console.error('Failed to resolve static root', error);
    sendHeaders(res, 500, 'text/plain; charset=utf-8');
    res.end(req.method === 'HEAD' ? undefined : 'Internal Server Error');
    return;
  }

  if (!isPathInside(realRoot, realFilePath)) {
    sendHeaders(res, 403, 'text/plain; charset=utf-8');
    res.end(req.method === 'HEAD' ? undefined : 'Forbidden');
    return;
  }

  const mime = contentType(filePath);
  const shouldCacheBustHtml = mime.startsWith('text/html');

  if (shouldCacheBustHtml) {
    let html;
    try {
      html = await readFile(realFilePath, 'utf8');
    } catch (error) {
      console.error('Failed to read HTML file', error);
      sendHeaders(res, 500, 'text/plain; charset=utf-8');
      res.end(req.method === 'HEAD' ? undefined : 'Internal Server Error');
      return;
    }

    const stamp = await resolveAssetCacheStamp(root);
    const body = applyAssetCacheBust(html, stamp);
    const payload = Buffer.from(body, 'utf8');
    sendHeaders(res, 200, mime);
    res.setHeader('Content-Length', String(payload.length));
    res.setHeader('X-Web-Chat-Asset-Stamp', sanitizeAssetCacheStamp(stamp));
    res.end(req.method === 'HEAD' ? undefined : payload);
    return;
  }

  sendHeaders(res, 200, mime);
  res.setHeader('Content-Length', String(fileStat.size));

  if (req.method === 'HEAD') {
    res.end();
    return;
  }

  createReadStream(realFilePath)
    .on('error', (error) => {
      console.error('Failed to read static file', error);
      if (!res.headersSent) {
        sendHeaders(res, 500, 'text/plain; charset=utf-8');
      }
      res.end('Internal Server Error');
    })
    .pipe(res);
}

function isPathInside(rootPath, targetPath) {
  const pathFromRoot = relative(rootPath, targetPath);
  return pathFromRoot === '' || (!pathFromRoot.startsWith('..') && !isAbsolute(pathFromRoot));
}

export function createStaticServer(root = __dirname, options = {}) {
  const resolvedRoot = resolve(root);
  const projectRootStore = options.projectRootStore ?? createProjectRootStore({
    localFile: options.projectRootsFile
      ?? (process.env.WEB_CHAT_PROJECT_ROOTS_FILE
        ? resolve(process.cwd(), process.env.WEB_CHAT_PROJECT_ROOTS_FILE)
        : resolve(resolvedRoot, DEFAULT_PROJECT_ROOTS_FILE)),
  });

  const workspaceBackupStore = options.workspaceBackupStore ?? createWorkspaceBackupStore({
    dir: options.workspaceBackupDir
      ?? (process.env.WEB_CHAT_WORKSPACE_BACKUP_DIR
        ? resolve(process.cwd(), process.env.WEB_CHAT_WORKSPACE_BACKUP_DIR)
        : resolve(resolvedRoot, DEFAULT_WORKSPACE_BACKUP_DIR)),
    retention: options.workspaceBackupRetention,
  });
  const rawRuntimeOrigin = options.runtimeOrigin ?? process.env.WEB_CHAT_RUNTIME_ORIGIN ?? '';
  const runtimeOriginStore = rawRuntimeOrigin
    ? createRuntimeOriginStore({
      currentOrigin: rawRuntimeOrigin,
      localFile: options.runtimeOriginStateFile
        ?? (process.env.WEB_CHAT_RUNTIME_ORIGIN_FILE
          ? resolve(process.cwd(), process.env.WEB_CHAT_RUNTIME_ORIGIN_FILE)
          : resolve(resolvedRoot, DEFAULT_RUNTIME_ORIGIN_FILE)),
      fileOps: options.runtimeOriginFileOps,
    })
    : null;

  return createServer((req, res) => {
    const rawTarget = req.url ?? '/';
    const rawPath = rawTarget.split(/[?#]/, 1)[0] || '/';
    if (rawPath === '/api/runtime-origin') {
      if (!isLoopbackRequest(req)) {
        sendJson(res, 403, { ok: false, error: { code: 'loopback_required', message: 'Runtime origin API is available only from loopback.' } }, req.method);
        return;
      }
      void handleRuntimeOriginApi(req, res, runtimeOriginStore, projectRootStore.token);
      return;
    }
    if (rawPath === '/api/session-heartbeat') {
      if (!isLoopbackRequest(req)) {
        sendJson(res, 403, { ok: false, error: { code: 'loopback_required', message: 'Session heartbeat API is available only from loopback.' } }, req.method);
        return;
      }
      void handleSessionHeartbeatApi(req, res, options.sessionMonitor ?? null, projectRootStore.token);
      return;
    }
    if (rawPath === '/api/workspace-backup' || rawPath === '/api/workspace-backup/read') {
      if (!isLoopbackRequest(req)) {
        sendJson(res, 403, { ok: false, error: { code: 'loopback_required', message: 'Workspace backup API is available only from loopback.' } }, req.method);
        return;
      }
      void handleWorkspaceBackupApi(req, res, workspaceBackupStore, projectRootStore.token);
      return;
    }
    if (rawPath.startsWith('/api/project-')) {
      if (!isLoopbackRequest(req)) {
        sendJson(res, 403, { ok: false, error: { code: 'loopback_required', message: 'Project API is available only from loopback.' } }, req.method);
        return;
      }
      void handleProjectApi(req, res, projectRootStore, options.sessionMonitor ?? null);
      return;
    }
    if (rawPath === '/api/web-search') {
      if (!isLoopbackRequest(req)) {
        sendJson(res, 403, { ok: false, error: { code: 'loopback_required', message: 'Web search API is available only from loopback.' } }, req.method);
        return;
      }
      void handleWebSearchApi(req, res, options.webSearchProvider, {
        fetchImpl: options.fetchImpl,
        env: options.env,
      });
      return;
    }

    void sendStaticFile(req, res, resolvedRoot);
  });
}

function readPort(value) {
  if (value === undefined || value === '') {
    return DEFAULT_PORT;
  }

  const port = Number(value);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new RangeError(`Invalid PORT value: ${value}`);
  }

  return port;
}

function readDurationMs(value, fallback) {
  if (value === undefined || value === '') {
    return fallback;
  }

  const parsed = Number(value);
  if (!Number.isFinite(parsed) || parsed < 0) {
    return fallback;
  }

  return Math.floor(parsed);
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const port = readPort(process.env.PORT);
  // Idle shutdown is opt-in: the desktop launcher enables it, plain `npm run serve` keeps running.
  const idleShutdownMs = readDurationMs(process.env.WEB_CHAT_IDLE_SHUTDOWN_MS, 0);
  const sessionMonitor = idleShutdownMs > 0
    ? createSessionMonitor({
      idleMs: idleShutdownMs,
      startupGraceMs: readDurationMs(process.env.WEB_CHAT_IDLE_STARTUP_GRACE_MS, DEFAULT_IDLE_STARTUP_GRACE_MS),
    })
    : null;

  const server = createStaticServer(__dirname, {
    runtimeOrigin: process.env.WEB_CHAT_RUNTIME_ORIGIN || `http://${HOST}:${port}`,
    sessionMonitor,
  });

  server.listen(port, HOST, () => {
    console.log(`Static server listening on http://${HOST}:${port}`);
  });

  if (sessionMonitor) {
    const shutdownTimer = setInterval(() => {
      if (!sessionMonitor.shouldShutdown()) {
        return;
      }

      clearInterval(shutdownTimer);
      console.log('No active Web Chat tabs; shutting down.');
      server.close(() => {
        process.exit(0);
      });
      setTimeout(() => {
        process.exit(0);
      }, 5000).unref();
    }, SESSION_SHUTDOWN_POLL_MS);
    shutdownTimer.unref();
  }
}
