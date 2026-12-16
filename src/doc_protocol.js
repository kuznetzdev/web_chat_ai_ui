(function initDocProtocol(global) {
  'use strict';

  const ns = global.LocalChatAI = global.LocalChatAI || {};
  const MAX_RESPONSE = 128000;
  const MAX_QUERY = 512;
  const MAX_ID = 512;
  const MAX_ITEMS = 32;
  const MAX_CHARS = 16000;

  function parseResponse(raw) {
    if (typeof raw !== 'string' || raw.length > MAX_RESPONSE) throw new Error('Invalid JSON response size');
    let value;
    try { value = JSON.parse(raw); } catch (_) { throw new Error('Invalid JSON response'); }
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Expected an action object');
    const fields = {
      toc: ['docId', 'offset'],
      search: ['docId', 'query'],
      exact: ['docId', 'query'],
      read: ['docId', 'sectionId'],
      answer: ['text']
    };
    if (typeof value.action !== 'string' || !Object.prototype.hasOwnProperty.call(fields, value.action)) {
      throw new Error('Unknown action');
    }
    if (Object.keys(value).some(key => key !== 'action' && !fields[value.action].includes(key))) {
      throw new Error('Unexpected action field');
    }
    function requireString(key, limit, optional = false) {
      if (optional && value[key] === undefined) return;
      if (typeof value[key] !== 'string' || !value[key].trim() || value[key].length > limit) {
        throw new Error('Invalid ' + key);
      }
    }
    if (value.action !== 'answer') requireString('docId', MAX_ID, value.action !== 'read');
    if (value.action === 'read') requireString('sectionId', MAX_ID);
    if (value.action === 'search' || value.action === 'exact') requireString('query', MAX_QUERY);
    if (value.action === 'answer') requireString('text', MAX_RESPONSE);
    if (value.offset !== undefined && (!Number.isSafeInteger(value.offset) || value.offset < 0)) {
      throw new Error('Invalid offset');
    }
    return value;
  }

  // Never split a surrogate pair at a character budget boundary.
  function clip(value, limit) {
    const text = String(value || '');
    let end = Math.min(text.length, Math.max(0, limit));
    if (end && end < text.length && /[\uD800-\uDBFF]/.test(text[end - 1]) && /[\uDC00-\uDFFF]/.test(text[end])) end--;
    return text.slice(0, end);
  }

  function runAction(snapshot, action, options = {}) {
    const fail = (code, message) => ({ ok: false, action: action && action.action, error: { code, message } });
    try { action = parseResponse(JSON.stringify(action)); } catch (_) { return fail('invalid_action', 'Invalid action'); }
    const budget = Number.isFinite(options.maxChars) ? Math.max(1, Math.min(MAX_CHARS, Math.floor(options.maxChars))) : 4000;
    if (!Array.isArray(snapshot)) return fail('invalid_snapshot', 'Invalid document snapshot');
    const docs = action.docId === undefined ? snapshot : snapshot.filter(entry => entry && entry.document && entry.document.id === action.docId);
    if (action.docId !== undefined && !docs.length) return fail('unknown_document', 'Document is not in the snapshot');
    for (const entry of docs) {
      if (!entry || !entry.document || !Array.isArray(entry.sections) || !entry.index ||
          entry.index.docId !== entry.document.id || entry.index.versionHash !== entry.document.versionHash ||
          entry.sections.some(section => !section || section.docId !== entry.document.id ||
            section.versionHash !== entry.document.versionHash || typeof section.id !== 'string' || typeof section.text !== 'string')) {
        return fail('invalid_snapshot', 'Document snapshot is inconsistent');
      }
    }
    const heading = section => typeof section.headingPath === 'string' ? section.headingPath : '';
    const item = (entry, section, remaining) => ({
      docId: entry.document.id, sectionId: section.id, heading: clip(heading(section), remaining)
    });
    const all = () => docs.flatMap(entry => entry.sections.map(section => ({ entry, section })));
    if (action.action === 'answer') {
      const text = clip(action.text, budget);
      return { ok: true, action: 'answer', text, truncated: text.length < action.text.length };
    }
    if (action.action === 'toc') {
      const rows = all();
      const offset = action.offset || 0;
      const items = [];
      let remaining = budget;
      let cursor = offset;
      while (cursor < rows.length && items.length < MAX_ITEMS && remaining > 0) {
        const { entry, section } = rows[cursor++];
        const row = item(entry, section, Math.min(160, remaining));
        items.push(row);
        remaining -= Math.max(1, row.heading.length);
      }
      return { ok: true, action: 'toc', items, nextOffset: cursor < rows.length ? cursor : null };
    }
    if (action.action === 'read') {
      const section = docs[0].sections.find(row => row.id === action.sectionId);
      if (!section) return fail('unknown_section', 'Section is not in this document');
      const text = clip(section.text, budget);
      return { ok: true, action: 'read', docId: action.docId, sectionId: section.id,
        heading: clip(heading(section), Math.min(160, budget)), text, truncated: text.length < section.text.length };
    }
    const candidates = [];
    if (action.action === 'search') {
      try {
        for (const entry of docs) {
          const scores = new Map(ns.docIndex.searchIndex(entry.index, action.query, { limit: MAX_ITEMS }).map(hit => [hit.sectionId, hit.score]));
          const queryTerms = new Set(ns.retrieval.tokenize(action.query));
          for (const section of entry.sections) {
            let score = scores.get(section.id) || 0;
            const headingTerms = new Set(ns.retrieval.tokenize(heading(section)));
            for (const term of queryTerms) if (headingTerms.has(term)) score += 1;
            if (score > 0) candidates.push({ entry, section, score });
          }
        }
      } catch (_) { return fail('invalid_index', 'Document index is unavailable or invalid'); }
      candidates.sort((a, b) => b.score - a.score);
    } else {
      for (const entry of docs) for (const section of entry.sections) {
        if (section.text.includes(action.query) || heading(section).includes(action.query)) candidates.push({ entry, section });
      }
    }
    let remaining = budget;
    const matches = [];
    for (const candidate of candidates.slice(0, MAX_ITEMS)) {
      if (remaining <= 0) break;
      const row = item(candidate.entry, candidate.section, Math.min(160, remaining));
      if (candidate.score !== undefined) row.score = candidate.score;
      matches.push(row);
      remaining -= Math.max(1, row.heading.length);
    }
    return { ok: true, action: action.action, matches };
  }

  ns.docProtocol = Object.freeze({ parseResponse, runAction });
})(window);
