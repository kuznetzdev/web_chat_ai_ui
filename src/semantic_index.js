(function initSemanticIndex(global) {
  'use strict';

  const ns = global.LocalChatAI = global.LocalChatAI || {};

  const DEFAULT_OPTIONS = Object.freeze({
    topK: 8,
    threshold: 0.35,
    perFileLimit: 2,
    maxSourceTokens: 1600,
  });

  function clampNumber(value, min, max, fallback) {
    const n = Number(value);
    return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : fallback;
  }

  function hashString(value) {
    const text = String(value || '');
    let hash = 2166136261;
    for (let index = 0; index < text.length; index += 1) {
      hash = Math.imul(hash ^ text.charCodeAt(index), 16777619);
    }
    return (hash >>> 0).toString(36).padStart(7, '0');
  }

  function estimateTokens(value) {
    const retrieval = ns.retrieval;
    return retrieval?.estimateTokens ? retrieval.estimateTokens(value) : Math.max(1, Math.ceil(String(value || '').length / 4));
  }

  function normalizedSourceKind(value) {
    const kind = String(value || 'attachment').trim();
    return ['attachment', 'agent_file', 'project_file'].includes(kind) ? kind : 'attachment';
  }

  function sourceStableId(source) {
    return String(source?.fileId || source?.id || source?.sourceId || source?.path || source?.fileName || source?.name || '').trim();
  }

  function sourceKey(sourceKind, source) {
    const id = sourceStableId(source) || hashString(source?.text || source?.content || '');
    const namespace = String(source?.semanticNamespace || source?.sourceNamespace || '').trim();
    return `${normalizedSourceKind(sourceKind)}:${namespace ? `${namespace}:` : ''}${id}`;
  }

  function sourceFingerprint(source) {
    const direct = String(source?.fingerprint || source?.hash || source?.contentHash || '').trim();
    const text = String(source?.text || source?.content || '');
    const stat = [
      sourceStableId(source),
      source?.path || source?.fileName || source?.name || '',
      Number(source?.size) || text.length,
      Number(source?.mtimeMs) || 0,
      direct || hashString(`${text.length}:${text.slice(0, 512)}:${text.slice(-512)}`),
    ].join('\u001e');
    return `fp_${hashString(stat)}_${hashString(direct || text)}`;
  }

  function normalizeVector(vector, dimensions = 0) {
    const values = (Array.isArray(vector) ? vector : []).map(Number).filter(Number.isFinite);
    const expected = Math.max(0, Number(dimensions) || values.length);
    return expected && values.length === expected ? values : [];
  }

  function dotProduct(left, right) {
    const length = Math.min(left.length, right.length);
    let dot = 0;
    for (let index = 0; index < length; index += 1) dot += left[index] * right[index];
    return dot;
  }

  function cosineSimilarity(left, right) {
    const a = normalizeVector(left);
    const b = normalizeVector(right);
    if (!a.length || a.length !== b.length) return 0;
    const aNorm = Math.sqrt(dotProduct(a, a));
    const bNorm = Math.sqrt(dotProduct(b, b));
    return aNorm && bNorm ? dotProduct(a, b) / (aNorm * bNorm) : 0;
  }

  function createSemanticChunkRecords(input = {}) {
    const sourceKindValue = normalizedSourceKind(input.sourceKind);
    const embeddingModel = String(input.embeddingModel || '').trim();
    const chunks = Array.isArray(input.chunks) ? input.chunks : [];
    const vectors = Array.isArray(input.vectors) ? input.vectors : [];
    const dimensions = Math.max(1, Number(input.dimensions) || normalizeVector(vectors[0]).length || 0);
    if (!embeddingModel) throw new Error('embeddingModel is required for semantic chunk records.');
    if (chunks.length !== vectors.length) throw new Error('chunks and vectors must have the same length.');

    return chunks.map((chunk, index) => {
      const vector = normalizeVector(vectors[index], dimensions);
      if (!vector.length) throw new Error(`Invalid embedding vector at chunk ${index + 1}.`);
      const fileId = sourceStableId(chunk) || `chunk-file-${index + 1}`;
      const source = { ...chunk, id: fileId };
      const chunkIndex = Number.isFinite(Number(chunk?.chunkIndex)) ? Math.max(0, Math.floor(Number(chunk.chunkIndex))) : index;
      const fingerprint = sourceFingerprint(source);
      const key = sourceKey(sourceKindValue, source);
      const text = String(chunk?.text || '');
      return {
        id: `${key}:${embeddingModel}:${chunkIndex + 1}:${fingerprint}`,
        sourceKind: sourceKindValue,
        sourceKey: key,
        sourceNamespace: String(chunk?.semanticNamespace || chunk?.sourceNamespace || ''),
        sourceId: String(chunk?.fileSourceId || chunk?.sourceId || chunk?.id || `S${index + 1}`),
        fileId,
        fileName: String(chunk?.fileName || chunk?.name || fileId),
        path: String(chunk?.path || chunk?.fileName || chunk?.name || ''),
        fingerprint,
        chunkIndex,
        start: Math.max(0, Number(chunk?.start) || 0),
        end: Math.max(0, Number(chunk?.end) || text.length),
        text,
        tokenEstimate: Math.max(1, Math.ceil(Number(chunk?.tokenEstimate) || estimateTokens(text))),
        embeddingModel,
        dimensions,
        vector,
        updatedAt: String(input.updatedAt || new Date().toISOString()),
      };
    });
  }

  function planSemanticIndexing(sources, records, options = {}) {
    const sourceKindValue = normalizedSourceKind(options.sourceKind);
    const embeddingModel = String(options.embeddingModel || '').trim();
    const currentRecords = Array.isArray(records) ? records : [];
    const desiredSources = (Array.isArray(sources) ? sources : []).filter((source) => (
      String(source?.text || source?.content || source?.textPreview || '').trim()
      || source?.fingerprint
      || source?.hash
    ));
    const recordGroups = new Map();
    currentRecords.forEach((record) => {
      const key = String(record?.sourceKey || '');
      if (!key) return;
      if (!recordGroups.has(key)) recordGroups.set(key, []);
      recordGroups.get(key).push(record);
    });

    const sourcesToIndex = [];
    const reusedRecords = [];
    const staleRecordIds = [];
    const desiredKeys = new Set();
    const desiredByKey = new Map();

    desiredSources.forEach((source) => {
      const key = sourceKey(sourceKindValue, source);
      desiredKeys.add(key);
      if (!desiredByKey.has(key)) desiredByKey.set(key, { sources: [], fingerprints: new Set() });
      const entry = desiredByKey.get(key);
      entry.sources.push(source);
      entry.fingerprints.add(sourceFingerprint(source));
    });

    desiredByKey.forEach((entry, key) => {
      const group = recordGroups.get(key) || [];
      // Переиспользуем кэш только если совпадает весь набор чанков файла.
      // Частичное совпадение оставляло бы в индексе векторы удалённых чанков.
      const reusable = group.filter((record) => (
        (!embeddingModel || record?.embeddingModel === embeddingModel)
        && entry.fingerprints.has(record?.fingerprint)
      ));
      const completeMatch = group.length > 0
        && reusable.length === group.length
        && reusable.length === entry.sources.length
        && group.every((record) => entry.fingerprints.has(record?.fingerprint));
      if (completeMatch) {
        reusedRecords.push(...reusable);
      } else {
        sourcesToIndex.push(...entry.sources);
        staleRecordIds.push(...group.map((record) => record.id).filter(Boolean));
      }
    });

    currentRecords.forEach((record) => {
      if (record?.sourceKey && !desiredKeys.has(record.sourceKey)) staleRecordIds.push(record.id);
    });

    return {
      sourcesToIndex,
      reusedRecords,
      staleRecordIds: [...new Set(staleRecordIds.filter(Boolean))],
    };
  }

  function selectSemanticChunks(queryVector, records, options = {}) {
    const topK = Math.round(clampNumber(options.topK, 1, 50, DEFAULT_OPTIONS.topK));
    const threshold = clampNumber(options.threshold, -1, 1, DEFAULT_OPTIONS.threshold);
    const perFileLimit = Math.round(clampNumber(options.perFileLimit, 1, topK, Math.min(DEFAULT_OPTIONS.perFileLimit, topK)));
    const maxSourceTokens = Math.max(1, Math.floor(Number(options.maxSourceTokens) || DEFAULT_OPTIONS.maxSourceTokens));
    const query = normalizeVector(queryVector);
    if (!query.length) return [];
    const fileCounts = new Map();
    let usedTokens = 0;
    const selected = [];
    const scored = (Array.isArray(records) ? records : [])
      .map((record) => ({ ...record, score: cosineSimilarity(query, record?.vector || []) }))
      .filter((record) => record.score >= threshold && Array.isArray(record.vector) && record.vector.length === query.length)
      .sort((a, b) => b.score - a.score || String(a.id || '').localeCompare(String(b.id || ''), undefined, { numeric: true }));

    for (const record of scored) {
      const fileKey = String(record.sourceKey || record.fileId || record.fileName || record.id || '');
      const fileCount = fileCounts.get(fileKey) || 0;
      if (fileCount >= perFileLimit) continue;
      const tokenEstimate = Math.max(1, Math.ceil(Number(record.tokenEstimate) || estimateTokens(record.text || '')));
      if (usedTokens + tokenEstimate > maxSourceTokens) continue;
      selected.push({ ...record, tokenEstimate });
      usedTokens += tokenEstimate;
      fileCounts.set(fileKey, fileCount + 1);
      if (selected.length >= topK) break;
    }

    return selected.map((record, index) => ({ ...record, originalSourceId: record.sourceId, sourceId: `S${index + 1}` }));
  }

  function estimateSemanticIndexLoad(records) {
    const list = Array.isArray(records) ? records : [];
    const dimensions = Math.max(0, ...list.map((record) => Number(record?.dimensions) || (Array.isArray(record?.vector) ? record.vector.length : 0)));
    const vectorBytes = list.reduce((sum, record) => sum + (Array.isArray(record?.vector) ? record.vector.length * 4 : 0), 0);
    const textChars = list.reduce((sum, record) => sum + String(record?.text || '').length, 0);
    const metadataBytes = list.length * 360;
    return {
      chunkCount: list.length,
      dimensions,
      vectorBytes,
      textChars,
      estimatedTextBytes: textChars * 2,
      estimatedMetadataBytes: metadataBytes,
      estimatedTotalBytes: vectorBytes + textChars * 2 + metadataBytes,
    };
  }

  ns.semanticIndex = Object.freeze({
    hashString,
    sourceKey,
    sourceFingerprint,
    normalizeVector,
    cosineSimilarity,
    createSemanticChunkRecords,
    planSemanticIndexing,
    selectSemanticChunks,
    estimateSemanticIndexLoad,
  });
})(window);
