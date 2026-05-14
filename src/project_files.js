import { opendir, readFile, realpath, stat } from 'node:fs/promises';
import { basename, delimiter, isAbsolute, relative, resolve, sep } from 'node:path';

const EXCLUDED_DIR_NAMES = new Set([
  '.git',
  'node_modules',
  'dist',
  'build',
  'coverage',
  '.cache',
]);

const PRIVATE_KEY_FILE_NAMES = new Set([
  'id_rsa',
  'id_dsa',
  'id_ecdsa',
  'id_ed25519',
]);

const MAX_FILE_BYTES = 512 * 1024;
const MAX_FILES = 1000;
const MAX_CHUNKS = 2000;
export const MAX_VISITED_ENTRIES = 5000;
const MAX_CHUNK_LINES = 80;
const MAX_CHUNK_CHARS = 6000;
const DEFAULT_SEARCH_LIMIT = 20;
const MAX_SEARCH_LIMIT = 100;
const MARKED_SECRET_PATTERN = /(?:api[_\-\s]*key|apikey|openai[_\-\s]*api[_\-\s]*key|aws[_\-\s]*access[_\-\s]*key[_\-\s]*id|aws[_\-\s]*secret[_\-\s]*access[_\-\s]*key|authorization\s*:\s*bearer|bearer\s+[a-z0-9._~+/-]+=*|token|password|secret|private\s+key)/i;
const BARE_SECRET_TOKEN_PATTERN = /(?:\bsk-proj-[a-z0-9_-]{20,}\b|\bsk-ant-api03-[a-z0-9_-]{20,}\b|\bsk-[a-z0-9_-]{20,}\b|\bgithub_pat_[a-z0-9_]{20,}\b|\bgh[opusr]_[a-z0-9_]{20,}\b|\bnpm_[a-z0-9_-]{20,}\b|\b(?:AKIA|ASIA)[A-Z0-9]{16}\b|\bAIza[a-z0-9_-]{30,}\b|\bhf_[a-z0-9]{20,}\b|\bxox[baprs]-[a-z0-9-]{10,}\b|\b(?:sk|rk)_live_[a-z0-9]{20,}\b|\bxai-[a-z0-9_-]{20,}\b)/i;

export class ProjectFileError extends Error {
  constructor(status, code, message) {
    super(message);
    this.name = 'ProjectFileError';
    this.status = status;
    this.code = code;
  }
}

export function readCliProjectRoots(argv) {
  const roots = [];

  for (let index = 0; index < argv.length; index += 1) {
    const arg = String(argv[index] ?? '');

    if (arg.startsWith('--project-root=')) {
      const value = arg.slice('--project-root='.length).trim();
      if (value) {
        roots.push(value);
      }
      continue;
    }

    if (arg !== '--project-root') {
      continue;
    }

    index += 1;
    while (index < argv.length && !String(argv[index]).startsWith('--')) {
      const value = String(argv[index] ?? '').trim();
      if (value) {
        roots.push(value);
      }
      index += 1;
    }
    index -= 1;
  }

  return roots;
}

export function readEnvProjectRoots(envValue) {
  if (!envValue) {
    return [];
  }

  return String(envValue)
    .split(delimiter)
    .map((item) => item.trim())
    .filter(Boolean);
}

export async function buildProjectRoots({ env = process.env, argv = process.argv.slice(2), cwd = process.cwd() } = {}) {
  const rawRoots = [
    ...readEnvProjectRoots(env.WEB_CHAT_PROJECT_ROOTS),
    ...readCliProjectRoots(argv),
  ];
  const roots = [];
  const seen = new Set();

  for (const rawRoot of rawRoots) {
    const resolvedRoot = resolve(cwd, rawRoot);

    let rootStat;
    let rootRealPath;
    try {
      rootStat = await stat(resolvedRoot);
      rootRealPath = await realpath(resolvedRoot);
    } catch (error) {
      if (isMissingPathError(error)) {
        continue;
      }
      throw error;
    }

    if (!rootStat.isDirectory()) {
      continue;
    }

    const key = normalizeKey(rootRealPath);
    if (seen.has(key)) {
      continue;
    }

    seen.add(key);
    roots.push({
      id: `R${roots.length + 1}`,
      path: rootRealPath,
      name: basename(rootRealPath) || rootRealPath,
      realPath: rootRealPath,
    });
  }

  return roots;
}

export function publicRoot(root) {
  return {
    id: root.id,
    path: root.path,
    name: root.name,
  };
}

export function publicRoots(roots) {
  return roots.map((root) => publicRoot(root));
}

export async function createProjectIndex(roots, request = {}) {
  const selection = await resolveProjectTarget(roots, request);
  const scan = await scanTarget(selection.root, selection.targetRealPath);
  const chunks = assignSourceIds(scan.chunks);

  return {
    ok: true,
    root: publicRoot(selection.root),
    target: {
      path: toProjectPath(selection.root.realPath, selection.targetRealPath),
    },
    meta: {
      filesIndexed: scan.filesIndexed,
      filesSkipped: scan.filesSkipped,
      bytesIndexed: scan.bytesIndexed,
      entriesVisited: scan.entriesVisited,
      entryLimitReached: scan.entryLimitReached,
      chunks: chunks.length,
    },
    chunks,
  };
}

export async function searchProject(roots, request = {}) {
  const query = String(request.query ?? '').trim();
  if (!query) {
    throw new ProjectFileError(400, 'bad_query', 'query must be a non-empty string');
  }

  const limit = normalizeLimit(request.limit);
  const selection = await resolveProjectTarget(roots, request);
  const scan = await scanTarget(selection.root, selection.targetRealPath);
  const rankedChunks = scan.chunks
    .map((chunk) => ({ ...chunk, score: scoreChunk(chunk, query) }))
    .filter((chunk) => chunk.score > 0)
    .sort((left, right) => right.score - left.score || left.path.localeCompare(right.path) || left.startLine - right.startLine)
    .slice(0, limit);

  return {
    ok: true,
    root: publicRoot(selection.root),
    target: {
      path: toProjectPath(selection.root.realPath, selection.targetRealPath),
    },
    query,
    meta: {
      filesIndexed: scan.filesIndexed,
      filesSkipped: scan.filesSkipped,
      bytesIndexed: scan.bytesIndexed,
      entriesVisited: scan.entriesVisited,
      entryLimitReached: scan.entryLimitReached,
      chunks: rankedChunks.length,
    },
    chunks: assignSourceIds(rankedChunks),
  };
}

async function resolveProjectTarget(roots, request) {
  if (!Array.isArray(roots) || roots.length === 0) {
    throw new ProjectFileError(403, 'no_project_roots', 'project roots are not configured');
  }

  const root = selectRoot(roots, request);
  const rawPath = request.path === undefined || request.path === null ? '.' : String(request.path);

  if (!rawPath || rawPath.includes('\0') || hasTraversalSegment(rawPath)) {
    throw new ProjectFileError(403, 'unsafe_path', 'path must stay inside an allowed project root');
  }

  const candidatePath = isAbsolute(rawPath) ? resolve(rawPath) : resolve(root.realPath, rawPath);
  let targetRealPath;
  try {
    targetRealPath = await realpath(candidatePath);
  } catch (error) {
    if (isMissingPathError(error)) {
      throw new ProjectFileError(404, 'not_found', 'project path was not found');
    }
    throw error;
  }

  if (!isInside(root.realPath, targetRealPath)) {
    throw new ProjectFileError(403, 'outside_allowlist', 'path resolves outside the allowed project root');
  }

  return {
    root,
    targetRealPath,
  };
}

function selectRoot(roots, request) {
  const rootId = stringOrEmpty(request.rootId);
  if (rootId) {
    const root = roots.find((item) => item.id === rootId);
    if (!root) {
      throw new ProjectFileError(403, 'root_not_allowed', 'rootId is not allowed');
    }
    return root;
  }

  const requestedRoot = stringOrEmpty(request.root ?? request.rootPath);
  if (requestedRoot) {
    const resolvedRoot = resolve(requestedRoot);
    const root = roots.find((item) => normalizeKey(item.realPath) === normalizeKey(resolvedRoot));
    if (!root) {
      throw new ProjectFileError(403, 'root_not_allowed', 'root is not allowed');
    }
    return root;
  }

  const requestedPath = stringOrEmpty(request.path);
  if (requestedPath && isAbsolute(requestedPath)) {
    const root = roots.find((item) => isInside(item.realPath, resolve(requestedPath)));
    if (!root) {
      throw new ProjectFileError(403, 'outside_allowlist', 'path is outside allowed project roots');
    }
    return root;
  }

  if (roots.length === 1) {
    return roots[0];
  }

  throw new ProjectFileError(400, 'root_required', 'rootId is required when several project roots are configured');
}

async function scanTarget(root, targetRealPath) {
  const targetStat = await stat(targetRealPath);
  const scan = {
    filesIndexed: 0,
    filesSkipped: 0,
    bytesIndexed: 0,
    entriesVisited: 0,
    entryLimitReached: false,
    chunks: [],
  };

  if (!visitScanEntry(scan)) {
    return scan;
  }

  if (targetStat.isFile()) {
    await readProjectFile(root, targetRealPath, scan);
    return scan;
  }

  if (!targetStat.isDirectory()) {
    scan.filesSkipped += 1;
    return scan;
  }

  await walkDirectory(root, targetRealPath, scan);
  return scan;
}

async function walkDirectory(root, dirPath, scan) {
  if (isScanLimitReached(scan)) {
    return;
  }

  let directory;
  try {
    directory = await opendir(dirPath);
  } catch {
    scan.filesSkipped += 1;
    return;
  }

  try {
    for await (const entry of directory) {
      if (isScanLimitReached(scan) || !visitScanEntry(scan)) {
        return;
      }

      if (entry.isSymbolicLink()) {
        scan.filesSkipped += 1;
        continue;
      }

      const entryPath = resolve(dirPath, entry.name);

      if (entry.isDirectory()) {
        if (EXCLUDED_DIR_NAMES.has(entry.name.toLowerCase())) {
          scan.filesSkipped += 1;
          continue;
        }

        const childRealPath = await safeRealPath(entryPath);
        if (!childRealPath || !isInside(root.realPath, childRealPath)) {
          scan.filesSkipped += 1;
          continue;
        }

        await walkDirectory(root, childRealPath, scan);
        continue;
      }

      if (!entry.isFile()) {
        scan.filesSkipped += 1;
        continue;
      }

      await readProjectFile(root, entryPath, scan);
    }
  } catch {
    scan.filesSkipped += 1;
  }
}

async function readProjectFile(root, filePath, scan) {
  if (isScanLimitReached(scan)) {
    return;
  }

  const realFilePath = await safeRealPath(filePath);
  if (!realFilePath || !isInside(root.realPath, realFilePath) || isExcludedFileName(realFilePath)) {
    scan.filesSkipped += 1;
    return;
  }

  let fileStat;
  try {
    fileStat = await stat(realFilePath);
  } catch {
    scan.filesSkipped += 1;
    return;
  }

  if (!fileStat.isFile() || fileStat.size > MAX_FILE_BYTES) {
    scan.filesSkipped += 1;
    return;
  }

  let buffer;
  try {
    buffer = await readFile(realFilePath);
  } catch {
    scan.filesSkipped += 1;
    return;
  }

  if (isBinaryBuffer(buffer)) {
    scan.filesSkipped += 1;
    return;
  }

  const text = buffer.toString('utf8');
  if (containsSecret(text)) {
    scan.filesSkipped += 1;
    return;
  }

  const relativePath = toProjectPath(root.realPath, realFilePath);
  const chunks = chunkText(relativePath, text);
  if (chunks.length === 0) {
    scan.filesSkipped += 1;
    return;
  }

  scan.filesIndexed += 1;
  scan.bytesIndexed += fileStat.size;
  for (const chunk of chunks) {
    if (scan.chunks.length >= MAX_CHUNKS) {
      break;
    }
    scan.chunks.push(chunk);
  }
}

function isScanLimitReached(scan) {
  return scan.entryLimitReached || scan.filesIndexed >= MAX_FILES || scan.chunks.length >= MAX_CHUNKS;
}

function visitScanEntry(scan) {
  if (scan.entriesVisited >= MAX_VISITED_ENTRIES) {
    scan.entryLimitReached = true;
    return false;
  }

  scan.entriesVisited += 1;
  return true;
}

function chunkText(projectPath, text) {
  const normalizedText = text.replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  if (!normalizedText.trim()) {
    return [];
  }

  const lines = normalizedText.split('\n');
  const chunks = [];
  let startLine = 1;
  let currentLines = [];
  let currentChars = 0;

  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index];
    const lineLength = line.length + 1;
    const tooManyLines = currentLines.length >= MAX_CHUNK_LINES;
    const tooManyChars = currentLines.length > 0 && currentChars + lineLength > MAX_CHUNK_CHARS;

    if (tooManyLines || tooManyChars) {
      chunks.push(makeChunk(projectPath, startLine, startLine + currentLines.length - 1, currentLines.join('\n')));
      startLine = index + 1;
      currentLines = [];
      currentChars = 0;
    }

    currentLines.push(line);
    currentChars += lineLength;
  }

  if (currentLines.length > 0) {
    chunks.push(makeChunk(projectPath, startLine, startLine + currentLines.length - 1, currentLines.join('\n')));
  }

  return chunks;
}

function makeChunk(projectPath, startLine, endLine, text) {
  return {
    sourceId: '',
    path: projectPath,
    startLine,
    endLine,
    text,
    score: 0,
  };
}

function assignSourceIds(chunks) {
  return chunks.map((chunk, index) => ({
    ...chunk,
    sourceId: `P${index + 1}`,
  }));
}

function scoreChunk(chunk, query) {
  const needle = query.toLowerCase();
  const pathScore = countOccurrences(chunk.path.toLowerCase(), needle) * 20;
  const textScore = countOccurrences(chunk.text.toLowerCase(), needle) * 10;
  return pathScore + textScore;
}

function countOccurrences(value, needle) {
  if (!needle) {
    return 0;
  }

  let count = 0;
  let index = value.indexOf(needle);
  while (index !== -1) {
    count += 1;
    index = value.indexOf(needle, index + needle.length);
  }
  return count;
}

function normalizeLimit(value) {
  const limit = Number(value ?? DEFAULT_SEARCH_LIMIT);
  if (!Number.isInteger(limit) || limit < 1) {
    return DEFAULT_SEARCH_LIMIT;
  }
  return Math.min(limit, MAX_SEARCH_LIMIT);
}

function isExcludedFileName(filePath) {
  const name = basename(filePath).toLowerCase();
  return (
    name.startsWith('.env')
    || PRIVATE_KEY_FILE_NAMES.has(name)
    || name.endsWith('.pem')
    || name.endsWith('.key')
    || name.endsWith('.p12')
    || name.endsWith('.pfx')
  );
}

function containsSecret(text) {
  return MARKED_SECRET_PATTERN.test(text) || BARE_SECRET_TOKEN_PATTERN.test(text);
}

function isBinaryBuffer(buffer) {
  if (buffer.length === 0) {
    return false;
  }

  let suspiciousBytes = 0;
  const sampleSize = Math.min(buffer.length, 8192);
  for (let index = 0; index < sampleSize; index += 1) {
    const byte = buffer[index];
    if (byte === 0) {
      return true;
    }
    if (byte < 7 || (byte > 13 && byte < 32)) {
      suspiciousBytes += 1;
    }
  }

  return suspiciousBytes / sampleSize > 0.05;
}

function hasTraversalSegment(pathValue) {
  return pathValue.replaceAll('\\', '/').split('/').includes('..');
}

function toProjectPath(rootRealPath, fileRealPath) {
  const pathFromRoot = relative(rootRealPath, fileRealPath);
  return pathFromRoot.replaceAll(sep, '/') || '.';
}

function isInside(rootRealPath, targetRealPath) {
  const pathFromRoot = relative(rootRealPath, targetRealPath);
  return pathFromRoot === '' || (!pathFromRoot.startsWith('..') && !isAbsolute(pathFromRoot));
}

function normalizeKey(value) {
  return process.platform === 'win32' ? value.toLowerCase() : value;
}

function stringOrEmpty(value) {
  return typeof value === 'string' ? value.trim() : '';
}

async function safeRealPath(filePath) {
  try {
    return await realpath(filePath);
  } catch {
    return '';
  }
}

function isMissingPathError(error) {
  return Boolean(error && typeof error === 'object' && 'code' in error && error.code === 'ENOENT');
}
