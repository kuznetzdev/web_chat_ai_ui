import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import { createServer } from 'node:http';
import { dirname, extname, isAbsolute, relative, resolve, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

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

  if (segments.includes('..')) {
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

export function contentType(filePath) {
  return MIME_TYPES.get(extname(filePath).toLowerCase()) ?? 'application/octet-stream';
}

export function sendHeaders(res, status, type) {
  res.statusCode = status;
  for (const [name, value] of Object.entries(NO_CACHE_HEADERS)) {
    res.setHeader(name, value);
  }
  res.setHeader('Content-Type', type);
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
  try {
    fileStat = await stat(filePath);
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

  sendHeaders(res, 200, contentType(filePath));
  res.setHeader('Content-Length', String(fileStat.size));

  if (req.method === 'HEAD') {
    res.end();
    return;
  }

  createReadStream(filePath)
    .on('error', (error) => {
      console.error('Failed to read static file', error);
      if (!res.headersSent) {
        sendHeaders(res, 500, 'text/plain; charset=utf-8');
      }
      res.end('Internal Server Error');
    })
    .pipe(res);
}

export function createStaticServer(root = __dirname) {
  const resolvedRoot = resolve(root);
  return createServer((req, res) => {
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
