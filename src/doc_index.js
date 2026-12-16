(function initDocIndex(global) {
  'use strict';

  const ns = global.LocalChatAI = global.LocalChatAI || {};
  const FORMAT_VERSION = 1;
  const K1 = 1.2;
  const B = 0.75;

  function tokenize(value) {
    if (!ns.retrieval || typeof ns.retrieval.tokenize !== 'function') {
      throw new Error('Document index requires retrieval.tokenize');
    }
    return ns.retrieval.tokenize(value);
  }

  function buildIndex({ docId, versionHash, sections }, { onProgress } = {}) {
    if (typeof docId !== 'string' || !docId || typeof versionHash !== 'string' || !versionHash || !Array.isArray(sections)) {
      throw new TypeError('Document identity and sections are required');
    }
    const ids = [];
    const lengths = [];
    const seen = new Set();
    const postings = new Map();
    let totalLength = 0;
    for (const section of sections) {
      if (!section || section.docId !== docId || section.versionHash !== versionHash ||
          typeof section.id !== 'string' || !section.id || seen.has(section.id) || typeof section.text !== 'string') {
        throw new TypeError('Invalid, duplicate or mismatched document section');
      }
      seen.add(section.id);
      const ordinal = ids.length;
      ids.push(section.id);
      const tokens = tokenize(section.text);
      lengths.push(tokens.length);
      totalLength += tokens.length;
      const frequencies = new Map();
      for (const term of tokens) frequencies.set(term, (frequencies.get(term) || 0) + 1);
      for (const [term, frequency] of frequencies) {
        if (!postings.has(term)) postings.set(term, []);
        postings.get(term).push([ordinal, frequency]);
      }
      if (onProgress && ids.length % 32 === 0) onProgress(ids.length, sections.length);
    }
    const terms = Array.from(postings, ([term, entries]) => [term, entries]);
    terms.sort((a, b) => a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0);
    if (onProgress) onProgress(sections.length, sections.length);
    return {
      id: JSON.stringify([FORMAT_VERSION, docId, versionHash]),
      docId, versionHash, formatVersion: FORMAT_VERSION,
      sectionIds: ids, lengths, totalLength, postings: terms
    };
  }

  function findPostings(postings, term) {
    let low = 0;
    let high = postings.length - 1;
    while (low <= high) {
      const middle = Math.floor((low + high) / 2);
      const key = postings[middle][0];
      if (key === term) return postings[middle][1];
      if (key < term) low = middle + 1;
      else high = middle - 1;
    }
    return [];
  }

  function searchIndex(index, query, { limit = 5 } = {}) {
    if (!index || index.formatVersion !== FORMAT_VERSION) throw new TypeError('Unsupported document index');
    const count = index.sectionIds.length;
    const max = Number.isFinite(limit) ? Math.max(0, Math.floor(limit)) : 5;
    if (!count || !max || !index.totalLength) return [];
    const averageLength = index.totalLength / count;
    const scores = new Map();
    for (const term of new Set(tokenize(query))) {
      const entries = findPostings(index.postings, term);
      const idf = Math.log(1 + (count - entries.length + 0.5) / (entries.length + 0.5));
      for (const [ordinal, frequency] of entries) {
        const denominator = frequency + K1 * (1 - B + B * index.lengths[ordinal] / averageLength);
        const score = idf * frequency * (K1 + 1) / denominator;
        scores.set(ordinal, (scores.get(ordinal) || 0) + score);
      }
    }
    return Array.from(scores, ([ordinal, score]) => ({ ordinal, score }))
      .sort((a, b) => b.score - a.score || a.ordinal - b.ordinal)
      .slice(0, max)
      .map(({ ordinal, score }) => ({ sectionId: index.sectionIds[ordinal], score }));
  }

  ns.docIndex = Object.freeze({ buildIndex, searchIndex });
})(typeof window !== 'undefined' ? window : globalThis);
