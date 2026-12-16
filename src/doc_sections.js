'use strict';
// doc_sections.js - секционирование локальных документов для режима чтения.
// Работает без DOM: принимает уже извлеченный текст, возвращает секции с путями
// заголовков, смещениями и оценкой токенов. Модель получает только секции.
(function initDocSections(global) {
  const ns = global.LocalChatAI = global.LocalChatAI || {};

  const SECTION_VERSION = 1;
  // Секция должна помещаться в один шаг чтения даже на окне 2048 токенов.
  const MAX_SECTION_TOKENS = 620;
  const MIN_SECTION_TOKENS = 24;
  const HEADING_PATTERN = /^(#{1,6})[ \t]+(.+?)[ \t]*$/;
  const MARKDOWN_LINK_PATTERN = /\[([^\]\n]{1,120})\]\((https?:\/\/[^)\s]+|\.{0,2}\/[^)\s]+|[^)\s]+\.(?:md|html?|txt|pdf|docx))\)/gi;
  const HTML_LINK_PATTERN = /<a\b[^>]*href\s*=\s*["']([^"']+)["'][^>]*>([\s\S]{0,160}?)<\/a>/gi;
  const HTML_BLOCK_PATTERN = /<(h[1-6]|p|li|td|th|pre|blockquote)\b[^>]*>([\s\S]*?)<\/\1>/gi;

  function estimateTokens(value) {
    const text = String(value || '');
    if (ns.retrieval && typeof ns.retrieval.estimateTokens === 'function') return ns.retrieval.estimateTokens(text);
    return Math.max(1, Math.ceil(text.length / 4));
  }

  function detectDocKind(name, mimeType) {
    const match = /\.([a-z0-9]+)\s*$/.exec(String(name || '').toLowerCase());
    const ext = match ? match[1] : '';
    if (ext === 'md' || ext === 'markdown' || ext === 'mdx') return 'markdown';
    if (ext === 'html' || ext === 'htm') return 'html';
    if (ext === 'docx' || ext === 'doc') return 'docx';
    if (ext === 'pdf') return 'pdf';
    if (ext) return 'text';
    const mime = String(mimeType || '').toLowerCase();
    if (mime.includes('markdown')) return 'markdown';
    if (mime.includes('html')) return 'html';
    if (mime.includes('pdf')) return 'pdf';
    if (mime.includes('wordprocessingml')) return 'docx';
    return 'text';
  }

  function decodeEntities(value) {
    return String(value || '')
      .replace(/&nbsp;/gi, ' ')
      .replace(/&lt;/gi, '<')
      .replace(/&gt;/gi, '>')
      .replace(/&quot;/gi, '"')
      .replace(/&#39;|&apos;/gi, "'")
      .replace(/&amp;/gi, '&');
  }

  function stripTags(value) {
    return decodeEntities(String(value || '').replace(/<[^>]*>/g, ' ')).replace(/\s+/g, ' ').trim();
  }

  function headingPathToString(path) {
    return (Array.isArray(path) ? path : []).map((heading) => String(heading.text || '')).filter(Boolean).join(' › ');
  }

  function lineStartOffsets(text) {
    const starts = [0];
    for (let index = 0; index < text.length; index += 1) {
      if (text.charCodeAt(index) === 10) starts.push(index + 1);
    }
    return starts;
  }

  function lineNumberAt(starts, offset) {
    let low = 0;
    let high = starts.length - 1;
    while (low < high) {
      const middle = Math.ceil((low + high) / 2);
      if (starts[middle] <= offset) low = middle;
      else high = middle - 1;
    }
    return low + 1;
  }

  function markdownUnits(text) {
    const lines = text.split('\n');
    const units = [];
    let stack = [];
    let buffer = [];
    let bufferStart = 0;
    let offset = 0;
    let fence = null;
    const flush = () => {
      if (!buffer.length) return;
      const body = buffer.join('\n');
      if (body.trim()) {
        units.push({ text: body, start: bufferStart, end: bufferStart + body.length, path: stack.slice() });
      }
      buffer = [];
    };
    for (const line of lines) {
      const lineStart = offset;
      offset += line.length + 1;
      const fenceMatch = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(line);
      const inFence = Boolean(fence);
      if (fenceMatch && !fence) {
        fence = { char: fenceMatch[1][0], length: fenceMatch[1].length };
      } else if (fenceMatch && fence && fenceMatch[1][0] === fence.char
        && fenceMatch[1].length >= fence.length && !fenceMatch[2].trim()) {
        fence = null;
      }
      const heading = !inFence && !fenceMatch ? HEADING_PATTERN.exec(line) : null;
      if (heading) {
        flush();
        const level = heading[1].length;
        stack = stack.filter((item) => item.level < level);
        stack.push({ level, text: heading[2].replace(/[ \t]+#+[ \t]*$/, '').trim() });
        continue;
      }
      if (!line.trim() && !inFence) {
        flush();
        continue;
      }
      if (!buffer.length) bufferStart = lineStart;
      buffer.push(line);
    }
    flush();
    return units;
  }

  function textUnits(text) {
    const units = [];
    const pattern = /\n{2,}/g;
    let cursor = 0;
    let match;
    const push = (start, end) => {
      const body = text.slice(start, end);
      if (body.trim()) units.push({ text: body, start, end, path: [] });
    };
    while ((match = pattern.exec(text))) {
      push(cursor, match.index);
      cursor = match.index + match[0].length;
    }
    push(cursor, text.length);
    return units;
  }

  function htmlUnits(html) {
    // Удаляем невидимые блоки с сохранением исходных смещений.
    const source = String(html || '').replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1\s*>/gi,
      (match) => ' '.repeat(match.length));
    const units = [];
    let stack = [];
    let cursor = 0;
    const pushGap = (end) => {
      const text = stripTags(source.slice(cursor, end));
      if (text) units.push({ text, start: cursor, end, path: stack.slice() });
    };
    const pattern = new RegExp(HTML_BLOCK_PATTERN.source, 'gi');
    let match;
    while ((match = pattern.exec(source))) {
      pushGap(match.index);
      cursor = pattern.lastIndex;
      const tag = match[1].toLowerCase();
      const raw = match[2];
      if (/^h[1-6]$/.test(tag)) {
        const level = Number(tag.slice(1));
        const text = stripTags(raw);
        if (text) {
          stack = stack.filter((item) => item.level < level);
          stack.push({ level, text });
        }
        continue;
      }
      const text = tag === 'pre' ? decodeEntities(String(raw || '').replace(/<[^>]*>/g, '')) : stripTags(raw);
      if (text) units.push({ text, start: match.index, end: match.index + match[0].length, path: stack.slice() });
    }
    pushGap(source.length);
    if (units.length) return units;
    return textUnits(stripTags(source));
  }

  function splitOversizedUnit(unit, limitTokens) {
    const text = String(unit.text || '');
    if (estimateTokens(text) <= limitTokens) return [unit];
    const pieces = [];
    const charsPerPiece = Math.max(200, limitTokens * 4);
    let cursor = 0;
    while (cursor < text.length) {
      let end = Math.min(text.length, cursor + charsPerPiece);
      if (end < text.length) {
        const slice = text.slice(cursor, end);
        const boundary = Math.max(slice.lastIndexOf('\n'), slice.lastIndexOf(' '));
        if (boundary > charsPerPiece / 2) end = cursor + boundary + 1;
        if (/[\uD800-\uDBFF]/.test(text[end - 1]) && /[\uDC00-\uDFFF]/.test(text[end])) end--;
      }
      pieces.push({ text: text.slice(cursor, end), start: unit.start + cursor, end: unit.start + end, path: unit.path || [] });
      cursor = end;
    }
    return pieces;
  }

  function packUnits(rawUnits, limitTokens) {
    const units = [];
    for (const unit of rawUnits) units.push(...splitOversizedUnit(unit, limitTokens));
    const packed = [];
    let current = null;
    for (const unit of units) {
      const tokens = estimateTokens(unit.text);
      const path = unit.path || [];
      const pathKey = headingPathToString(path);
      const overlow = current && estimateTokens(current.units.map((part) => part.text).join('\n\n') + '\n\n' + unit.text) > limitTokens;
      const switched = current && current.pathKey !== pathKey;
      if (!current || overlow || switched) {
        current = { units: [], tokens: 0, path, pathKey };
        packed.push(current);
      }
      current.units.push(unit);
      current.tokens += tokens;
    }
    return packed;
  }

  function extractLinks(text, kind) {
    const links = [];
    const pattern = new RegExp(kind === 'html' ? HTML_LINK_PATTERN.source : MARKDOWN_LINK_PATTERN.source, 'gi');
    let match;
    while ((match = pattern.exec(String(text || '')))) {
      const href = kind === 'html' ? match[1] : match[2];
      const label = kind === 'html' ? stripTags(match[2]) : String(match[1] || '').trim();
      if (!href) continue;
      links.push({ href: String(href).trim(), label: label.slice(0, 160), offset: match.index });
    }
    return links;
  }

  function sectionizeDocument({ id, name, text, kind, mimeType, versionHash } = {}) {
    const docId = String(id || '');
    const content = String(text || '');
    const docKind = kind || detectDocKind(name, mimeType);
    const result = { docId, kind: docKind, sectionVersion: SECTION_VERSION, sections: [], links: [], warning: null };
    if (docKind === 'pdf') {
      // Для PDF секции строятся по страницам после извлечения текста из файла.
      result.warning = { code: 'pdf-text-unavailable', message: 'Добавьте исходный файл PDF, чтобы извлечь текст по страницам.' };
      return result;
    }
    if (!content.trim()) {
      result.warning = { code: 'empty-document', message: 'Документ не содержит извлекаемого текста.' };
      return result;
    }
    let units = docKind === 'markdown' ? markdownUnits(content)
      : docKind === 'html' ? htmlUnits(content)
        : textUnits(content);
    if (docKind === 'markdown' && !units.length) units = textUnits(content);
    const starts = lineStartOffsets(content);
    const packed = packUnits(units, MAX_SECTION_TOKENS);
    packed.forEach((group, index) => {
      const body = group.units.map((unit) => unit.text).join('\n\n').trim();
      if (!body) return;
      const start = group.units[0].start;
      const end = group.units[group.units.length - 1].end;
      const parent = group.path.length ? group.path[group.path.length - 1] : null;
      result.sections.push({
        id: `${docId}#s${index + 1}`,
        docId,
        versionHash: String(versionHash || ''),
        index: index + 1,
        headingPath: group.pathKey,
        headingText: parent ? String(parent.text || '') : '',
        headingLevel: parent ? parent.level : 0,
        start,
        end,
        line: lineNumberAt(starts, start),
        tokenEstimate: estimateTokens(body),
        text: body,
      });
    });
    const sectionIds = result.sections.map((section) => section.id);
    result.links = extractLinks(content, docKind).map((link, index) => ({
      id: `${docId}#l${index + 1}`,
      docId,
      versionHash: String(versionHash || ''),
      href: link.href,
      label: link.label,
      sectionId: sectionIds.find((sectionId, position) => result.sections[position].start <= link.offset && link.offset <= result.sections[position].end) || '',
    }));
    return result;
  }

  function sectionTableOfContents(sections) {
    return (Array.isArray(sections) ? sections : []).map((section) => ({
      id: section.id,
      docId: section.docId,
      headingPath: section.headingPath || '',
      headingText: section.headingText || '',
      headingLevel: Number(section.headingLevel) || 0,
      line: Number(section.line) || 0,
      tokenEstimate: Number(section.tokenEstimate) || estimateTokens(section.text || ''),
    }));
  }

  ns.docSections = Object.freeze({
    SECTION_VERSION,
    MAX_SECTION_TOKENS,
    MIN_SECTION_TOKENS,
    estimateTokens,
    detectDocKind,
    sectionizeDocument,
    sectionTableOfContents,
    headingPathToString,
  });
})(typeof window !== 'undefined' ? window : globalThis);
