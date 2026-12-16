(function initRetrieval(global) {
  'use strict';

  const ns = global.LocalChatAI = global.LocalChatAI || {};

  const DEFAULT_OPTIONS = Object.freeze({
    chunkSize: 500,
    chunkOverlap: 50,
    topK: 5,
    threshold: 0.35,
    perFileLimit: 2,
    semanticWeight: 0.35
  });

  const STOP_WORDS = new Set([
    'a', 'an', 'and', 'are', 'as', 'at', 'be', 'by', 'for', 'from', 'how',
    'in', 'is', 'it', 'of', 'on', 'or', 'that', 'the', 'this', 'to', 'use',
    'what', 'when', 'which', 'with', 'i', 'you', 'your',
    'и', 'а', 'в', 'во', 'на', 'по', 'для', 'из', 'с', 'со', 'к', 'ко', 'о',
    'об', 'от', 'до', 'что', 'как', 'где', 'это', 'этот', 'эта', 'эти', 'мне',
    'нужно', 'надо', 'файл', 'файлы', 'документ', 'текст'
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

  function estimateTokens(value) {
    return Math.max(1, Math.ceil(String(value || '').length / 4));
  }

  function safeSourceContentForModel(value) {
    return String(value || '').replace(/^\s*(\[(?:End\s+)?(?:attached file search sources|attached file sources|file sources|workspace file sources|repository sources|repository file reads|agent retrieval sources|semantic file search sources)[^\]]*\]|---\s*(?:SOURCE|REPOSITORY SOURCE|REPOSITORY FILE READ|SEMANTIC SOURCE)\s*\[[^\]]+\][^\n]*)/gim, '[escaped source delimiter]');
  }

  function safeSourceLabelForModel(value) {
    return String(value || '').replace(/[\r\n]+/g, ' ').replace(/\[(?:End\s+)?(?:attached file search sources|attached file sources|file sources|workspace file sources|repository sources|repository file reads|agent retrieval sources|semantic file search sources)[^\]]*\]/gi, '[escaped source delimiter]').replace(/---\s*(?:SOURCE|REPOSITORY SOURCE|REPOSITORY FILE READ|SEMANTIC SOURCE)\s*\[[^\]]+\][^-]*/gi, '[escaped source delimiter]').trim();
  }

  function countTokens(tokens) {
    const counts = new Map();
    tokens.forEach((token) => counts.set(token, (counts.get(token) || 0) + 1));
    return counts;
  }

  const SEMANTIC_CONCEPTS = [
    ['cart', 'carts', 'basket', 'baskets', 'checkout', 'purchase'],
    ['ttl', 'expire', 'expires', 'expiry', 'expiration', 'lifetime', 'alive', 'duration', 'retention'],
    ['rollback', 'revert', 'restore', 'recover', 'undo'],
    ['deploy', 'deployment', 'release', 'rollout'],
    ['fail', 'failed', 'broken', 'incident', 'outage'],
    ['owner', 'owners', 'responsible', 'assignee', 'maintainer'],
  ];

  const SEMANTIC_ALIASES = new Map();
  SEMANTIC_CONCEPTS.forEach((tokens, index) => {
    tokens.forEach((token) => SEMANTIC_ALIASES.set(token, index));
  });

  function stemToken(token) {
    const value = String(token || '').toLowerCase();
    if (value.length <= 4 || /[^\x00-\x7F]/.test(value)) return value;
    const suffixes = ['ations', 'ation', 'ments', 'ment', 'ingly', 'edly', 'ing', 'ers', 'ies', 'ied', 'ed', 'es', 's'];
    for (const suffix of suffixes) {
      if (value.length > suffix.length + 3 && value.endsWith(suffix)) {
        if (suffix === 'ies') return `${value.slice(0, -3)}y`;
        if (suffix === 'ied') return `${value.slice(0, -3)}y`;
        return value.slice(0, -suffix.length);
      }
    }
    return value;
  }

  function semanticProfile(tokens) {
    const stems = new Set();
    const concepts = new Set();
    (Array.isArray(tokens) ? tokens : []).forEach((token) => {
      const stemmed = stemToken(token);
      stems.add(stemmed);
      if (SEMANTIC_ALIASES.has(token)) concepts.add(SEMANTIC_ALIASES.get(token));
      if (SEMANTIC_ALIASES.has(stemmed)) concepts.add(SEMANTIC_ALIASES.get(stemmed));
    });
    return { stems: [...stems], concepts: [...concepts] };
  }

  function queryPhrases(tokens) {
    const phrases = new Set();
    for (let size = Math.min(4, tokens.length); size >= 2; size -= 1) {
      for (let index = 0; index + size <= tokens.length; index += 1) {
        phrases.add(tokens.slice(index, index + size).join(' '));
      }
    }
    return [...phrases];
  }

  function buildQueryProfile(query) {
    const tokens = tokenize(query);
    const counts = countTokens(tokens);
    const semantic = semanticProfile(tokens);
    return {
      raw: String(query || ''),
      normalized: normalizeText(query).trim(),
      tokens,
      counts,
      uniqueTokens: [...counts.keys()],
      phrases: queryPhrases(tokens),
      semanticStems: semantic.stems,
      semanticConcepts: semantic.concepts
    };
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
      fingerprint: String(file?.fingerprint || file?.hash || file?.contentHash || ''),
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
      let chunkIndex = 0;
      for (let start = 0; start < file.text.length; start += step) {
        const sliced = sliceChunk(file.text, start, start + chunkSize);
        if (!sliced.text) continue;
        chunks.push({
          id: `${file.id}#${chunkIndex + 1}`,
          sourceId: `A${chunks.length + 1}`,
          fileId: file.id,
          fileSourceId: file.sourceId,
          fileName: file.name,
          type: file.type,
          size: file.size,
          fingerprint: file.fingerprint,
          chunkIndex,
          start: sliced.start,
          end: sliced.end,
          text: sliced.text,
          tokens: tokenize(sliced.text),
          semantic: semanticProfile(tokenize(`${file.name}\n${sliced.text}`)),
          tokenEstimate: estimateTokens(sliced.text)
        });
        chunkIndex += 1;
        if (start + chunkSize >= file.text.length) break;
      }
    });

    return chunks;
  }

  function lexicalScore(query, chunk, profile = null) {
    const queryProfile = profile || buildQueryProfile(query);
    const queryTokens = queryProfile.tokens;
    if (!queryTokens.length) return 0;
    const chunkTokens = Array.isArray(chunk?.tokens) ? chunk.tokens : tokenize(chunk?.text || '');
    if (!chunkTokens.length) return 0;

    const queryCounts = queryProfile.counts || countTokens(queryTokens);
    const chunkCounts = countTokens(chunkTokens);
    const uniqueQuery = queryProfile.uniqueTokens || [...queryCounts.keys()];
    let matchedUnique = 0;
    let weightedHits = 0;

    uniqueQuery.forEach((token) => {
      const hitCount = chunkCounts.get(token) || 0;
      if (hitCount > 0) matchedUnique += 1;
      weightedHits += Math.min(queryCounts.get(token) || 0, hitCount);
    });

    const coverage = matchedUnique / uniqueQuery.length;
    const density = weightedHits / Math.max(1, queryTokens.length);
    const normalizedText = normalizeText(`${chunk?.fileName || ''}\n${chunk?.text || ''}`);
    const normalizedQuery = queryProfile.normalized || normalizeText(query).trim();
    const phraseHits = (queryProfile.phrases || []).filter((phrase) => normalizedText.includes(phrase)).length;
    const phraseBonus = normalizedQuery && normalizedText.includes(normalizedQuery) ? 0.18 : Math.min(0.18, phraseHits * 0.06);
    const nameHits = uniqueQuery.filter((token) => normalizeText(chunk?.fileName || '').includes(token)).length;
    const nameBonus = Math.min(0.12, nameHits * 0.04);
    return Math.min(1, coverage * 0.68 + density * 0.20 + phraseBonus + nameBonus);
  }

  function overlapRatio(left, right) {
    if (!Array.isArray(left) || !left.length || !Array.isArray(right) || !right.length) return 0;
    const rightSet = new Set(right);
    const matches = left.filter((item) => rightSet.has(item)).length;
    return matches / left.length;
  }

  function semanticMatchDetails(query, chunk, profile = null) {
    const queryProfile = profile || buildQueryProfile(query);
    const chunkSemantic = chunk?.semantic || semanticProfile(Array.isArray(chunk?.tokens) ? chunk.tokens : tokenize(`${chunk?.fileName || ''}\n${chunk?.text || ''}`));
    const queryConcepts = queryProfile.semanticConcepts || [];
    const chunkConceptSet = new Set(chunkSemantic.concepts || []);
    const conceptMatches = queryConcepts.filter((item) => chunkConceptSet.has(item)).length;
    const conceptCoverage = queryConcepts.length ? conceptMatches / queryConcepts.length : 0;
    const stemCoverage = overlapRatio(queryProfile.semanticStems || [], chunkSemantic.stems || []);
    return { conceptCoverage, conceptMatches, stemCoverage };
  }

  function semanticScore(query, chunk, profile = null) {
    const { conceptCoverage, stemCoverage } = semanticMatchDetails(query, chunk, profile);
    if (!conceptCoverage && !stemCoverage) return 0;
    return Math.min(1, conceptCoverage * 0.76 + stemCoverage * 0.24);
  }

  function scoreAgentChunk(query, chunk, profile = null, options = {}) {
    const queryProfile = profile || buildQueryProfile(query);
    const chunkTokens = Array.isArray(chunk?.tokens) ? chunk.tokens : tokenize(chunk?.text || '');
    const chunkCounts = countTokens(chunkTokens);
    const uniqueQuery = queryProfile.uniqueTokens || [];
    const matchedUnique = uniqueQuery.filter((token) => (chunkCounts.get(token) || 0) > 0).length;
    const matchCoverage = uniqueQuery.length ? matchedUnique / uniqueQuery.length : 0;
    const lexical = lexicalScore(queryProfile.raw, chunk, queryProfile);
    const semanticDetails = semanticMatchDetails(queryProfile.raw, chunk, queryProfile);
    const semanticAllowed = matchCoverage > 0 || (semanticDetails.conceptMatches >= 2 && semanticDetails.conceptCoverage >= 0.75);
    const semantic = semanticAllowed
      ? Math.min(1, semanticDetails.conceptCoverage * 0.76 + semanticDetails.stemCoverage * 0.24)
      : 0;
    const semanticWeight = clampNumber(options.semanticWeight, 0, 0.6, DEFAULT_OPTIONS.semanticWeight);
    return {
      ...chunk,
      tokenEstimate: Number.isFinite(chunk?.tokenEstimate) ? Math.max(1, Math.ceil(chunk.tokenEstimate)) : estimateTokens(chunk?.text || ''),
      matchCoverage,
      lexicalScore: lexical,
      semanticScore: semantic,
      score: Math.min(1, lexical + semantic * semanticWeight * (1 - lexical))
    };
  }

  function scoreAgentChunks(query, chunks, options = {}) {
    const profile = buildQueryProfile(query);
    return (Array.isArray(chunks) ? chunks : [])
      .map((chunk) => scoreAgentChunk(query, chunk, profile, options))
      .sort((a, b) => b.score - a.score || a.sourceId.localeCompare(b.sourceId, undefined, { numeric: true }));
  }

  function selectAgentChunks(query, chunks, options = {}) {
    const topK = Math.round(clampNumber(options.topK, 1, 20, DEFAULT_OPTIONS.topK));
    const threshold = clampNumber(options.threshold, 0, 1, DEFAULT_OPTIONS.threshold);
    const perFileLimit = Math.round(clampNumber(options.perFileLimit, 1, topK, Math.min(DEFAULT_OPTIONS.perFileLimit, topK)));
    const maxSourceTokens = Number(options.maxSourceTokens);
    const hasTokenBudget = Number.isFinite(maxSourceTokens) && maxSourceTokens > 0;
    const minCoverage = Number.isFinite(Number(options.minCoverage))
      ? clampNumber(options.minCoverage, 0, 1, 0)
      : 0;
    const selected = [];
    const fileCounts = new Map();
    let usedTokens = 0;

    for (const chunk of scoreAgentChunks(query, chunks, options)) {
      if (chunk.score < threshold || chunk.matchCoverage < minCoverage) continue;
      const fileKey = String(chunk.fileId || chunk.fileName || chunk.id || '');
      const fileCount = fileCounts.get(fileKey) || 0;
      if (fileCount >= perFileLimit) continue;
      const tokenEstimate = Math.max(1, Math.ceil(Number(chunk.tokenEstimate) || estimateTokens(chunk.text || '')));
      if (hasTokenBudget && selected.length && usedTokens + tokenEstimate > maxSourceTokens) continue;
      if (hasTokenBudget && !selected.length && tokenEstimate > maxSourceTokens * 1.5) continue;
      selected.push({ ...chunk, tokenEstimate });
      usedTokens += tokenEstimate;
      fileCounts.set(fileKey, fileCount + 1);
      if (selected.length >= topK) break;
    }

    return selected.map((chunk, index) => ({ ...chunk, originalSourceId: chunk.sourceId, sourceId: `A${index + 1}` }));
  }

  function formatAgentSourcesForModel(chunks, { onSource } = {}) {
    if (!Array.isArray(chunks) || !chunks.length) return '';
    const parts = ['\n\n[Agent retrieval sources. Use source ids like [A1] when citing.]'];
    chunks.forEach((chunk) => {
      parts.push(`\n--- SOURCE [${chunk.sourceId || '?'}]: ${safeSourceLabelForModel(chunk.fileName || 'agent source')} ---`);
      parts.push(`type: ${chunk.type || 'text/plain'}; chars: ${String(chunk.text || '').length}; score: ${(Number(chunk.score) || 0).toFixed(3)}`);
      const body = safeSourceContentForModel(chunk.text);
      parts.push(`content:\n${body}`);
      if (onSource && body.trim()) onSource(chunk, parts.join('\n').length - body.length, body);
    });
    parts.push('\n[End agent retrieval sources]');
    return parts.join('\n');
  }

  ns.retrieval = Object.freeze({
    tokenize,
    estimateTokens,
    buildQueryProfile,
    chunkAgentFiles,
    lexicalScore,
    scoreAgentChunks,
    selectAgentChunks,
    formatAgentSourcesForModel
  });
})(typeof window !== 'undefined' ? window : globalThis);
