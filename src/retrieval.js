(function initRetrieval(global) {
  'use strict';

  const ns = global.LocalChatAI = global.LocalChatAI || {};

  const DEFAULT_OPTIONS = Object.freeze({
    chunkSize: 500,
    chunkOverlap: 50,
    topK: 5,
    threshold: 0.35
  });

  const STOP_WORDS = new Set([
    'a', 'an', 'and', 'are', 'as', 'at', 'be', 'by', 'for', 'from', 'how',
    'in', 'is', 'it', 'of', 'on', 'or', 'that', 'the', 'this', 'to', 'use',
    'what', 'when', 'which', 'with', 'i', 'you', 'your'
  ]);

  function clampNumber(value, min, max, fallback) {
    const n = Number(value);
    return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : fallback;
  }

  function normalizeText(value) {
    return String(value || '').normalize('NFKC').toLowerCase();
  }

  function tokenize(value) {
    const matches = normalizeText(value).match(/[\p{L}\p{N}_]+/gu) || [];
    return matches.filter((token) => token.length > 1 && !STOP_WORDS.has(token));
  }

  function countTokens(tokens) {
    const counts = new Map();
    tokens.forEach((token) => counts.set(token, (counts.get(token) || 0) + 1));
    return counts;
  }

  function normalizeFile(file, index) {
    const text = String(file?.text || file?.content || '');
    if (!text.trim()) return null;
    return {
      id: String(file?.id || file?.sourceId || `agent-file-${index + 1}`),
      sourceId: String(file?.sourceId || file?.id || `agent-file-${index + 1}`),
      name: String(file?.name || file?.fileName || `agent-file-${index + 1}`),
      type: String(file?.type || 'text/plain'),
      size: Number(file?.size) || text.length,
      text
    };
  }

  function sliceChunk(text, start, end) {
    let chunkStart = Math.max(0, start);
    let chunkEnd = Math.min(text.length, end);
    if (chunkStart > 0) {
      const nextSpace = text.indexOf(' ', chunkStart);
      if (nextSpace > chunkStart && nextSpace < chunkStart + 40) chunkStart = nextSpace + 1;
    }
    if (chunkEnd < text.length) {
      const prevSpace = text.lastIndexOf(' ', chunkEnd);
      if (prevSpace > chunkStart + 80) chunkEnd = prevSpace;
    }
    return {
      start: chunkStart,
      end: Math.max(chunkStart, chunkEnd),
      text: text.slice(chunkStart, Math.max(chunkStart, chunkEnd)).trim()
    };
  }

  function chunkAgentFiles(files, options = {}) {
    const chunkSize = Math.round(clampNumber(options.chunkSize, 120, 4000, DEFAULT_OPTIONS.chunkSize));
    let chunkOverlap = Math.round(clampNumber(options.chunkOverlap, 0, 1000, DEFAULT_OPTIONS.chunkOverlap));
    if (chunkOverlap >= chunkSize) chunkOverlap = Math.max(0, Math.floor(chunkSize / 5));
    const step = Math.max(1, chunkSize - chunkOverlap);
    const chunks = [];

    (Array.isArray(files) ? files : []).map(normalizeFile).filter(Boolean).forEach((file) => {
      for (let start = 0; start < file.text.length; start += step) {
        const sliced = sliceChunk(file.text, start, start + chunkSize);
        if (!sliced.text) continue;
        chunks.push({
          id: `${file.id}#${chunks.length + 1}`,
          sourceId: `A${chunks.length + 1}`,
          fileId: file.id,
          fileSourceId: file.sourceId,
          fileName: file.name,
          type: file.type,
          size: file.size,
          start: sliced.start,
          end: sliced.end,
          text: sliced.text,
          tokens: tokenize(sliced.text)
        });
        if (start + chunkSize >= file.text.length) break;
      }
    });

    return chunks;
  }

  function lexicalScore(query, chunk) {
    const queryTokens = tokenize(query);
    if (!queryTokens.length) return 0;
    const chunkTokens = Array.isArray(chunk?.tokens) ? chunk.tokens : tokenize(chunk?.text || '');
    if (!chunkTokens.length) return 0;

    const queryCounts = countTokens(queryTokens);
    const chunkCounts = countTokens(chunkTokens);
    const uniqueQuery = [...queryCounts.keys()];
    let matchedUnique = 0;
    let weightedHits = 0;

    uniqueQuery.forEach((token) => {
      const hitCount = chunkCounts.get(token) || 0;
      if (hitCount > 0) matchedUnique += 1;
      weightedHits += Math.min(queryCounts.get(token) || 0, hitCount);
    });

    const coverage = matchedUnique / uniqueQuery.length;
    const density = weightedHits / Math.max(1, queryTokens.length);
    const phraseBonus = normalizeText(chunk?.text || '').includes(normalizeText(query).trim()) ? 0.15 : 0;
    return Math.min(1, coverage * 0.75 + density * 0.25 + phraseBonus);
  }

  function scoreAgentChunks(query, chunks) {
    return (Array.isArray(chunks) ? chunks : [])
      .map((chunk) => ({ ...chunk, score: lexicalScore(query, chunk) }))
      .sort((a, b) => b.score - a.score || a.sourceId.localeCompare(b.sourceId, undefined, { numeric: true }));
  }

  function selectAgentChunks(query, chunks, options = {}) {
    const topK = Math.round(clampNumber(options.topK, 1, 20, DEFAULT_OPTIONS.topK));
    const threshold = clampNumber(options.threshold, 0, 1, DEFAULT_OPTIONS.threshold);
    return scoreAgentChunks(query, chunks)
      .filter((chunk) => chunk.score >= threshold)
      .slice(0, topK)
      .map((chunk, index) => ({ ...chunk, originalSourceId: chunk.sourceId, sourceId: `A${index + 1}` }));
  }

  function formatAgentSourcesForModel(chunks) {
    if (!Array.isArray(chunks) || !chunks.length) return '';
    const parts = ['\n\n[Agent retrieval sources. Use source ids like [A1] when citing.]'];
    chunks.forEach((chunk) => {
      parts.push(`\n--- SOURCE [${chunk.sourceId || '?'}]: ${chunk.fileName || 'agent source'} ---`);
      parts.push(`type: ${chunk.type || 'text/plain'}; chars: ${String(chunk.text || '').length}; score: ${(Number(chunk.score) || 0).toFixed(3)}`);
      parts.push(`content:\n${String(chunk.text || '')}`);
    });
    parts.push('\n[End agent retrieval sources]');
    return parts.join('\n');
  }

  ns.retrieval = Object.freeze({
    tokenize,
    chunkAgentFiles,
    lexicalScore,
    scoreAgentChunks,
    selectAgentChunks,
    formatAgentSourcesForModel
  });
})(window);
