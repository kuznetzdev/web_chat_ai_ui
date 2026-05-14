import { createReadStream } from 'node:fs';
import { realpath, stat } from 'node:fs/promises';
import { createServer } from 'node:http';
import { dirname, extname, isAbsolute, relative, resolve, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import {
  buildProjectRoots,
  createProjectIndex,
  ProjectFileError,
  publicRoots,
  searchProject,
} from './src/project_files.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const DEFAULT_PORT = 4173;
const HOST = '127.0.0.1';

const MIME_TYPES = new Map([
  ['.html', 'text/html; charset=utf-8'],
  ['.js', 'text/javascript; charset=utf-8'],
  ['.css', 'text/css; charset=utf-8'],
  ['.json', 'application/json; charset=utf-8'],
  ['.md', 'text/markdown; charset=utf-8'],
  ['.svg', 'image/svg+xml'],
  ['.png', 'image/png'],
  ['.jpg', 'image/jpeg'],
  ['.jpeg', 'image/jpeg'],
  ['.webp', 'image/webp'],
  ['.ico', 'image/x-icon'],
  ['.txt', 'text/plain; charset=utf-8'],
  ['.map', 'application/json; charset=utf-8'],
]);

const NO_CACHE_HEADERS = {
  'Cache-Control': 'no-store, no-cache, must-revalidate, max-age=0, proxy-revalidate',
  Pragma: 'no-cache',
  Expires: '0',
  'X-Content-Type-Options': 'nosniff',
};

const BLOCKED_ROOT_FILES = new Set([
  'package.json',
  'package-lock.json',
  'pnpm-lock.yaml',
  'yarn.lock',
  'server.js',
]);
const BLOCKED_STATIC_DIR_NAMES = new Set(['.git']);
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

async function readJsonBody(req) {
  const chunks = [];
  let size = 0;

  for await (const chunk of req) {
    size += chunk.length;
    if (size > MAX_JSON_BODY_BYTES) {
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

async function handleProjectApi(req, res, rootsPromise) {
  const rawTarget = req.url ?? '/';
  const routePath = rawTarget.split(/[?#]/, 1)[0] || '/';

  try {
    if (routePath === '/api/project-roots') {
      if (req.method !== 'GET' && req.method !== 'HEAD') {
        sendMethodNotAllowed(res, 'GET, HEAD', req.method);
        return;
      }

      const roots = await rootsPromise;
      sendJson(res, 200, { ok: true, roots: publicRoots(roots) }, req.method);
      return;
    }

    if (routePath === '/api/project-index' || routePath === '/api/project-search') {
      if (req.method !== 'POST') {
        sendMethodNotAllowed(res, 'POST', req.method);
        return;
      }

      const body = await readJsonBody(req);
      if (!body || typeof body !== 'object' || Array.isArray(body)) {
        throw new ProjectFileError(400, 'invalid_json', 'request body must be a JSON object');
      }

      const roots = await rootsPromise;
      const payload = routePath === '/api/project-index'
        ? await createProjectIndex(roots, body)
        : await searchProject(roots, body);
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

  sendHeaders(res, 200, contentType(filePath));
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

export function createStaticServer(root = __dirname) {
  const resolvedRoot = resolve(root);
  const projectRootsPromise = buildProjectRoots();

  return createServer((req, res) => {
    const rawTarget = req.url ?? '/';
    const rawPath = rawTarget.split(/[?#]/, 1)[0] || '/';
    if (rawPath.startsWith('/api/project-')) {
      if (!isLoopbackRequest(req)) {
        sendJson(res, 403, { ok: false, error: { code: 'loopback_required', message: 'Project API is available only from loopback.' } }, req.method);
        return;
      }
      void handleProjectApi(req, res, projectRootsPromise);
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

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const port = readPort(process.env.PORT);
  const server = createStaticServer(__dirname);

  server.listen(port, HOST, () => {
    console.log(`Static server listening on http://${HOST}:${port}`);
  });
}
