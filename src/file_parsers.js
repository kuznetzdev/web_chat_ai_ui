(function initFileParsers(global) {
  'use strict';

  const ns = global.LocalChatAI = global.LocalChatAI || {};
  const constants = ns.constants || {};

  const TEXT_EXTENSIONS = new Set([...(constants.SUPPORTED_TEXT_EXTENSIONS || []), ...(constants.SUPPORTED_CODE_EXTENSIONS || [])]);
  const CODE_FILENAMES = new Set(constants.SUPPORTED_CODE_FILENAMES || []);
  const OFFICE_EXTENSIONS = new Set(constants.SUPPORTED_OFFICE_EXTENSIONS || []);
  const BINARY_EXTENSIONS = new Set(constants.SUPPORTED_BINARY_DOC_EXTENSIONS || []);
  const IMAGE_EXTENSIONS = new Set(['.png', '.jpg', '.jpeg', '.webp', '.bmp', '.gif', '.tif', '.tiff', '.heic', '.heif']);
  const MAX_FILE_CHARS = constants.MAX_FILE_CHARS || 160000;
  const MAX_TOTAL_FILE_CHARS = constants.MAX_TOTAL_FILE_CHARS || 520000;

  function fileBaseName(name) {
    const normalized = String(name || '').replace(/\\/g, '/');
    return normalized.split('/').pop().toLowerCase();
  }

  function isCodeFileName(name) {
    const base = fileBaseName(name);
    return CODE_FILENAMES.has(base) || base.startsWith('dockerfile.') || base.startsWith('makefile.');
  }

  function extensionOf(name) {
    const lower = fileBaseName(name);
    if (lower === 'dockerfile') return '.dockerfile';
    if (lower === 'makefile') return '.makefile';
    const dot = lower.lastIndexOf('.');
    return dot >= 0 ? lower.slice(dot) : '';
  }

  function isSupportedFileName(name) {
    const ext = extensionOf(name);
    return isTextLikeFileName(name) || OFFICE_EXTENSIONS.has(ext) || BINARY_EXTENSIONS.has(ext) || IMAGE_EXTENSIONS.has(ext);
  }

  function isTextLikeFileName(name) {
    const ext = extensionOf(name);
    return TEXT_EXTENSIONS.has(ext) || isCodeFileName(name);
  }

  function isImageLikeFileName(name) {
    return IMAGE_EXTENSIONS.has(extensionOf(name));
  }

  function isImageLikeFile(file) {
    const type = String(file?.type || '').toLowerCase();
    return type.startsWith('image/') || isImageLikeFileName(file?.name);
  }

  function trimTextByLimits(text, currentTotalChars, maxFileChars = MAX_FILE_CHARS, maxTotalChars = MAX_TOTAL_FILE_CHARS) {
    const remaining = Math.max(0, maxTotalChars - (Number(currentTotalChars) || 0));
    const limit = Math.min(maxFileChars, remaining);
    if (limit <= 0) {
      return { text: '', truncated: true, warning: 'Достигнут общий лимит текста файлов. В payload попадёт metadata.' };
    }
    const source = String(text || '');
    if (source.length > limit) {
      return { text: source.slice(0, limit), truncated: true, warning: `Текст обрезан до ${limit.toLocaleString()} символов.` };
    }
    return { text: source, truncated: false, warning: '' };
  }

  function prettyJson(text) {
    try {
      return { text: JSON.stringify(JSON.parse(text), null, 2), warning: '' };
    } catch (error) {
      return { text: String(text || ''), warning: `JSON невалиден, загружен как plain text: ${error.message || error}` };
    }
  }

  function htmlToSafeText(text) {
    return String(text || '')
      .replace(/<script[\s\S]*?<\/script>/gi, ' ')
      .replace(/<style[\s\S]*?<\/style>/gi, ' ')
      .replace(/<[^>]+>/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  }

  function normalizeExtractedText(text) {
    return String(text || '')
      .replace(/\r\n?/g, '\n')
      .replace(/[ \t\f\v]+/g, ' ')
      .replace(/ *\n+ */g, '\n')
      .replace(/\n{3,}/g, '\n\n')
      .trim();
  }

  function decodeBytes(bytes, encoding = 'utf-8') {
    const Decoder = global.TextDecoder;
    if (typeof Decoder === 'function') {
      return new Decoder(encoding, { fatal: false }).decode(bytes);
    }
    let text = '';
    for (const byte of bytes) text += String.fromCharCode(byte);
    return text;
  }

  function safeFromCodePoint(code, fallback = '') {
    return Number.isFinite(code) && code >= 0 && code <= 0x10FFFF ? String.fromCodePoint(code) : fallback;
  }

  function decodeXmlEntities(text) {
    const named = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
    return String(text || '').replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (match, entity) => {
      const key = String(entity || '').toLowerCase();
      if (Object.prototype.hasOwnProperty.call(named, key)) return named[key];
      if (key.startsWith('#x')) {
        const code = Number.parseInt(key.slice(2), 16);
        return safeFromCodePoint(code, match);
      }
      if (key.startsWith('#')) {
        const code = Number.parseInt(key.slice(1), 10);
        return safeFromCodePoint(code, match);
      }
      return match;
    });
  }

  function xmlPlainText(xml) {
    const prepared = String(xml || '')
      .replace(/<\?xml[\s\S]*?\?>/gi, ' ')
      .replace(/<[^>]*:?tab\b[^>]*\/?>/gi, '\t')
      .replace(/<[^>]*:?br\b[^>]*\/?>/gi, '\n')
      .replace(/<\/(?:[\w.-]+:)?(?:p|tr|row|paragraph)>/gi, '\n')
      .replace(/<\/(?:[\w.-]+:)?(?:tc|c)>/gi, '\t')
      .replace(/<[^>]+>/g, ' ');
    return normalizeExtractedText(decodeXmlEntities(prepared));
  }

  function xmlTextNodes(xml) {
    const parts = [];
    const re = /<(?:[\w.-]+:)?t\b[^>]*>([\s\S]*?)<\/(?:[\w.-]+:)?t>/gi;
    let match;
    while ((match = re.exec(String(xml || '')))) {
      parts.push(decodeXmlEntities(match[1]));
    }
    return normalizeExtractedText(parts.length ? parts.join(' ') : xmlPlainText(xml));
  }

  function xmlAttributes(tag) {
    const attrs = {};
    const re = /([\w:.-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
    let match;
    while ((match = re.exec(String(tag || '')))) {
      attrs[match[1]] = decodeXmlEntities(match[2] ?? match[3] ?? '');
    }
    return attrs;
  }

  function u16(view, offset) {
    return offset + 2 <= view.byteLength ? view.getUint16(offset, true) : 0;
  }

  function u32(view, offset) {
    return offset + 4 <= view.byteLength ? view.getUint32(offset, true) : 0;
  }

  async function inflateZipEntry(bytes, warnings, name) {
    if (
      typeof global.DecompressionStream !== 'function' ||
      typeof global.Blob !== 'function' ||
      typeof global.Response !== 'function'
    ) {
      warnings.push(`${name}: deflate compression is not available in this browser session.`);
      return null;
    }
    try {
      const stream = new global.Blob([bytes]).stream().pipeThrough(new global.DecompressionStream('deflate-raw'));
      return new Uint8Array(await new global.Response(stream).arrayBuffer());
    } catch (error) {
      warnings.push(`${name}: deflate decompression failed: ${error.message || error}`);
      return null;
    }
  }

  async function readZipEntry(bytes, view, localOffset, method, compressedSize, name, warnings) {
    if (localOffset + 30 > bytes.length || u32(view, localOffset) !== 0x04034b50) {
      warnings.push(`${name}: invalid ZIP local header.`);
      return null;
    }
    const nameLength = u16(view, localOffset + 26);
    const extraLength = u16(view, localOffset + 28);
    const dataStart = localOffset + 30 + nameLength + extraLength;
    const dataEnd = dataStart + compressedSize;
    if (dataStart > bytes.length || dataEnd > bytes.length) {
      warnings.push(`${name}: ZIP entry is truncated.`);
      return null;
    }
    const compressed = bytes.slice(dataStart, dataEnd);
    if (method === 0) return compressed;
    if (method === 8) return inflateZipEntry(compressed, warnings, name);
    warnings.push(`${name}: unsupported ZIP compression method ${method}.`);
    return null;
  }

  function findEndOfCentralDirectory(bytes, view) {
    const minOffset = Math.max(0, bytes.length - 0xffff - 22);
    for (let offset = bytes.length - 22; offset >= minOffset; offset -= 1) {
      if (u32(view, offset) === 0x06054b50) return offset;
    }
    return -1;
  }

  async function readZipEntries(buffer) {
    const bytes = new Uint8Array(buffer || new ArrayBuffer(0));
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const entries = new Map();
    const warnings = [];
    const eocdOffset = findEndOfCentralDirectory(bytes, view);
    if (eocdOffset >= 0) {
      const entryCount = u16(view, eocdOffset + 10);
      let offset = u32(view, eocdOffset + 16);
      for (let index = 0; index < entryCount && offset + 46 <= bytes.length; index += 1) {
        if (u32(view, offset) !== 0x02014b50) break;
        const flags = u16(view, offset + 8);
        const method = u16(view, offset + 10);
        const compressedSize = u32(view, offset + 20);
        const nameLength = u16(view, offset + 28);
        const extraLength = u16(view, offset + 30);
        const commentLength = u16(view, offset + 32);
        const localOffset = u32(view, offset + 42);
        const nameBytes = bytes.slice(offset + 46, offset + 46 + nameLength);
        const name = decodeBytes(nameBytes, flags & 0x0800 ? 'utf-8' : 'utf-8').replace(/\\/g, '/').toLowerCase();
        const entry = await readZipEntry(bytes, view, localOffset, method, compressedSize, name, warnings);
        if (entry && !name.endsWith('/')) entries.set(name, entry);
        offset += 46 + nameLength + extraLength + commentLength;
      }
      return { entries, warnings };
    }

    let offset = 0;
    while (offset + 30 <= bytes.length) {
      if (u32(view, offset) !== 0x04034b50) break;
      const flags = u16(view, offset + 6);
      const method = u16(view, offset + 8);
      const compressedSize = u32(view, offset + 18);
      const nameLength = u16(view, offset + 26);
      const extraLength = u16(view, offset + 28);
      const nameStart = offset + 30;
      const dataStart = nameStart + nameLength + extraLength;
      if (flags & 0x0008) {
        warnings.push('ZIP data descriptor entries require a central directory.');
        break;
      }
      const name = decodeBytes(bytes.slice(nameStart, nameStart + nameLength), flags & 0x0800 ? 'utf-8' : 'utf-8')
        .replace(/\\/g, '/')
        .toLowerCase();
      const entry = await readZipEntry(bytes, view, offset, method, compressedSize, name, warnings);
      if (entry && !name.endsWith('/')) entries.set(name, entry);
      offset = dataStart + compressedSize;
    }
    return { entries, warnings };
  }

  function isReadableCodePoint(code) {
    return code === 9 || code === 10 || code === 13 || (code >= 32 && code <= 126) || code >= 160;
  }

  function extractAsciiStrings(bytes) {
    const out = [];
    let current = '';
    for (const byte of bytes) {
      if (byte === 9 || byte === 10 || byte === 13 || (byte >= 32 && byte <= 126)) {
        current += String.fromCharCode(byte);
      } else {
        if (normalizeExtractedText(current).length >= 4) out.push(current);
        current = '';
      }
    }
    if (normalizeExtractedText(current).length >= 4) out.push(current);
    return out;
  }

  function extractUtf16LeStrings(bytes) {
    const out = [];
    let current = '';
    for (let index = 0; index + 1 < bytes.length; index += 2) {
      const code = bytes[index] | (bytes[index + 1] << 8);
      if (isReadableCodePoint(code)) {
        current += String.fromCharCode(code);
      } else {
        if (normalizeExtractedText(current).length >= 4) out.push(current);
        current = '';
      }
    }
    if (normalizeExtractedText(current).length >= 4) out.push(current);
    return out;
  }

  function binaryDocBestEffort(buffer, label = 'DOC') {
    const bytes = new Uint8Array(buffer || new ArrayBuffer(0));
    const seen = new Set();
    const parts = [];
    for (const part of [...extractAsciiStrings(bytes), ...extractUtf16LeStrings(bytes)]) {
      const cleanedPart = normalizeExtractedText(part);
      const key = cleanedPart.toLowerCase();
      if (cleanedPart && !seen.has(key)) {
        seen.add(key);
        parts.push(cleanedPart);
      }
    }
    return {
      text: parts.join('\n'),
      extractor: `${String(label || 'doc').toLowerCase()}-best-effort`,
      warning: `${label} parsed with best-effort string extraction. Formatting and formulas may be incomplete.`
    };
  }

  async function parseDocxOoxml(file) {
    const { entries, warnings } = await readZipEntries(await file.arrayBuffer());
    const names = [
      'word/document.xml',
      ...Array.from(entries.keys()).filter((name) => /^word\/header\d+\.xml$/.test(name)).sort(),
      ...Array.from(entries.keys()).filter((name) => /^word\/footer\d+\.xml$/.test(name)).sort(),
      'word/footnotes.xml',
      'word/endnotes.xml',
      'word/comments.xml',
    ];
    const parts = [];
    const seen = new Set();
    for (const name of names) {
      if (seen.has(name) || !entries.has(name)) continue;
      seen.add(name);
      const text = xmlPlainText(decodeBytes(entries.get(name)));
      if (text) parts.push(text);
    }
    return {
      text: normalizeExtractedText(parts.join('\n\n')),
      extractor: 'docx-ooxml',
      warning: warnings.join(' ')
    };
  }

  function parseSharedStrings(xml) {
    const strings = [];
    const re = /<si\b[^>]*>([\s\S]*?)<\/si>/gi;
    let match;
    while ((match = re.exec(String(xml || '')))) {
      strings.push(xmlTextNodes(match[1]));
    }
    return strings;
  }

  function parseWorkbookSheetNames(xml) {
    const names = [];
    const re = /<sheet\b([^>]*)\/?>/gi;
    let match;
    while ((match = re.exec(String(xml || '')))) {
      const attrs = xmlAttributes(match[1]);
      if (attrs.name) names.push(attrs.name);
    }
    return names;
  }

  function parseWorksheetRows(xml, sharedStrings) {
    const rows = [];
    const rowRe = /<row\b[^>]*>([\s\S]*?)<\/row>/gi;
    let rowMatch;
    while ((rowMatch = rowRe.exec(String(xml || '')))) {
      const row = [];
      const cellRe = /<c\b([^>]*)>([\s\S]*?)<\/c>/gi;
      let cellMatch;
      while ((cellMatch = cellRe.exec(rowMatch[1]))) {
        const attrs = xmlAttributes(cellMatch[1]);
        const body = cellMatch[2];
        const valueMatch = /<v\b[^>]*>([\s\S]*?)<\/v>/i.exec(body);
        const rawValue = valueMatch ? decodeXmlEntities(valueMatch[1]) : '';
        if (attrs.t === 's') {
          row.push(sharedStrings[Number.parseInt(rawValue, 10)] || '');
        } else if (attrs.t === 'inlineStr') {
          row.push(xmlTextNodes(body));
        } else {
          row.push(normalizeExtractedText(rawValue));
        }
      }
      rows.push(row);
    }
    return rows;
  }

  async function parseXlsxOoxml(file) {
    const { entries, warnings } = await readZipEntries(await file.arrayBuffer());
    const workbookXml = entries.has('xl/workbook.xml') ? decodeBytes(entries.get('xl/workbook.xml')) : '';
    const sheetNames = parseWorkbookSheetNames(workbookXml);
    const sharedStrings = entries.has('xl/sharedstrings.xml') ? parseSharedStrings(decodeBytes(entries.get('xl/sharedstrings.xml'))) : [];
    const worksheetNames = Array.from(entries.keys())
      .filter((name) => /^xl\/worksheets\/sheet\d+\.xml$/.test(name))
      .sort((a, b) => (
        Number.parseInt(a.match(/sheet(\d+)/)?.[1] || '0', 10) -
        Number.parseInt(b.match(/sheet(\d+)/)?.[1] || '0', 10)
      ));
    const lines = [`# Workbook: ${file.name}`];
    let extractedCells = 0;
    worksheetNames.forEach((name, index) => {
      const rows = parseWorksheetRows(decodeBytes(entries.get(name)), sharedStrings);
      extractedCells += rows.reduce((sum, row) => sum + row.filter((cell) => String(cell || '').trim()).length, 0);
      lines.push('', `## Sheet: ${sheetNames[index] || name.replace(/^xl\/worksheets\//, '')}`, '', rowsToMarkdown(rows));
    });
    if (!worksheetNames.length && sheetNames.length) {
      lines.push('', `Sheets: ${sheetNames.join(', ')}`);
    }
    return {
      text: extractedCells > 0 ? normalizeExtractedText(lines.join('\n')) : '',
      extractor: 'xlsx-ooxml',
      warning: warnings.join(' ')
    };
  }

  async function parsePptxOoxml(file) {
    const { entries, warnings } = await readZipEntries(await file.arrayBuffer());
    const sortByTrailingNumber = (a, b) => {
      const read = (value) => Number.parseInt(String(value || '').match(/(\d+)\.xml$/)?.[1] || '0', 10);
      return read(a) - read(b) || String(a).localeCompare(String(b));
    };
    const names = [
      ...Array.from(entries.keys()).filter((name) => /^ppt\/slides\/slide\d+\.xml$/.test(name)).sort(sortByTrailingNumber),
      ...Array.from(entries.keys()).filter((name) => /^ppt\/notesslides\/notesslide\d+\.xml$/.test(name)).sort(sortByTrailingNumber),
      ...Array.from(entries.keys()).filter((name) => /^ppt\/comments\/comment\d+\.xml$/.test(name)).sort(sortByTrailingNumber),
    ];
    const parts = [];
    for (const name of names) {
      const text = xmlTextNodes(decodeBytes(entries.get(name)));
      if (text) {
        const label = name.replace(/^ppt\/(?:slides|notesslides|comments)\//, '').replace(/\.xml$/, '');
        parts.push(`## Slide: ${label}\n${text}`);
      }
    }
    return {
      text: parts.length ? [`Presentation: ${file.name}`, ...parts].join('\n\n') : '',
      extractor: 'pptx-ooxml',
      warning: warnings.join(' ')
    };
  }

  async function parseOdtZip(file) {
    const { entries, warnings } = await readZipEntries(await file.arrayBuffer());
    const names = ['content.xml', 'meta.xml', 'styles.xml'].filter((name) => entries.has(name));
    const parts = [];
    for (const name of names) {
      const text = xmlPlainText(decodeBytes(entries.get(name)));
      if (text) parts.push(`## ${name}\n${text}`);
    }
    return {
      text: parts.length ? [`OpenDocument: ${file.name}`, ...parts].join('\n\n') : '',
      extractor: 'odt-zip',
      warning: warnings.join(' ')
    };
  }

  function cp1251ByteToChar(byte) {
    if (byte >= 0xc0) return String.fromCharCode(0x0410 + byte - 0xc0);
    if (byte >= 0xa8 && byte <= 0xb8) return byte === 0xa8 ? '\u0401' : byte === 0xb8 ? '\u0451' : String.fromCharCode(byte);
    return String.fromCharCode(byte);
  }

  function rtfToText(raw) {
    const source = String(raw || '');
    const cyrillicCodePage = /\\ansicpg1251\b/i.test(source);
    const fallbackSkip = Math.max(0, Number.parseInt(source.match(/\\uc(\d+)/i)?.[1] || '1', 10) || 1);
    let decoded = '';
    for (let index = 0; index < source.length; index += 1) {
      if (source[index] === '\\' && source[index + 1] === "'") {
        const hex = source.slice(index + 2, index + 4);
        if (/^[0-9a-f]{2}$/i.test(hex)) {
          const byte = Number.parseInt(hex, 16);
          decoded += cyrillicCodePage ? cp1251ByteToChar(byte) : String.fromCharCode(byte);
          index += 3;
          continue;
        }
      }
      if (source[index] === '\\' && source[index + 1] === 'u') {
        const match = source.slice(index).match(/^\\u(-?\d+)(?:\s)?/);
        if (match) {
          const code = Number.parseInt(match[1], 10);
          const normalized = code < 0 ? code + 65536 : code;
          decoded += safeFromCodePoint(normalized, '');
          index += match[0].length - 1 + fallbackSkip;
          continue;
        }
      }
      decoded += source[index];
    }
    decoded = decoded
      .replace(/\\u(-?\d+)\??/g, (match, value) => {
        const code = Number.parseInt(value, 10);
        if (!Number.isFinite(code)) return '';
        const normalized = code < 0 ? code + 65536 : code;
        return safeFromCodePoint(normalized, '');
      })
      .replace(/\\par[d]?/gi, '\n')
      .replace(/\\tab/gi, '\t')
      .replace(/\\line/gi, '\n')
      .replace(/\\[a-z]+-?\d* ?/gi, ' ')
      .replace(/\\[^a-z0-9]/gi, ' ')
      .replace(/[{}]/g, ' ');
    return normalizeExtractedText(decoded);
  }

  async function parseRtfBestEffort(file) {
    return {
      text: rtfToText(await file.text()),
      extractor: 'rtf-best-effort',
      warning: 'RTF parsed with best-effort text extraction. Formatting may be incomplete.'
    };
  }

  function rowsToMarkdown(rows) {
    const cleanRows = rows
      .map((row) => row.map((cell) => String(cell ?? '').trim()))
      .filter((row) => row.some(Boolean));
    if (!cleanRows.length) return '';
    const width = Math.max(...cleanRows.map((row) => row.length));
    const normalized = cleanRows.map((row) => Array.from({ length: width }, (_v, i) => row[i] || ''));
    const tooLarge = normalized.length > 30 || width > 8;
    if (tooLarge) return normalized.map((row) => row.join('\t')).join('\n');
    const escapeCell = (cell) => cell.replace(/\|/g, '\\|');
    const header = normalized[0].map(escapeCell);
    const body = normalized.slice(1).map((row) => `| ${row.map(escapeCell).join(' | ')} |`);
    return [`| ${header.join(' | ')} |`, `| ${header.map(() => '---').join(' | ')} |`, ...body].join('\n');
  }

  function workbookToText(workbook, filename) {
    const sheetNames = Array.isArray(workbook.SheetNames) ? workbook.SheetNames : [];
    const lines = [`# Workbook: ${filename}`];
    for (const sheetName of sheetNames) {
      const sheet = workbook.Sheets ? workbook.Sheets[sheetName] : null;
      const rows = global.XLSX?.utils?.sheet_to_json
        ? global.XLSX.utils.sheet_to_json(sheet, { header: 1, raw: false, defval: '' })
        : [];
      lines.push('', `## Sheet: ${sheetName}`, '', rowsToMarkdown(rows));
    }
    return lines.join('\n').trim();
  }

  async function parseWorkbook(file) {
    if (!global.XLSX || typeof global.XLSX.read !== 'function') {
      return {
        text: '',
        extractor: 'metadata',
        warning: 'SheetJS недоступен. XLS/XLSX/XLSB не распознан в этой сессии.'
      };
    }
    const buffer = await file.arrayBuffer();
    const workbook = global.XLSX.read(buffer, { type: 'array', cellDates: true });
    return {
      text: workbookToText(workbook, file.name),
      extractor: 'sheetjs',
      warning: ''
    };
  }

  async function parseTextLike(file) {
    const raw = await file.text();
    const ext = extensionOf(file.name);
    if (ext === '.json') return { ...prettyJson(raw), extractor: 'text' };
    if (ext === '.html' || ext === '.htm') {
      return { text: htmlToSafeText(raw) || raw, extractor: 'text', warning: 'HTML загружен как безопасный текст, без исполнения.' };
    }
    return { text: raw, extractor: 'text', warning: '' };
  }

  function imageMetadataText(file, details = {}) {
    const lines = [
      `Image file: ${file?.name || 'image'}`,
      `type: ${file?.type || 'unknown'}`,
      `size: ${Number(file?.size) || 0} bytes`,
    ];
    if (details.width && details.height) lines.push(`dimensions: ${details.width}x${details.height}`);
    return lines.join('\n');
  }

  function normalizeImageParserResult(file, result) {
    if (typeof result === 'string') {
      return { text: result, extractor: 'image-ocr', warning: '' };
    }
    const parsed = result && typeof result === 'object' ? result : {};
    const text = String(parsed.text || '').trim();
    const metadata = imageMetadataText(file, parsed);
    return {
      text: text || metadata,
      extractor: String(parsed.extractor || (text ? 'image-ocr' : 'image-metadata')),
      warning: String(parsed.warning || ''),
    };
  }

  async function parseImageLike(file, options = {}) {
    if (typeof options.imageParser === 'function') {
      try {
        return normalizeImageParserResult(file, await options.imageParser(file));
      } catch (error) {
        return {
          text: imageMetadataText(file),
          extractor: 'image-metadata',
          warning: `Image OCR failed: ${error?.message || error}. Metadata was included.`,
        };
      }
    }
    return {
      text: imageMetadataText(file),
      extractor: 'image-metadata',
      warning: 'Image OCR is not available in this browser session. Metadata was included.',
    };
  }

  async function parseFileToText(file, options = {}) {
    const ext = extensionOf(file.name);
    if (isImageLikeFile(file)) {
      return parseImageLike(file, options);
    }
    if (isTextLikeFileName(file.name)) {
      return parseTextLike(file);
    }
    if (ext === '.docx') {
      const parsed = await parseDocxOoxml(file);
      if (parsed.text || !options.docxParser) return parsed;
      const fallback = await options.docxParser(file);
      if (typeof fallback === 'string') {
        return { text: fallback, extractor: 'mammoth', warning: '' };
      }
      return { extractor: 'mammoth', text: '', warning: '', ...(fallback || {}) };
    }
    if (ext === '.xlsx') {
      const parsed = await parseXlsxOoxml(file);
      if (parsed.text || !global.XLSX) return parsed;
      return parseWorkbook(file);
    }
    if (ext === '.xls') {
      if (global.XLSX) return parseWorkbook(file);
      return binaryDocBestEffort(await file.arrayBuffer(), 'XLS');
    }
    if (['.xlsb', '.ods'].includes(ext)) {
      return parseWorkbook(file);
    }
    if (ext === '.pptx') {
      return parsePptxOoxml(file);
    }
    if (ext === '.odt') {
      return parseOdtZip(file);
    }
    if (ext === '.rtf') {
      return parseRtfBestEffort(file);
    }
    if (ext === '.csv') return parseTextLike(file);
    if (ext === '.doc') {
      return binaryDocBestEffort(await file.arrayBuffer(), 'DOC');
    }
    if (ext === '.pdf' && options.pdfParser) {
      return options.pdfParser(file);
    }
    return {
      text: '',
      extractor: 'metadata',
      warning: 'Текст не извлечён: бинарный или неподдерживаемый формат. В payload попадёт metadata.'
    };
  }

  ns.fileParsers = Object.freeze({
    extensionOf,
    isSupportedFileName,
    isImageLikeFileName,
    isTextLikeFileName,
    trimTextByLimits,
    prettyJson,
    htmlToSafeText,
    binaryDocBestEffort,
    rowsToMarkdown,
    workbookToText,
    rtfToText,
    parseImageLike,
    parseFileToText
  });
})(typeof window !== 'undefined' ? window : globalThis);
