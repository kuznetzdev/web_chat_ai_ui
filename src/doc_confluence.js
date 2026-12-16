'use strict';

(function initDocConfluence(global) {
  const ns = global.LocalChatAI = global.LocalChatAI || {};
  const MIB = 1024 * 1024;
  const MAX_ARCHIVE_BYTES = 100 * MIB;
  const utf8 = new TextDecoder('utf-8', { fatal: true });
  const CRC_TABLE = Uint32Array.from({ length: 256 }, (_, value) => {
    for (let bit = 0; bit < 8; bit++) value = (value >>> 1) ^ ((value & 1) ? 0xedb88320 : 0);
    return value;
  });
  const VOID_TAGS = new Set('area base br col embed hr img input link meta param source track wbr'.split(' '));
  const HIDDEN_TAGS = new Set('nav footer aside template svg math object canvas form'.split(' '));
  const RAW_TAGS = new Set('script style iframe noscript xmp textarea'.split(' '));
  const BLOCK_TAGS = new Set('address article blockquote div dl dt dd figure figcaption header main section table tr ul ol p li td th br hr'.split(' '));
  const HIDDEN_CLASSES = new Set(['toc-macro', 'toc', 'toc-indentation', 'toc-container', 'breadcrumbs', 'breadcrumb', 'navigation', 'page-metadata', 'page-metadata-modification-info', 'page-footer']);

  function archiveEntries(bytes, view) {
    const u16 = offset => view.getUint16(offset, true);
    const u32 = offset => view.getUint32(offset, true);
    const invalid = () => new Error('Поврежден ZIP-архив Confluence.');
    let end = bytes.length - 22;
    const firstPossibleEnd = Math.max(0, end - 0xffff);
    while (end >= firstPossibleEnd && (u32(end) !== 0x06054b50 || end + 22 + u16(end + 20) !== bytes.length)) end--;
    if (end < firstPossibleEnd) throw invalid();
    const count = u16(end + 10);
    if (u16(end + 4) || u16(end + 6) || u16(end + 8) !== count) throw invalid();
    if (count > 10000) throw new Error('В ZIP-архиве Confluence больше 10 000 записей.');
    const start = u32(end + 16);
    if (start + u32(end + 12) !== end) throw invalid();
    const entries = [];
    const paths = new Set();
    let htmlSize = 0;
    let offset = start;
    for (let index = 0; index < count; index++) {
      if (offset + 46 > end || u32(offset) !== 0x02014b50 || u16(offset + 34)) throw invalid();
      const nameStart = offset + 46;
      const nameEnd = nameStart + u16(offset + 28);
      const next = nameEnd + u16(offset + 30) + u16(offset + 32);
      if (next > end) throw invalid();
      const rawName = bytes.subarray(nameStart, nameEnd);
      const path = utf8.decode(rawName).replace(/\\/g, '/');
      const components = path.replace(/\/$/, '').split('/');
      if (/[\x00-\x1f\x7f:]/.test(path) || components.some(part => !part || part === '.' || part === '..')) {
        throw new Error('ZIP-архив Confluence содержит недопустимый путь.');
      }
      const key = components.join('/').normalize('NFC').toLowerCase();
      if (paths.has(key)) throw new Error('ZIP-архив Confluence содержит повторяющиеся пути.');
      paths.add(key);

      const central = offset;
      offset = next;
      if (path.endsWith('/') || !/\.html?$/i.test(path) || /(?:^|\/)index\.html?$/i.test(path) ||
          /(?:^|\/)(?:attachments|download|__macosx)(?:\/|$)/i.test(path)) continue;

      const flags = u16(central + 8);
      const method = u16(central + 10);
      const compressed = u32(central + 20);
      const size = u32(central + 24);
      const local = u32(central + 42);
      if (flags & ~0x080e || (method !== 0 && method !== 8)) {
        throw new Error('Страницы Confluence должны использовать ZIP Store или Deflate без шифрования.');
      }
      if (size > 2 * MIB) throw new Error('HTML-страница Confluence превышает лимит 2 МиБ.');
      if (size > Math.max(64 * 1024, compressed * 250)) throw new Error('Превышена допустимая степень сжатия HTML-страницы.');
      htmlSize += size;
      if (htmlSize > 16 * MIB || entries.length >= 1000) {
        throw new Error('Экспорт Confluence превышает лимит 1000 HTML-страниц или 16 МиБ HTML после распаковки.');
      }
      if (local + 30 > start || u32(local) !== 0x04034b50 || u16(local + 6) !== flags || u16(local + 8) !== method) throw invalid();
      const localNameEnd = local + 30 + u16(local + 26);
      const dataStart = localNameEnd + u16(local + 28);
      const dataEnd = dataStart + compressed;
      if (dataEnd > start || rawName.length !== localNameEnd - local - 30 ||
          !rawName.every((byte, i) => byte === bytes[local + 30 + i])) throw invalid();
      entries.push({ path, method, size, checksum: u32(central + 16), data: bytes.subarray(dataStart, dataEnd) });
    }
    if (offset !== end) throw invalid();
    return entries;
  }

  async function readHtml({ method, size, data, checksum }) {
    const mismatch = () => new Error('Размер HTML-страницы не совпадает с размером после распаковки ZIP.');
    let plain = data;
    if (method === 8) {
      if (typeof global.DecompressionStream !== 'function') throw new Error('Браузер не поддерживает распаковку ZIP Deflate.');
      const reader = new Blob([data]).stream().pipeThrough(new DecompressionStream('deflate-raw')).getReader();
      plain = new Uint8Array(size);
      let offset = 0;
      try {
        while (true) {
          const { value, done } = await reader.read();
          if (done) break;
          if (offset + value.length > size) {
            await reader.cancel();
            throw mismatch();
          }
          plain.set(value, offset);
          offset += value.length;
        }
      } finally {
        reader.releaseLock();
      }
      if (offset !== size) throw mismatch();
    }
    if (plain.length !== size) throw mismatch();
    let crc = -1;
    for (const byte of plain) crc = (crc >>> 8) ^ CRC_TABLE[(crc ^ byte) & 255];
    if ((~crc >>> 0) !== checksum) throw new Error('Контрольная сумма HTML-страницы в ZIP не совпадает.');
    return utf8.decode(plain);
  }

  function escapeText(text) {
    return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  }

  function decodeText(text) {
    const named = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', ndash: '–', mdash: '—', hellip: '…', laquo: '«', raquo: '»' };
    return text.replace(/&(#x[\da-f]+|#\d+|[a-z]+);/gi, (entity, value) => {
      if (value[0] !== '#') return Object.hasOwn(named, value) ? named[value] : entity;
      const code = /^#x/i.test(value) ? Number.parseInt(value.slice(2), 16) : Number(value.slice(1));
      return code > 0 && code <= 0x10ffff && !(code >= 0xd800 && code <= 0xdfff) ? String.fromCodePoint(code) : '�';
    });
  }

  function parsePage(html, path) {
    // Export markup is read as tokens in the worker. Only text and a fixed set of
    // synthetic block tags are passed to the sectionizer. No DOM or URLs are used.
    const token = /<!--[\s\S]*?(?:-->|$)|<\/?([a-z][\w:-]*)(?=[\s/>])((?:[^<>"']|"[^"]*"|'[^']*')*)>|<![^>]*>|[^<]+|</gi;
    const attributes = /([^\s=/'"<>]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+)))?/g;
    const stack = [];
    const blocks = [];
    let pageTitle = '';
    let browserTitle = '';
    let body = '';
    let block = 'p';
    let recognized = false;
    const flush = () => {
      if (body.trim()) blocks.push(`<${block}>${escapeText(body)}</${block}>`);
      body = '';
    };
    let match;
    while ((match = token.exec(html))) {
      const [, name, attr] = match;
      const parent = stack.at(-1);
      if (!name) {
        if (match[0].startsWith('<!') || parent?.hidden) continue;
        const text = decodeText(match[0]);
        if (parent?.title === 'page') pageTitle += text;
        if (parent?.title === 'browser') browserTitle += text;
        if (parent?.content) body += text;
        continue;
      }
      const tag = name.toLowerCase();
      if (match[0].startsWith('</')) {
        const index = stack.findLastIndex(frame => frame.tag === tag);
        if (index === -1) continue;
        if (parent.content && !parent.hidden && (BLOCK_TAGS.has(tag) || block === tag || !stack[index - 1]?.content)) {
          flush();
          if (block === tag) block = 'p';
        }
        stack.length = index;
        continue;
      }
      if (RAW_TAGS.has(tag)) {
        const end = new RegExp(`</${tag}\\s*>`, 'gi');
        end.lastIndex = token.lastIndex;
        token.lastIndex = end.exec(html) ? end.lastIndex : html.length;
        continue;
      }
      const attrs = Object.create(null);
      for (const [, key, quoted, single, raw] of attr.matchAll(attributes)) {
        attrs[key.toLowerCase()] = quoted ?? single ?? raw ?? '';
      }
      const classes = decodeText(attrs.class || '').toLowerCase().split(/\s+/);
      const hidden = parent?.hidden || HIDDEN_TAGS.has(tag) || classes.some(name => HIDDEN_CLASSES.has(name)) || Object.hasOwn(attrs, 'hidden');
      const isRoot = !hidden && (classes.includes('wiki-content') || classes.includes('ak-renderer-document'));
      const content = !hidden && (isRoot || parent?.content);
      recognized ||= isRoot;
      const title = attrs.id === 'title-text' || attrs.id === 'title-heading' ? 'page' : tag === 'title' ? 'browser' : parent?.title;
      const significant = /^h[1-6]$/.test(tag) || tag === 'pre';
      if (content && tag === 'br') {
        body += block === 'pre' ? '\n' : ' ';
      } else if (content && block !== 'pre' && (significant || BLOCK_TAGS.has(tag))) {
        flush();
        block = significant ? tag : 'p';
      }
      if (!VOID_TAGS.has(tag)) {
        if (stack.length === 256) throw new Error('HTML-страница Confluence содержит слишком глубокую вложенность.');
        stack.push({ tag, hidden, content, title });
      }
    }
    flush();
    if (!recognized || !blocks.length) return null;
    const title = (pageTitle.trim() || browserTitle.replace(/^.*?\s+:\s+/, '').trim() || path.split('/').at(-1))
      .replace(/\s+/g, ' ').trim();
    return { title, html: blocks.join('\n'), path };
  }

  async function extractPages(archive, progress) {
    if (archive.size > MAX_ARCHIVE_BYTES) throw new Error('ZIP-архив Confluence превышает лимит 100 МиБ.');
    const bytes = new Uint8Array(await archive.arrayBuffer());
    const entries = archiveEntries(bytes, new DataView(bytes.buffer));
    const pages = [];
    progress(0, entries.length);
    for (const [index, entry] of entries.entries()) {
      let html;
      try {
        html = await readHtml(entry);
      } catch (error) {
        throw new Error(`Не удалось прочитать HTML из ZIP: ${error.message}`, { cause: error });
      }
      const page = parsePage(html, entry.path);
      if (page) pages.push(page);
      progress(index + 1, entries.length);
    }
    if (!pages.length) throw new Error('Архив не содержит страниц HTML-экспорта Confluence с извлекаемым текстом.');
    return { pages, candidateCount: entries.length };
  }

  ns.docConfluence = Object.freeze({ extractPages });
})(globalThis);
