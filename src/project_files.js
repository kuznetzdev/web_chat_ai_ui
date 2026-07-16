import { createHash } from 'node:crypto';
import { opendir, readFile, realpath, stat } from 'node:fs/promises';
import { basename, delimiter, extname, isAbsolute, relative, resolve, sep } from 'node:path';

const EXCLUDED_DIR_NAMES = new Set([
  '.git',
  '.local',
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

const EXCLUDED_SECRET_FILE_NAMES = new Set([
  '.npmrc',
  '.pypirc',
  '.netrc',
]);

const MAX_FILE_BYTES = 512 * 1024;
const MAX_FILES = 1000;
const MAX_CHUNKS = 2000;
export const MAX_VISITED_ENTRIES = 5000;
const MAX_CHUNK_LINES = 80;
const MAX_CHUNK_CHARS = 6000;
const MAX_TEXT_PREVIEW_CHARS = 240;
const MAX_SEARCH_RANGE_LINES = 40;
const DEFAULT_SEARCH_LIMIT = 20;
const MAX_SEARCH_LIMIT = 100;
const MAX_SCAN_CACHE_ENTRIES = 16;
const DEFAULT_READ_MAX_DEPTH = 16;
const MAX_READ_MAX_DEPTH = 32;
const MARKED_SECRET_PATTERN = /(?:api[_\-\s]*key|apikey|openai[_\-\s]*api[_\-\s]*key|aws[_\-\s]*access[_\-\s]*key[_\-\s]*id|aws[_\-\s]*secret[_\-\s]*access[_\-\s]*key|authorization\s*:\s*bearer|bearer\s+[a-z0-9._~+/-]+=*|token|password|secret|private\s+key)/i;
const BARE_SECRET_TOKEN_PATTERN = /(?:\bsk-proj-[a-z0-9_-]{20,}\b|\bsk-ant-api03-[a-z0-9_-]{20,}\b|\bsk-[a-z0-9_-]{20,}\b|\bgithub_pat_[a-z0-9_]{20,}\b|\bgh[opusr]_[a-z0-9_]{20,}\b|\bnpm_[a-z0-9_-]{20,}\b|\b(?:AKIA|ASIA)[A-Z0-9]{16}\b|\bAIza[a-z0-9_-]{30,}\b|\bhf_[a-z0-9]{20,}\b|\bxox[baprs]-[a-z0-9-]{10,}\b|\b(?:sk|rk)_live_[a-z0-9]{20,}\b|\bxai-[a-z0-9_-]{20,}\b)/i;
const SECRET_LIKE_FILE_NAME_PATTERN = /(^|[._-])(?:auth|credential|credentials|passwd|password|secret|token)([._-]|$)/i;

const scanCache = new Map();
const activeScanCacheFingerprints = new Map();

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
  const scan = await getProjectScan(selection.root, selection.targetRealPath, { forceRefresh: true });
  const files = scan.files.map(publicIndexFile);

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
      files: files.length,
      filesDeduped: scan.filesDeduped,
      chunks: scan.chunks.length,
      indexFingerprint: scan.fingerprint,
      scanFingerprint: scan.fingerprint,
      scanCacheHit: scan.cacheHit,
    },
    files,
    chunks: [],
  };
}

export async function searchProject(roots, request = {}) {
  const query = String(request.query ?? '').trim();
  if (!query) {
    throw new ProjectFileError(400, 'bad_query', 'query must be a non-empty string');
  }

  const limit = normalizeLimit(request.limit);
  const selection = await resolveProjectTarget(roots, request);
  const scan = await getProjectScan(selection.root, selection.targetRealPath, { forceRefresh: isManualRefresh(request) });
  const fileResults = rankProjectFiles(scan, query, limit);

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
      files: fileResults.length,
      filesDeduped: scan.filesDeduped,
      ranges: fileResults.reduce((sum, file) => sum + file.ranges.length, 0),
      chunks: 0,
      scanFingerprint: scan.fingerprint,
      scanCacheHit: scan.cacheHit,
    },
    files: assignFileSourceIds(fileResults),
    chunks: [],
  };
}

export async function readProjectFileOnDemand(roots, request = {}) {
  if (!request || typeof request !== 'object' || Array.isArray(request)) {
    throw new ProjectFileError(400, 'invalid_json', 'request body must be a JSON object');
  }

  if (
    hasOwnRequestKey(request, 'write')
    || hasOwnRequestKey(request, 'content')
    || String(request.mode || '').trim().toLowerCase() === 'write'
  ) {
    throw new ProjectFileError(403, 'not_allowed', 'project files are read-only');
  }

  const selection = await resolveProjectReadTarget(roots, request);
  const projectPath = toProjectPath(selection.root.realPath, selection.targetRealPath);
  const maxDepth = normalizeReadDepth(request.maxDepth);
  const depth = projectPathDepth(projectPath);
  if (depth > maxDepth) {
    throw new ProjectFileError(403, 'depth_limit', 'project file path exceeds the configured depth limit');
  }

  if (isBlockedReadPath(projectPath)) {
    throw new ProjectFileError(415, 'binary_or_secret', 'project file is not readable by this endpoint');
  }

  let fileStat;
  try {
    fileStat = await stat(selection.targetRealPath);
  } catch (error) {
    if (isMissingPathError(error)) {
      throw new ProjectFileError(404, 'not_found', 'project file was not found');
    }
    throw error;
  }

  if (!fileStat.isFile()) {
    throw new ProjectFileError(404, 'not_found', 'project file was not found');
  }

  const maxBytes = normalizeReadByteLimit(request);
  if (fileStat.size > maxBytes) {
    throw new ProjectFileError(413, 'too_large', 'project file is too large to read');
  }

  let buffer;
  try {
    buffer = await readFile(selection.targetRealPath);
  } catch (error) {
    if (isMissingPathError(error)) {
      throw new ProjectFileError(404, 'not_found', 'project file was not found');
    }
    throw error;
  }

  if (isBinaryBuffer(buffer)) {
    throw new ProjectFileError(415, 'binary_or_secret', 'project file is not readable by this endpoint');
  }

  const text = buffer.toString('utf8');
  if (containsSecret(text)) {
    throw new ProjectFileError(415, 'binary_or_secret', 'project file is not readable by this endpoint');
  }
  const ranged = sliceTextByLineRange(text, request);

  const scan = await getProjectScan(selection.root, selection.targetRealPath, { forceRefresh: isManualRefresh(request) });
  const indexedFile = scan.files.find((file) => realPathKey(file.realPath) === realPathKey(selection.targetRealPath));

  return {
    ok: true,
    readOnly: true,
    root: publicRoot(selection.root),
    file: {
      path: projectPath,
      text: ranged.text,
      size: fileStat.size,
      startLine: ranged.startLine,
      endLine: ranged.endLine,
      lineCount: ranged.lineCount,
    },
    meta: {
      bytesRead: Buffer.byteLength(ranged.text, 'utf8'),
      maxBytes,
      depth,
      maxDepth,
      ranged: ranged.ranged,
      requestedStartLine: ranged.requestedStartLine,
      requestedEndLine: ranged.requestedEndLine,
      contextLines: ranged.contextLines,
      indexed: Boolean(indexedFile),
      scanFingerprint: scan.fingerprint,
      scanCacheHit: scan.cacheHit,
    },
  };
}

async function resolveProjectTarget(roots, request) {
  if (!Array.isArray(roots) || roots.length === 0) {
    throw new ProjectFileError(403, 'no_project_roots', 'project roots are not configured');
  }

  const root = await selectRoot(roots, request);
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

async function resolveProjectReadTarget(roots, request) {
  try {
    return await resolveProjectTarget(roots, request);
  } catch (error) {
    if (
      error instanceof ProjectFileError
      && ['outside_allowlist', 'root_not_allowed', 'unsafe_path'].includes(error.code)
    ) {
      throw new ProjectFileError(403, 'not_allowed', 'project file path is not allowed');
    }
    throw error;
  }
}

async function selectRoot(roots, request) {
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
    const requestedRealRoot = await safeRealPath(resolve(requestedRoot));
    const root = requestedRealRoot
      ? roots.find((item) => realPathKey(item.realPath) === realPathKey(requestedRealRoot))
      : null;
    if (!root) {
      throw new ProjectFileError(403, 'root_not_allowed', 'root is not allowed');
    }
    return root;
  }

  const requestedPath = stringOrEmpty(request.path);
  if (requestedPath && isAbsolute(requestedPath)) {
    const requestedRealPath = await safeRealPath(resolve(requestedPath));
    const root = requestedRealPath ? roots.find((item) => isInside(item.realPath, requestedRealPath)) : null;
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

async function getProjectScan(root, targetRealPath, { forceRefresh = false, cacheResult = true } = {}) {
  const baseKey = buildScanCacheBaseKey(root, targetRealPath);
  if (forceRefresh) {
    clearScanCacheBase(baseKey);
  } else {
    const cachedFingerprint = activeScanCacheFingerprints.get(baseKey);
    const cached = cachedFingerprint ? scanCache.get(buildScanCacheKey(baseKey, cachedFingerprint)) : null;
    if (cached && await isCachedScanFresh(root, cached.scan)) {
      return cloneCachedScan(cached.scan, { cacheHit: true });
    }
    if (cachedFingerprint) {
      scanCache.delete(buildScanCacheKey(baseKey, cachedFingerprint));
      activeScanCacheFingerprints.delete(baseKey);
    }
  }

  const scan = await scanTargetUncached(root, targetRealPath);
  scan.fingerprint = buildScanFingerprint(scan.files);
  scan.cacheHit = false;
  if (!cacheResult) {
    return scan;
  }
  const cacheKey = buildScanCacheKey(baseKey, scan.fingerprint);
  scanCache.set(cacheKey, { baseKey, fingerprint: scan.fingerprint, scan: cloneScanForCache(scan) });
  activeScanCacheFingerprints.set(baseKey, scan.fingerprint);
  pruneScanCache();
  return scan;
}

async function scanTargetUncached(root, targetRealPath) {
  const targetStat = await stat(targetRealPath);
  const scan = {
    filesIndexed: 0,
    filesSkipped: 0,
    filesDeduped: 0,
    bytesIndexed: 0,
    entriesVisited: 0,
    entryLimitReached: false,
    files: [],
    chunks: [],
    dirSignatures: [],
    fileByRealPathKey: new Map(),
    visitedDirKeys: new Set(),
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

  const realDirPath = await safeRealPath(dirPath);
  const dirKey = realDirPath ? realPathKey(realDirPath) : '';
  if (!realDirPath || !isInside(root.realPath, realDirPath) || scan.visitedDirKeys.has(dirKey)) {
    if (dirKey && scan.visitedDirKeys.has(dirKey)) {
      scan.filesDeduped += 1;
    } else {
      scan.filesSkipped += 1;
    }
    return;
  }
  scan.visitedDirKeys.add(dirKey);

  let dirStat;
  try {
    dirStat = await stat(realDirPath);
  } catch {
    scan.filesSkipped += 1;
    return;
  }
  if (!dirStat.isDirectory()) {
    scan.filesSkipped += 1;
    return;
  }
  scan.dirSignatures.push(makePathSignature(realDirPath, dirStat));

  let directory;
  try {
    directory = await opendir(realDirPath);
  } catch {
    scan.filesSkipped += 1;
    return;
  }

  try {
    for await (const entry of directory) {
      if (isScanLimitReached(scan) || !visitScanEntry(scan)) {
        return;
      }

      const entryPath = resolve(realDirPath, entry.name);
      const entryRealPath = entry.isSymbolicLink() ? await safeRealPath(entryPath) : entryPath;
      if (!entryRealPath || !isInside(root.realPath, entryRealPath)) {
        scan.filesSkipped += 1;
        continue;
      }

      let entryStat = null;
      if (entry.isSymbolicLink()) {
        try {
          entryStat = await stat(entryRealPath);
        } catch {
          scan.filesSkipped += 1;
          continue;
        }
      }
      const isDirectory = entry.isDirectory() || Boolean(entryStat?.isDirectory());
      const isFile = entry.isFile() || Boolean(entryStat?.isFile());

      if (isDirectory) {
        if (EXCLUDED_DIR_NAMES.has(entry.name.toLowerCase())) {
          scan.filesSkipped += 1;
          continue;
        }

        const childRealPath = await safeRealPath(entryRealPath);
        if (!childRealPath || !isInside(root.realPath, childRealPath)) {
          scan.filesSkipped += 1;
          continue;
        }

        await walkDirectory(root, childRealPath, scan);
        continue;
      }

      if (!isFile) {
        scan.filesSkipped += 1;
        continue;
      }

      await readProjectFile(root, entryRealPath, scan);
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

  const key = realPathKey(realFilePath);
  if (scan.fileByRealPathKey.has(key)) {
    scan.filesDeduped += 1;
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
  const fileId = makeFileId(key, fileStat);
  const chunks = chunkText(relativePath, text, fileId);
  if (chunks.length === 0) {
    scan.filesSkipped += 1;
    return;
  }

  const file = {
    fileId,
    path: relativePath,
    realPath: realFilePath,
    realPathKey: hashString(key).slice(0, 16),
    size: fileStat.size,
    mtimeMs: Number(fileStat.mtimeMs) || 0,
    hash: hashBuffer(buffer).slice(0, 24),
    contentHash: hashBuffer(buffer),
    language: detectLanguage(relativePath),
    ext: extname(relativePath).replace(/^\./, '').toLowerCase(),
    lineCount: countLines(text),
    textPreview: buildTextPreview(text),
    symbols: text.length,
    tokens: Math.ceil(text.length / 4),
    blockedReason: '',
  };

  scan.fileByRealPathKey.set(key, file);
  scan.files.push(file);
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

function chunkText(projectPath, text, fileId = '') {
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
      chunks.push(makeChunk(projectPath, fileId, startLine, startLine + currentLines.length - 1, currentLines.join('\n')));
      startLine = index + 1;
      currentLines = [];
      currentChars = 0;
    }

    currentLines.push(line);
    currentChars += lineLength;
  }

  if (currentLines.length > 0) {
    chunks.push(makeChunk(projectPath, fileId, startLine, startLine + currentLines.length - 1, currentLines.join('\n')));
  }

  return chunks;
}

function makeChunk(projectPath, fileId, startLine, endLine, text) {
  return {
    sourceId: '',
    fileId,
    path: projectPath,
    startLine,
    endLine,
    text,
    score: 0,
  };
}

function assignFileSourceIds(files) {
  return files.map((file, index) => ({
    ...file,
    sourceId: `P${index + 1}`,
  }));
}

function publicIndexFile(file) {
  return {
    fileId: file.fileId,
    path: file.path,
    realPathKey: file.realPathKey,
    size: file.size,
    mtimeMs: file.mtimeMs,
    hash: file.hash,
    language: file.language,
    ext: file.ext,
    lineCount: file.lineCount,
    textPreview: file.textPreview,
    symbols: file.symbols,
    tokens: file.tokens,
    blockedReason: file.blockedReason,
  };
}

function rankProjectFiles(scan, query, limit) {
  const filesById = new Map(scan.files.map((file) => [file.fileId, file]));
  const grouped = new Map();
  const queryProfile = buildQueryProfile(query);

  for (const chunk of scan.chunks) {
    const score = scoreChunk(chunk, queryProfile);
    if (score <= 0) {
      continue;
    }

    const current = grouped.get(chunk.fileId) || [];
    current.push({ ...chunk, score });
    grouped.set(chunk.fileId, current);
  }

  return [...grouped.entries()]
    .map(([fileId, chunks]) => buildFileSearchResult(filesById.get(fileId), chunks, query))
    .filter(Boolean)
    .sort((left, right) => right.score - left.score || left.path.localeCompare(right.path))
    .slice(0, limit);
}

function buildFileSearchResult(file, chunks, query) {
  if (!file || !chunks.length) {
    return null;
  }

  const pathScore = countOccurrences(file.path.toLowerCase(), query.toLowerCase()) * 20;
  const sorted = chunks.sort((left, right) => right.score - left.score || left.startLine - right.startLine);
  const ranges = sorted.slice(0, 3).map((chunk) => bestRangeInChunk(chunk, query)).sort((left, right) => left.startLine - right.startLine);
  const best = sorted[0]?.score || 0;
  const aggregate = sorted.slice(0, 5).reduce((sum, chunk, index) => sum + (chunk.score / (index + 1)), 0);

  return {
    ...publicIndexFile(file),
    score: pathScore + best + aggregate * 0.25,
    ranges,
    startLine: ranges[0]?.startLine || 1,
    endLine: ranges.at(-1)?.endLine || Math.max(1, file.lineCount),
    text: ranges.map((range) => `[lines ${range.startLine}-${range.endLine}]\n${range.text}`).join('\n\n'),
  };
}

function bestRangeInChunk(chunk, query) {
  const lines = String(chunk.text || '').replace(/\r\n/g, '\n').replace(/\r/g, '\n').split('\n');
  if (lines.length <= MAX_SEARCH_RANGE_LINES) {
    return {
      startLine: chunk.startLine,
      endLine: chunk.endLine,
      text: chunk.text,
      score: chunk.score,
    };
  }

  const terms = queryTerms(query);
  let bestIndex = 0;
  let bestScore = -1;
  lines.forEach((line, index) => {
    const lowered = line.toLowerCase();
    const score = terms.reduce((sum, term) => sum + countOccurrences(lowered, term), 0);
    if (score > bestScore) {
      bestScore = score;
      bestIndex = index;
    }
  });
  const half = Math.floor(MAX_SEARCH_RANGE_LINES / 2);
  const startIndex = Math.max(0, Math.min(bestIndex - half, lines.length - MAX_SEARCH_RANGE_LINES));
  const endIndex = Math.min(lines.length, startIndex + MAX_SEARCH_RANGE_LINES);
  return {
    startLine: chunk.startLine + startIndex,
    endLine: chunk.startLine + endIndex - 1,
    text: lines.slice(startIndex, endIndex).join('\n'),
    score: chunk.score,
  };
}

function scoreChunk(chunk, query) {
  const queryProfile = typeof query === 'string' ? buildQueryProfile(query) : query;
  const needle = queryProfile.needle;
  const path = chunk.path.toLowerCase();
  const text = chunk.text.toLowerCase();
  const terms = queryProfile.terms;
  const exactScore = (countOccurrences(path, needle) * 30) + (countOccurrences(text, needle) * 18);
  const termScore = terms.reduce((sum, term) => {
    return sum + (countOccurrences(path, term) * 10) + (countOccurrences(text, term) * 4);
  }, 0);
  const coverageScore = scoreTermCoverage(`${path}\n${text}`, terms, { termWeight: 12, allTermsWeight: 70 })
    + scoreTermCoverage(path, terms, { termWeight: 8, allTermsWeight: 40 });
  return exactScore + termScore + coverageScore;
}

function buildQueryProfile(query) {
  const needle = String(query || '').toLowerCase();
  return {
    needle,
    terms: queryTerms(needle),
  };
}

function scoreTermCoverage(value, terms, { termWeight, allTermsWeight }) {
  if (!terms.length) {
    return 0;
  }

  const covered = terms.reduce((sum, term) => sum + (value.includes(term) ? 1 : 0), 0);
  return (covered * termWeight) + (covered === terms.length ? allTermsWeight : 0);
}

function queryTerms(query) {
  return [...new Set(String(query || '').toLowerCase().match(/[\p{L}\p{N}_-]{2,}/gu) || [])].slice(0, 24);
}

function buildTextPreview(text) {
  const preview = String(text || '')
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n')
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)
    .join(' ')
    .replace(/\s+/g, ' ')
    .trim();

  if (!preview) {
    return '';
  }

  return preview.slice(0, MAX_TEXT_PREVIEW_CHARS);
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

function normalizeReadByteLimit(request) {
  const rawLimit = Number(request.maxBytes ?? request.maxFileBytes ?? MAX_FILE_BYTES);
  if (!Number.isInteger(rawLimit) || rawLimit < 1) {
    return MAX_FILE_BYTES;
  }
  return Math.min(rawLimit, MAX_FILE_BYTES);
}

function normalizeReadDepth(value) {
  if (value === undefined || value === null) {
    return DEFAULT_READ_MAX_DEPTH;
  }

  const depth = Number(value);
  if (!Number.isInteger(depth) || depth < 0) {
    return DEFAULT_READ_MAX_DEPTH;
  }
  return Math.min(depth, MAX_READ_MAX_DEPTH);
}

function normalizeReadLine(value, fallback = 0) {
  const line = Number(value);
  if (!Number.isInteger(line) || line < 1) {
    return fallback;
  }
  return Math.min(line, 1_000_000);
}

function normalizeReadContextLines(value) {
  if (value === undefined || value === null) {
    return 0;
  }

  const lines = Number(value);
  if (!Number.isInteger(lines) || lines < 0) {
    return 0;
  }
  return Math.min(lines, 20);
}

export function sliceTextByLineRange(text, request = {}) {
  const requestedStartLine = normalizeReadLine(request.startLine ?? request.lineStart, 0);
  const requestedEndLine = normalizeReadLine(request.endLine ?? request.lineEnd, requestedStartLine);
  const lineCount = countLines(text);
  if (!requestedStartLine && !requestedEndLine) {
    return { text, ranged: false, startLine: 1, endLine: lineCount, lineCount, requestedStartLine: null, requestedEndLine: null, contextLines: 0 };
  }

  const normalized = String(text || '').replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  const lines = normalized ? normalized.split('\n') : [];
  const contextLines = normalizeReadContextLines(request.contextLines);
  const rawFrom = Math.max(1, requestedStartLine || requestedEndLine || 1);
  const rawTo = Math.max(rawFrom, requestedEndLine || rawFrom);
  if (lineCount <= 0) {
    return { text: '', ranged: true, startLine: 1, endLine: 0, lineCount: 0, requestedStartLine: rawFrom, requestedEndLine: rawTo, contextLines };
  }
  const from = Math.min(rawFrom, lineCount);
  const to = Math.min(Math.max(from, rawTo), lineCount);
  const startLine = Math.max(1, from - contextLines);
  const endLine = Math.min(lineCount, Math.max(to + contextLines, startLine));
  return { text: lines.slice(startLine - 1, endLine).join('\n'), ranged: true, startLine, endLine, lineCount, requestedStartLine: rawFrom, requestedEndLine: rawTo, contextLines };
}

function isManualRefresh(request) {
  return request?.refresh === true || request?.forceRefresh === true || request?.reindex === true;
}

function makeFileId(realPathKeyValue, fileStat) {
  return `PF${hashString(`${realPathKeyValue}\0${fileStat.size}\0${Number(fileStat.mtimeMs) || 0}`).slice(0, 14)}`;
}

function hashString(value) {
  return createHash('sha256').update(String(value)).digest('hex');
}

function hashBuffer(buffer) {
  return createHash('sha256').update(buffer).digest('hex');
}

function realPathKey(value) {
  return normalizeKey(resolve(value));
}

function countLines(text) {
  const normalized = String(text || '').replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  return normalized ? normalized.split('\n').length : 0;
}

function detectLanguage(filePath) {
  const ext = extname(filePath).replace(/^\./, '').toLowerCase();
  const known = {
    js: 'javascript',
    mjs: 'javascript',
    cjs: 'javascript',
    ts: 'typescript',
    tsx: 'typescript-react',
    jsx: 'javascript-react',
    py: 'python',
    md: 'markdown',
    markdown: 'markdown',
    json: 'json',
    html: 'html',
    css: 'css',
    scss: 'scss',
    sql: 'sql',
    yaml: 'yaml',
    yml: 'yaml',
    java: 'java',
    kt: 'kotlin',
    go: 'go',
    rs: 'rust',
    cs: 'csharp',
    php: 'php',
    rb: 'ruby',
    sh: 'shell',
    ps1: 'powershell',
    xml: 'xml',
    toml: 'toml',
  };
  return known[ext] || ext || 'text';
}

function buildIndexFingerprint(files) {
  const signature = files
    .map((file) => `${file.path}\0${file.hash}\0${file.size}\0${Math.round(file.mtimeMs || 0)}`)
    .sort()
    .join('\n');
  return hashString(signature).slice(0, 24);
}

function buildScanFingerprint(files) {
  const signature = files
    .map((file) => `${file.path}\0${file.contentHash || file.hash}\0${file.size}\0${Number(file.mtimeMs) || 0}`)
    .sort()
    .join('\n');
  return hashString(signature).slice(0, 24);
}

function buildScanCacheBaseKey(root, targetRealPath) {
  return [
    String(root.id || ''),
    realPathKey(root.realPath),
    realPathKey(targetRealPath),
  ].join('\0');
}

function buildScanCacheKey(baseKey, fingerprint) {
  return `${baseKey}\0${fingerprint}`;
}

function clearScanCacheBase(baseKey) {
  activeScanCacheFingerprints.delete(baseKey);
  for (const [cacheKey, entry] of scanCache.entries()) {
    if (entry.baseKey === baseKey) {
      scanCache.delete(cacheKey);
    }
  }
}

function pruneScanCache() {
  while (scanCache.size > MAX_SCAN_CACHE_ENTRIES) {
    const oldestKey = scanCache.keys().next().value;
    const oldest = scanCache.get(oldestKey);
    if (oldest) {
      activeScanCacheFingerprints.delete(oldest.baseKey);
    }
    scanCache.delete(oldestKey);
  }
}

function cloneScanForCache(scan) {
  return {
    filesIndexed: scan.filesIndexed,
    filesSkipped: scan.filesSkipped,
    filesDeduped: scan.filesDeduped,
    bytesIndexed: scan.bytesIndexed,
    entriesVisited: scan.entriesVisited,
    entryLimitReached: scan.entryLimitReached,
    fingerprint: scan.fingerprint,
    files: scan.files.map((file) => ({ ...file })),
    chunks: scan.chunks.map((chunk) => ({ ...chunk })),
    dirSignatures: scan.dirSignatures.map((dir) => ({ ...dir })),
  };
}

function cloneCachedScan(scan, { cacheHit }) {
  return {
    filesIndexed: scan.filesIndexed,
    filesSkipped: scan.filesSkipped,
    filesDeduped: scan.filesDeduped,
    bytesIndexed: scan.bytesIndexed,
    entriesVisited: scan.entriesVisited,
    entryLimitReached: scan.entryLimitReached,
    fingerprint: scan.fingerprint,
    cacheHit,
    files: scan.files.map((file) => ({ ...file })),
    chunks: scan.chunks.map((chunk) => ({ ...chunk })),
    dirSignatures: scan.dirSignatures.map((dir) => ({ ...dir })),
  };
}

function makePathSignature(realPathValue, pathStat) {
  return {
    realPath: realPathValue,
    mtimeMs: Number(pathStat.mtimeMs) || 0,
  };
}

async function isCachedScanFresh(root, scan) {
  for (const dir of scan.dirSignatures) {
    let currentStat;
    try {
      currentStat = await stat(dir.realPath);
    } catch {
      return false;
    }
    if (!currentStat.isDirectory() || (Number(currentStat.mtimeMs) || 0) !== dir.mtimeMs) {
      return false;
    }
  }

  for (const file of scan.files) {
    let realFilePath;
    let fileStat;
    let buffer;
    try {
      realFilePath = await realpath(resolve(root.realPath, file.path));
      if (!isInside(root.realPath, realFilePath) || realPathKey(realFilePath) !== realPathKey(file.realPath)) {
        return false;
      }
      fileStat = await stat(realFilePath);
      buffer = await readFile(realFilePath);
    } catch {
      return false;
    }

    if (!fileStat.isFile()) {
      return false;
    }
    if (fileStat.size !== file.size || (Number(fileStat.mtimeMs) || 0) !== file.mtimeMs) {
      return false;
    }
    if (hashBuffer(buffer) !== file.contentHash) {
      return false;
    }
  }

  return true;
}

function isExcludedFileName(filePath) {
  const name = basename(filePath).toLowerCase();
  return (
    name.startsWith('.env')
    || PRIVATE_KEY_FILE_NAMES.has(name)
    || EXCLUDED_SECRET_FILE_NAMES.has(name)
    || name.endsWith('.pem')
    || name.endsWith('.key')
    || name.endsWith('.p12')
    || name.endsWith('.pfx')
    || name.endsWith('.ppk')
    || SECRET_LIKE_FILE_NAME_PATTERN.test(name)
  );
}

function isBlockedReadPath(projectPath) {
  const segments = String(projectPath || '').replaceAll('\\', '/').split('/').filter(Boolean);
  if (segments.some((segment) => EXCLUDED_DIR_NAMES.has(segment.toLowerCase()))) {
    return true;
  }

  const name = segments.at(-1) || '';
  return isExcludedFileName(name) || SECRET_LIKE_FILE_NAME_PATTERN.test(name);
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

function projectPathDepth(projectPath) {
  if (!projectPath || projectPath === '.') {
    return 0;
  }
  return projectPath.split('/').filter(Boolean).length;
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

function hasOwnRequestKey(value, key) {
  return Object.prototype.hasOwnProperty.call(value, key);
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
