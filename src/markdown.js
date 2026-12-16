'use strict';

const _aiFileBlocks = new Map();
let _aiFileBlockCtr = 0;

function mdEscapeHtml(value) {
  const s = String(value ?? '');
  return typeof escapeHtml === 'function'
    ? escapeHtml(s)
    : s
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
}

function safeUrl(url) {
  const raw = String(url || '').trim().replace(/&amp;/g, '&');
  if (!raw || /[\u0000-\u001f\u007f\s]/.test(raw)) return '';
  if (/^(https?:|mailto:)/i.test(raw)) return raw;
  if (/^data:image\/(?:png|jpeg|jpg|webp|gif);base64,[a-z0-9+/=]+$/i.test(raw)) return raw;
  if (/^\/(?!\/)/.test(raw) || /^[.#]/.test(raw)) return raw;
  return '';
}

function renderImagePreview(src, alt) {
  const label = String(alt || 'Изображение').trim() || 'Изображение';
  return `<button class="message-image-preview" type="button" role="listitem" data-image-preview-src="${mdEscapeHtml(src)}" data-image-preview-alt="${mdEscapeHtml(label)}" aria-label="Открыть изображение: ${mdEscapeHtml(label)}"><img src="${mdEscapeHtml(src)}" alt="${mdEscapeHtml(label)}" loading="lazy" decoding="async"></button>`;
}

function restoreEscapedCharacterReferences(value) {
  return String(value ?? '').replace(/&amp;(#(?:x[0-9a-f]+|\d+)|[a-z][a-z0-9]+);/gi, '&$1;');
}

function splitTableRow(line) {
  const raw = String(line || '').trim().replace(/^\||\|$/g, '');
  const cells = [];
  let cell = '';
  let code = false;
  let escaped = false;
  for (const ch of raw) {
    if (escaped) {
      cell += ch;
      escaped = false;
      continue;
    }
    if (ch === '\\') {
      escaped = true;
      continue;
    }
    if (ch === '`') {
      code = !code;
      cell += ch;
      continue;
    }
    if (ch === '|' && !code) {
      cells.push(cell.trim());
      cell = '';
      continue;
    }
    cell += ch;
  }
  if (escaped) cell += '\\';
  cells.push(cell.trim());
  return cells;
}

function parseTableRow(line) {
  return splitTableRow(line);
}

function hasTablePipe(line) {
  let code = false;
  let escaped = false;
  for (const ch of String(line || '')) {
    if (escaped) {
      escaped = false;
      continue;
    }
    if (ch === '\\') {
      escaped = true;
      continue;
    }
    if (ch === '`') {
      code = !code;
      continue;
    }
    if (ch === '|' && !code) return true;
  }
  return false;
}

function isTableSep(line) {
  const cells = splitTableRow(line);
  return cells.length > 1 && cells.every((c) => /^:?-{3,}:?$/.test(c.trim()));
}

function tableAlignments(line) {
  return splitTableRow(line).map((c) => {
    const t = c.trim();
    if (/^:-+:$/.test(t)) return 'center';
    if (/^-+:$/.test(t)) return 'right';
    return 'left';
  });
}

function looksLikeTableLine(line) {
  return hasTablePipe(line) || isTableSep(line);
}

function renderInlineMarkdown(text, options = {}) {
  const code = [];
  const protectedHtml = [];
  const protect = html => `\u0000IH${protectedHtml.push(html) - 1}\u0000`;
  const source = String(text ?? '');
  let t = restoreEscapedCharacterReferences(mdEscapeHtml(source.replace(/`([^`\n]+)`/g, (_, c) => `\u0000IC${code.push(c) - 1}\u0000`)));
  t = t.replace(/!\[((?:[^\[\]]|\[[^\]]*\])*)\]\(([^)\s]+)(?:\s+(?:&quot;.*?&quot;|&#39;.*?&#39;|'[^']*'))?\)/g, (_m, alt, u) => {
    const s = safeUrl(u);
    return protect(s && options.allowImages !== false ? renderImagePreview(s, alt) : alt);
  });
  t = t.replace(/\[((?:[^\[\]]|\[[^\]]*\])+)\]\(([^)\s]+)(?:\s+(?:&quot;(.*?)&quot;|&#39;(.*?)&#39;|'([^']*)'))?\)/g, (_m, l, u, doubleTitle, encodedSingleTitle, singleTitle) => {
    const s = safeUrl(u);
    const title = doubleTitle ?? encodedSingleTitle ?? singleTitle;
    const label = renderInlineMarkdown(l, {allowImages:options.allowImages});
    return protect(s ? `<a href="${mdEscapeHtml(s)}"${title === undefined ? '' : ` title="${mdEscapeHtml(title)}"`} target="_blank" rel="noopener noreferrer">${label}</a>` : label);
  });
  t = t.replace(/(?:https?:\/\/|mailto:)[^\s\u0000]+/gi, protect);
  if (Array.isArray(options.sourceManifest) && options.codeState !== 'streaming') {
    const hasDocumentSources = options.sourceManifest.some(item => item?.kind === 'document');
    t = t.replace(/\[(F|P|S|A|W|D)(\d+)\]/g, (token, prefix, number) => {
      if (prefix === 'D' && !hasDocumentSources) return token;
      const id = prefix + number;
      const matches = options.sourceManifest.filter(item => item?.sourceId === id);
      const source = matches.length === 1 ? matches[0] : null;
      if (!source) return protect(`<span class="source-citation-missing" title="${token}">Источник не найден</span>`);
      const name = mdEscapeHtml(source.title || source.path || source.url || id);
      const status = source.inclusionVerified === true ? '' : ' · не проверено';
      return protect(`<button type="button" class="source-citation" data-source-citation="${id}" title="${token}" aria-label="Показать источник ${name}${status}">${name}${status}</button>`);
    });
  }
  t = t
    .replace(/\*\*\*(.+?)\*\*\*/g, '<strong><em>$1</em></strong>')
    .replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')
    .replace(/__(.+?)__/g, '<strong>$1</strong>')
    .replace(/(^|[^*])\*([^*\n]+)\*/g, '$1<em>$2</em>')
    .replace(/(^|[^\p{L}\p{M}\p{N}_])_([^_\n]+)_(?=$|[^\p{L}\p{M}\p{N}_])/gu, '$1<em>$2</em>')
    .replace(/~~(.+?)~~/g, '<del>$1</del>');
  return t.replace(/\u0000IH(\d+)\u0000/g, (_m, i) => protectedHtml[+i])
    .replace(/\u0000IC(\d+)\u0000/g, (_m, i) => `<code class="inline-code">${mdEscapeHtml(code[+i])}</code>`);
}

function highlightCode(code, lang = '') {
  const raw = String(code || '');
  const l = String(lang || '').toLowerCase();
  const kw = {
    js: 'await|async|break|case|catch|class|const|continue|default|else|export|finally|for|from|function|if|import|let|new|null|return|switch|throw|try|typeof|undefined|while|yield',
    javascript: 'await|async|break|case|catch|class|const|continue|default|else|export|finally|for|from|function|if|import|let|new|null|return|switch|throw|try|typeof|undefined|while|yield',
    ts: 'interface|type|implements|public|private|readonly|await|async|class|const|function|if|import|return|throw|try|catch|let|new|null|undefined',
    tsx: 'interface|type|implements|public|private|readonly|await|async|class|const|function|if|import|return|throw|try|catch|let|new|null|undefined',
    py: 'and|as|assert|async|await|break|class|continue|def|elif|else|except|False|finally|for|from|if|import|in|is|lambda|None|not|or|pass|raise|return|True|try|while|with|yield',
    python: 'and|as|assert|async|await|break|class|continue|def|elif|else|except|False|finally|for|from|if|import|in|is|lambda|None|not|or|pass|raise|return|True|try|while|with|yield',
    css: 'align-items|background|border|color|display|flex|font|grid|height|justify-content|margin|padding|position|width',
    sql: 'select|from|where|insert|update|delete|join|left|right|inner|outer|group|order|by|limit|values|create|table|alter|drop',
  };
  if (l === 'html' || l === 'xml') {
    return mdEscapeHtml(raw)
      .replace(/(&lt;\/?)([a-zA-Z0-9:-]+)/g, '$1<span class="tok-tag">$2</span>')
      .replace(/([a-zA-Z:-]+)=(&quot;[^&]*?&quot;)/g, '<span class="tok-attr">$1</span>=<span class="tok-str">$2</span>');
  }
  if (l === 'json') {
    return mdEscapeHtml(raw)
      .replace(/(&quot;[^&]*?&quot;)(\s*:)/g, '<span class="tok-key">$1</span>$2')
      .replace(/:\s*(&quot;[^&]*?&quot;|-?\d+(?:\.\d+)?|true|false|null)/g, ': <span class="tok-lit">$1</span>');
  }
  const pattern = /(\/\/[^\n]*|#[^\n]*|\/\*[\s\S]*?\*\/|'(?:\\.|[^'])*'|"(?:\\.|[^"])*"|`(?:\\.|[^`])*`|\b\d+(?:\.\d+)?\b|\b[A-Za-z_][A-Za-z0-9_]*\b)/g;
  const reKw = kw[l] ? new RegExp(`^(?:${kw[l]})$`, 'i') : null;
  let out = '';
  let last = 0;
  for (const m of raw.matchAll(pattern)) {
    out += mdEscapeHtml(raw.slice(last, m.index));
    const token = m[0];
    let cls = '';
    if (/^\/\/|^#|^\/\*/.test(token)) cls = 'tok-comment';
    else if (/^['"`]/.test(token)) cls = 'tok-str';
    else if (/^\d/.test(token)) cls = 'tok-lit';
    else if (reKw?.test(token)) cls = 'tok-kw';
    out += cls ? `<span class="${cls}">${mdEscapeHtml(token)}</span>` : mdEscapeHtml(token);
    last = m.index + token.length;
  }
  out += mdEscapeHtml(raw.slice(last));
  return out;
}

function fenceMarker(line) {
  const match = String(line || '').match(/^[ \t]*(?:(\\?)([`~]{3,})|((?:\\[`~]){3,}))([^\r\n]*)$/);
  if (!match) return null;
  const marker = (match[3] || match[2]).replace(/\\/g, '');
  if (new Set(marker).size !== 1) return null;
  return {
    escape: match[3] ? 'each' : match[1] ? 'whole' : 'none',
    marker: marker[0],
    length: marker.length,
    suffix: match[4] || '',
  };
}

function fenceOpening(line) {
  const marker = fenceMarker(line);
  return marker ? { ...marker, info: marker.suffix } : null;
}

function isFenceClosing(line, opening) {
  if (!opening) return false;
  const closing = fenceMarker(line);
  return Boolean(closing
    && /^[ \t]*$/.test(closing.suffix)
    && closing.escape === opening.escape
    && closing.marker === opening.marker
    && closing.length >= opening.length);
}

function scanFencedBlocks(raw) {
  const source = String(raw || '');
  const lines = source.split('\n');
  const blocks = [];
  let offset = 0;
  let i = 0;
  while (i < lines.length) {
    const opening = fenceOpening(lines[i].replace(/\r$/, ''));
    if (!opening) {
      offset += lines[i].length + (i < lines.length - 1 ? 1 : 0);
      i += 1;
      continue;
    }
    const start = offset;
    const body = [];
    i += 1;
    offset += lines[i - 1].length + (i < lines.length ? 1 : 0);
    let closed = false;
    while (i < lines.length) {
      if (isFenceClosing(lines[i].replace(/\r$/, ''), opening)) {
        offset += lines[i].length + (i < lines.length - 1 ? 1 : 0);
        i += 1;
        closed = true;
        break;
      }
      body.push(lines[i].replace(/\r$/, ''));
      offset += lines[i].length + (i < lines.length - 1 ? 1 : 0);
      i += 1;
    }
    blocks.push({
      start,
      end: offset,
      lang: String(opening.info).trim() || 'code',
      code: body.join('\n'),
      closed,
    });
  }
  return blocks;
}

function extractFencedBlocks(raw) {
  const source = String(raw || '');
  const blocks = scanFencedBlocks(source);
  if (!blocks.length) return { text: source, blocks: [] };
  const out = [];
  let cursor = 0;
  blocks.forEach((block, index) => {
    out.push(source.slice(cursor, block.start), `\u0000CB${index}\u0000`);
    cursor = block.end;
  });
  out.push(source.slice(cursor));
  return { text: out.join(''), blocks };
}

function renderTable(rows, options = {}) {
  if (rows.length < 2 || !isTableSep(rows[1])) return null;
  const header = splitTableRow(rows[0]);
  const aligns = tableAlignments(rows[1]);
  if (header.length < 2 || header.length !== aligns.length) return null;

  let t = '<div class="md-table-wrap"><table><thead><tr>';
  t += header.map((c, i) => `<th style="text-align:${aligns[i] || 'left'}">${renderInlineMarkdown(c, options)}</th>`).join('');
  t += '</tr></thead><tbody>';
  if (rows.slice(2).some((r) => r.trim() && splitTableRow(r).length > header.length)) return null;
  rows.slice(2).forEach((r) => {
    if (!r.trim()) return;
    const cells = splitTableRow(r);
    t += '<tr>';
    for (let i = 0; i < header.length; i += 1) {
      t += `<td style="text-align:${aligns[i] || 'left'}">${renderInlineMarkdown(cells[i] || '', options)}</td>`;
    }
    t += '</tr>';
  });
  t += '</tbody></table></div>';
  return t;
}

function codeStateLabel(state) {
  return ({ streaming: 'Генерация', stopped: 'Остановлено', incomplete: 'Неполный ответ', error: 'Ошибка', complete: 'Готово' })[state] || 'Готово';
}

function renderCodeBlock(block, opts) {
  const requestedState = ['streaming', 'stopped', 'incomplete', 'error', 'complete'].includes(opts.codeState) ? opts.codeState : (block.closed ? 'complete' : 'incomplete');
  const state = !block.closed && requestedState === 'complete' ? 'incomplete' : (block.closed && requestedState === 'streaming' ? 'complete' : requestedState);
  const fileM = block.closed && opts.allowFileArtifacts ? block.lang.match(/^file\s+name="([^"]+)"(?:\s+type="([^"]*)")?/i) : null;
  if (fileM) {
    const fname = fileM[1];
    const ftype = fileM[2] || 'text/plain';
    const fid = _aiFileBlockCtr++;
    _aiFileBlocks.set(fid, { name: fname, type: ftype, content: block.code });
    const preview = block.code.slice(0, 300);
    const sz = block.code.length;
    const szStr = sz < 1024 ? `${sz}B` : sz < 1048576 ? `${(sz / 1024).toFixed(1)}KB` : `${(sz / 1048576).toFixed(1)}MB`;
    return `<div class="ai-file-card"><div class="ai-file-head"><span class="ai-file-icon" aria-hidden="true">□</span><div class="ai-file-info"><div class="ai-file-name">${mdEscapeHtml(fname)}</div><div class="ai-file-meta">${mdEscapeHtml(ftype)} · ${szStr}</div></div><button class="btn btn-secondary btn-sm" type="button" data-download-file="${fid}">Скачать</button></div>${preview ? `<pre class="ai-file-preview">${mdEscapeHtml(preview)}${block.code.length > 300 ? '…' : ''}</pre>` : ''}</div>`;
  }
  return `<div class="code-block" data-code-lang="${mdEscapeHtml(block.lang)}" data-code-state="${state}"><div class="code-bar"><span class="code-language">${mdEscapeHtml(block.lang)}</span><span class="code-status" aria-label="Статус блока кода: ${codeStateLabel(state)}">${codeStateLabel(state)}</span><button class="code-copy" type="button" data-copy-code>Копировать</button></div><pre><code>${highlightCode(block.code, block.lang)}</code></pre></div>`;
}

function isEscapedAt(text, index) {
  let slashes = 0;
  for (let i = index - 1; i >= 0 && text[i] === '\\'; i -= 1) slashes += 1;
  return slashes % 2 === 1;
}

function maskStreamingStableCode(text) {
  const source = String(text || '');
  const masked = source.split('');
  const maskRange = (start, end) => {
    for (let i = start; i < end; i += 1) {
      if (masked[i] !== '\n' && masked[i] !== '\r') masked[i] = ' ';
    }
  };

  scanFencedBlocks(source).forEach((block) => maskRange(block.start, block.end));
  for (const match of source.matchAll(/`[^`\n\r]+`/g)) {
    if (!isEscapedAt(source, match.index)) maskRange(match.index, match.index + match[0].length);
  }
  return masked.join('');
}

function lastUnclosedTokenStart(text, token) {
  const positions = [];
  let pos = 0;
  while (pos < text.length) {
    const found = text.indexOf(token, pos);
    if (found < 0) break;
    if (!isEscapedAt(text, found)) positions.push(found);
    pos = found + token.length;
  }
  return positions.length % 2 === 1 ? positions.at(-1) : -1;
}

function isEmphasisWordChar(value) {
  return /[A-Za-z0-9\u0400-\u04ff]/.test(value || '');
}

function lastUnclosedSingleEmphasisStart(text, token) {
  const positions = [];
  for (let i = 0; i < text.length; i += 1) {
    if (text[i] !== token || isEscapedAt(text, i)) continue;
    if (text[i - 1] === token || text[i + 1] === token) continue;
    if (token === '_' && isEmphasisWordChar(text[i - 1]) && isEmphasisWordChar(text[i + 1])) continue;
    if (token === '*' && (i === 0 || text[i - 1] === '\n') && /\s/.test(text[i + 1] || '')) continue;
    if (/\s/.test(text[i + 1] || '')) continue;
    positions.push(i);
  }
  return positions.length % 2 === 1 ? positions.at(-1) : -1;
}

function lineSpans(text) {
  const spans = [];
  let start = 0;
  for (let i = 0; i <= text.length; i += 1) {
    if (i === text.length || text[i] === '\n') {
      const end = i > start && text[i - 1] === '\r' ? i - 1 : i;
      spans.push({ start, end, text: text.slice(start, end) });
      start = i + 1;
    }
  }
  return spans;
}

function findStreamingTableTailStart(text) {
  const spans = lineSpans(text);
  let i = spans.length - 1;
  while (i >= 0 && !spans[i].text.trim()) i -= 1;
  if (i < 0 || !looksLikeTableLine(spans[i].text)) return -1;
  while (i > 0 && looksLikeTableLine(spans[i - 1].text)) i -= 1;
  const rows = spans.slice(i).map((span) => span.text).filter((line) => line.trim());
  return renderTable(rows) ? -1 : spans[i].start;
}

function findUnfinishedLinkStart(text) {
  const paragraphStart = Math.max(text.lastIndexOf('\n\n'), text.lastIndexOf('\r\n\r\n')) + 2;
  const tail = text.slice(Math.max(0, paragraphStart));
  const candidates = [];
  for (const marker of ['![', '[']) {
    let offset = 0;
    while (offset < tail.length) {
      const found = tail.indexOf(marker, offset);
      if (found < 0) break;
      const absolute = Math.max(0, paragraphStart) + found;
      if (marker === '[' && text[absolute - 1] === '!') {
        offset = found + marker.length;
        continue;
      }
      if (!isEscapedAt(text, absolute)) candidates.push(absolute);
      offset = found + marker.length;
    }
  }
  candidates.sort((a, b) => a - b);
  for (let i = candidates.length - 1; i >= 0; i -= 1) {
    const start = candidates[i];
    const suffix = text.slice(start);
    if (!/\]\(/.test(suffix)) continue;
    if (!/^!?\[[^\]\n]*\]\([^)\s]+?\)/.test(suffix)) return start;
  }
  return -1;
}

function findStreamingTailStart(raw) {
  const text = maskStreamingStableCode(raw);
  const starts = [
    findStreamingTableTailStart(text),
    lastUnclosedTokenStart(text, '**'),
    lastUnclosedTokenStart(text, '~~'),
    lastUnclosedSingleEmphasisStart(text, '*'),
    lastUnclosedSingleEmphasisStart(text, '_'),
    findUnfinishedLinkStart(text),
  ].filter((index) => index >= 0);
  return starts.length ? Math.min(...starts) : -1;
}

function renderPlainStreamingTail(text) {
  const body = mdEscapeHtml(text).replace(/\r?\n/g, '<br>');
  return body ? `<p data-stream-plain-tail="1">${body}</p>` : '';
}

function renderMarkdown(raw, options = {}) {
  const opts = { allowFileArtifacts: false, codeState: 'complete', ...(options || {}) };
  const { blocks, text } = extractFencedBlocks(raw);
  const lines = text.split(/\r?\n/);
  const out = [];
  let para = [];
  let list = null;
  let orderedListContinuation = null;
  let tableAcc = [];

  const flushPara = () => {
    if (!para.length) return;
    const html = para.join('<br>');
    out.push(html.includes('message-image-preview') ? `<p class="message-image-grid" role="list">${html}</p>` : `<p>${html}</p>`);
    para = [];
  };
  const closeList = () => {
    if (!list) return;
    out.push(`</${list.type}>`);
    list = null;
  };
  const flushTable = () => {
    if (!tableAcc.length) return;
    const rows = tableAcc;
    tableAcc = [];
    const table = renderTable(rows, opts);
    if (table) {
      out.push(table);
      return;
    }
    rows.forEach((r) => para.push(renderInlineMarkdown(r, opts)));
  };

  for (const line of lines) {
    const tr = line.trim();
    const cb = tr.match(/^\u0000CB(\d+)\u0000$/);
    if (cb) {
      flushTable();
      flushPara();
      orderedListContinuation = null;
      closeList();
      out.push(tr);
      continue;
    }
    if (looksLikeTableLine(line)) {
      flushPara();
      orderedListContinuation = null;
      closeList();
      tableAcc.push(line);
      continue;
    }
    flushTable();
    if (!tr) {
      flushPara();
      orderedListContinuation = null;
      closeList();
      continue;
    }
    if (/^[-*_]{3,}$/.test(tr)) {
      flushPara();
      orderedListContinuation = null;
      closeList();
      out.push('<hr>');
      continue;
    }
    let m;
    if ((m = line.match(/^(#{1,6})\s+(.+)$/))) {
      flushPara();
      orderedListContinuation = null;
      closeList();
      out.push(`<h${m[1].length}>${renderInlineMarkdown(m[2], opts)}</h${m[1].length}>`);
      continue;
    }
    if ((m = line.match(/^>\s?(.*)$/))) {
      flushPara();
      orderedListContinuation = null;
      closeList();
      out.push(`<blockquote>${renderInlineMarkdown(m[1], opts)}</blockquote>`);
      continue;
    }
    if ((m = line.match(/^\s*[-*+]\s+(.+)$/))) {
      flushPara();
      if (!list || list.type !== 'ul') {
        orderedListContinuation = list?.type === 'ol' && list.start === 1 ? list.next : null;
        closeList();
        out.push('<ul>');
        list = { type: 'ul' };
      }
      out.push(`<li>${renderInlineMarkdown(m[1], opts)}</li>`);
      continue;
    }
    if ((m = line.match(/^\s*(\d+)[.)]\s+(.+)$/))) {
      flushPara();
      const requestedStart = Number(m[1]);
      const continuationStart = list?.type === 'ul' && requestedStart === 1 ? orderedListContinuation : null;
      orderedListContinuation = null;
      if (!list || list.type !== 'ol') {
        closeList();
        const start = continuationStart || requestedStart;
        out.push(start === 1 ? '<ol>' : `<ol start="${start}">`);
        list = { type: 'ol', start, next: start };
      }
      out.push(`<li>${renderInlineMarkdown(m[2], opts)}</li>`);
      list.next += 1;
      continue;
    }
    orderedListContinuation = null;
    closeList();
    para.push(renderInlineMarkdown(line, opts));
  }

  flushTable();
  flushPara();
  closeList();
  const html = out.join('\n');
  return html.replace(/\u0000CB(\d+)\u0000/g, (_m, i) => renderCodeBlock(blocks[+i], opts));
}

function renderStreamingMarkdown(raw, options = {}) {
  const text = String(raw || '');
  const opts = { ...(options || {}), codeState: 'streaming' };
  const tailStart = findStreamingTailStart(text);
  if (tailStart < 0) return renderMarkdown(text, opts);
  const stable = text.slice(0, tailStart);
  const tail = text.slice(tailStart);
  const stableHtml = stable.trim() ? renderMarkdown(stable, opts) : '';
  const tailHtml = renderPlainStreamingTail(tail);
  return [stableHtml, tailHtml].filter(Boolean).join('\n');
}

(function exposeMarkdown(global) {
  const ns = global.LocalChatAI = global.LocalChatAI || {};
  ns.markdown = Object.freeze({ renderMarkdown, renderStreamingMarkdown, renderInlineMarkdown, parseTableRow, isTableSep, safeUrl, highlightCode });
})(typeof window !== 'undefined' ? window : globalThis);
