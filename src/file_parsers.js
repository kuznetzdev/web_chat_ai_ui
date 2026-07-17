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
  const MAX_OFFICE_PARSE_BYTES = constants.MAX_OFFICE_PARSE_BYTES || (25 * 1024 * 1024);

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

  function concatUint8(parts) {
    const total = parts.reduce((sum, part) => sum + (part?.byteLength || 0), 0);
    const out = new Uint8Array(total);
    let offset = 0;
    for (const part of parts) {
      if (!part || !part.byteLength) continue;
      out.set(part, offset);
      offset += part.byteLength;
    }
    return out;
  }

  function isOleCompound(bytes) {
    return bytes?.byteLength >= 8
      && bytes[0] === 0xd0 && bytes[1] === 0xcf && bytes[2] === 0x11 && bytes[3] === 0xe0
      && bytes[4] === 0xa1 && bytes[5] === 0xb1 && bytes[6] === 0x1a && bytes[7] === 0xe1;
  }

  function readOleStreamByNames(buffer, preferredNames = ['Workbook', 'Book']) {
    const bytes = new Uint8Array(buffer || new ArrayBuffer(0));
    if (!isOleCompound(bytes)) return null;
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const sectorShift = view.getUint16(30, true) || 9;
    const sectorSize = 1 << sectorShift;
    const miniSectorShift = view.getUint16(32, true) || 6;
    const miniSectorSize = 1 << miniSectorShift;
    const fatCount = view.getUint32(44, true);
    const dirFirst = view.getUint32(48, true);
    const miniCutoff = view.getUint32(56, true) || 4096;
    const miniFatFirst = view.getUint32(60, true);
    const difatFirst = view.getUint32(68, true);
    if (!sectorSize || bytes.byteLength < 512 + sectorSize) return null;

    const fatSectors = [];
    for (let index = 0; index < 109; index += 1) {
      const sector = view.getUint32(76 + index * 4, true);
      if (sector !== 0xffffffff) fatSectors.push(sector);
    }
    let difatSector = difatFirst;
    const difatSeen = new Set();
    while (difatSector < 0xfffffffc && fatSectors.length < fatCount && !difatSeen.has(difatSector)) {
      difatSeen.add(difatSector);
      const offset = 512 + difatSector * sectorSize;
      if (offset + sectorSize > bytes.byteLength) break;
      for (let index = 0; index < (sectorSize / 4) - 1 && fatSectors.length < fatCount; index += 1) {
        const sector = view.getUint32(offset + index * 4, true);
        if (sector !== 0xffffffff) fatSectors.push(sector);
      }
      difatSector = view.getUint32(offset + sectorSize - 4, true);
    }

    const fat = new Uint32Array(Math.max(1, fatSectors.length * (sectorSize / 4)));
    for (let index = 0; index < fatSectors.length; index += 1) {
      const offset = 512 + fatSectors[index] * sectorSize;
      if (offset + sectorSize > bytes.byteLength) break;
      for (let entry = 0; entry < sectorSize / 4; entry += 1) {
        fat[index * (sectorSize / 4) + entry] = view.getUint32(offset + entry * 4, true);
      }
    }

    const readChain = (startSector, size, sectorBytes) => {
      const chunks = [];
      let remaining = Math.max(0, Number(size) || 0);
      let sector = startSector >>> 0;
      const seen = new Set();
      while (remaining > 0 && sector < 0xfffffffc && !seen.has(sector)) {
        seen.add(sector);
        const offset = 512 + sector * sectorBytes;
        if (offset >= bytes.byteLength) break;
        const take = Math.min(sectorBytes, remaining, bytes.byteLength - offset);
        chunks.push(bytes.slice(offset, offset + take));
        remaining -= take;
        sector = fat[sector] >>> 0;
      }
      return concatUint8(chunks);
    };

    const dirBytes = readChain(dirFirst, sectorSize * 16, sectorSize);
    const entries = [];
    for (let offset = 0; offset + 128 <= dirBytes.byteLength; offset += 128) {
      const entryView = new DataView(dirBytes.buffer, dirBytes.byteOffset + offset, 128);
      const rawNameLen = entryView.getUint16(64, true);
      const charCount = Math.max(0, Math.min(31, Math.floor((rawNameLen / 2) - 1)));
      let name = '';
      for (let index = 0; index < charCount; index += 1) {
        name += String.fromCharCode(entryView.getUint16(index * 2, true));
      }
      entries.push({
        name,
        type: dirBytes[offset + 66],
        child: entryView.getInt32(76, true),
        startSector: entryView.getUint32(116, true),
        size: entryView.getUint32(120, true),
      });
    }

    const root = entries.find((entry) => entry.type === 5) || entries[0];
    const miniFat = [];
    if (miniFatFirst < 0xfffffffc && root) {
      const miniFatBytes = readChain(miniFatFirst, sectorSize * 4, sectorSize);
      const miniView = new DataView(miniFatBytes.buffer, miniFatBytes.byteOffset, miniFatBytes.byteLength);
      for (let offset = 0; offset + 4 <= miniFatBytes.byteLength; offset += 4) {
        miniFat.push(miniView.getUint32(offset, true));
      }
    }
    const miniStream = root && root.startSector < 0xfffffffc && root.size > 0
      ? readChain(root.startSector, root.size, sectorSize)
      : new Uint8Array(0);

    const readStream = (entry) => {
      if (!entry || entry.size <= 0) return new Uint8Array(0);
      if (entry.size < miniCutoff && miniStream.byteLength) {
        const chunks = [];
        let remaining = entry.size;
        let sector = entry.startSector >>> 0;
        const seen = new Set();
        while (remaining > 0 && sector < 0xfffffffc && !seen.has(sector)) {
          seen.add(sector);
          const offset = sector * miniSectorSize;
          if (offset >= miniStream.byteLength) break;
          const take = Math.min(miniSectorSize, remaining, miniStream.byteLength - offset);
          chunks.push(miniStream.slice(offset, offset + take));
          remaining -= take;
          sector = (miniFat[sector] ?? 0xfffffffe) >>> 0;
        }
        return concatUint8(chunks);
      }
      return readChain(entry.startSector, entry.size, sectorSize);
    };

    const wanted = new Set(preferredNames.map((name) => String(name || '').toLowerCase()));
    for (const entry of entries) {
      if (entry.type !== 2) continue;
      if (wanted.has(String(entry.name || '').toLowerCase())) {
        return readStream(entry);
      }
    }
    return null;
  }

  function readBiffUnicode(view, offset, charCount, compressed) {
    let text = '';
    let cursor = offset;
    if (compressed) {
      for (let index = 0; index < charCount && cursor < view.byteLength; index += 1, cursor += 1) {
        text += String.fromCharCode(view.getUint8(cursor));
      }
    } else {
      for (let index = 0; index < charCount && cursor + 1 < view.byteLength; index += 1, cursor += 2) {
        text += String.fromCharCode(view.getUint16(cursor, true));
      }
    }
    return { text, next: cursor };
  }

  function parseBiff8Sst(data) {
    const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
    if (data.byteLength < 8) return [];
    const unique = view.getUint32(4, true);
    const strings = [];
    let offset = 8;
    for (let index = 0; index < unique && offset < data.byteLength; index += 1) {
      if (offset + 3 > data.byteLength) break;
      const charCount = view.getUint16(offset, true);
      const flags = view.getUint8(offset + 2);
      offset += 3;
      const compressed = (flags & 0x01) === 0;
      let richRuns = 0;
      let asianSize = 0;
      if (flags & 0x08) {
        if (offset + 2 > data.byteLength) break;
        richRuns = view.getUint16(offset, true);
        offset += 2;
      }
      if (flags & 0x04) {
        if (offset + 4 > data.byteLength) break;
        asianSize = view.getUint32(offset, true);
        offset += 4;
      }
      const decoded = readBiffUnicode(view, offset, charCount, compressed);
      offset = decoded.next + richRuns * 4 + asianSize;
      strings.push(decoded.text);
    }
    return strings;
  }

  function decodeRkNumber(value) {
    const isInt = (value & 0x02) !== 0;
    const cent = (value & 0x01) !== 0;
    let number;
    if (isInt) {
      number = value >> 2;
    } else {
      const buf = new ArrayBuffer(8);
      const view = new DataView(buf);
      view.setUint32(4, value & 0xfffffffc, true);
      number = view.getFloat64(0, true);
    }
    return cent ? number / 100 : number;
  }

  function formatBiffNumber(value) {
    if (!Number.isFinite(value)) return '';
    if (Number.isInteger(value)) return String(value);
    return String(Math.round(value * 1e12) / 1e12);
  }

  function ensureSheetGrid(sheets, sheetIndex) {
    while (sheets.length <= sheetIndex) sheets.push({ name: `Sheet${sheets.length + 1}`, cells: new Map() });
    return sheets[sheetIndex];
  }

  function setSheetCell(sheet, row, col, value) {
    const text = String(value ?? '').trim();
    if (!text) return;
    if (!sheet.cells.has(row)) sheet.cells.set(row, new Map());
    sheet.cells.get(row).set(col, text);
  }

  function sheetMapsToRows(sheets) {
    return sheets.map((sheet) => {
      const rowIndexes = Array.from(sheet.cells.keys()).sort((a, b) => a - b);
      return rowIndexes.map((rowIndex) => {
        const rowMap = sheet.cells.get(rowIndex);
        const colIndexes = Array.from(rowMap.keys());
        const width = colIndexes.length ? Math.max(...colIndexes) + 1 : 0;
        return Array.from({ length: width }, (_v, col) => rowMap.get(col) || '');
      });
    });
  }

  function parseBiff8Workbook(streamBytes) {
    const bytes = new Uint8Array(streamBytes || new ArrayBuffer(0));
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const sheets = [];
    const sheetNames = [];
    let sst = [];
    let sheetIndex = -1;
    let inSheet = false;
    let offset = 0;
    let sawBof = false;

    while (offset + 4 <= bytes.byteLength) {
      const type = view.getUint16(offset, true);
      const length = view.getUint16(offset + 2, true);
      const dataStart = offset + 4;
      const dataEnd = dataStart + length;
      if (dataEnd > bytes.byteLength) break;
      const data = bytes.slice(dataStart, dataEnd);
      const dataView = new DataView(data.buffer, data.byteOffset, data.byteLength);

      if (type === 0x0809 && data.byteLength >= 4) {
        sawBof = true;
        const workbookType = dataView.getUint16(2, true);
        if (workbookType === 0x0005 || workbookType === 0x0000) {
          inSheet = false;
          sheetIndex = -1;
        } else if (workbookType === 0x0010) {
          inSheet = true;
          sheetIndex += 1;
          ensureSheetGrid(sheets, sheetIndex).name = sheetNames[sheetIndex] || `Sheet${sheetIndex + 1}`;
        }
      } else if (type === 0x000a) {
        inSheet = false;
      } else if (type === 0x0085 && data.byteLength >= 8) {
        const nameLen = dataView.getUint8(6);
        const nameBytes = data.slice(7, 7 + nameLen);
        const name = decodeBytes(nameBytes);
        sheetNames.push(name || `Sheet${sheetNames.length + 1}`);
      } else if (type === 0x00fc) {
        sst = parseBiff8Sst(data);
      } else if (type === 0x003c && sst.length) {
        // CONTINUE after SST is best-effort ignored for short fixtures; partial SST still useful.
      } else if (inSheet && sheetIndex >= 0) {
        const sheet = ensureSheetGrid(sheets, sheetIndex);
        if (type === 0x00fd && data.byteLength >= 10) {
          const row = dataView.getUint16(0, true);
          const col = dataView.getUint16(2, true);
          const sstIndex = dataView.getUint32(6, true);
          setSheetCell(sheet, row, col, sst[sstIndex] || '');
        } else if (type === 0x0204 && data.byteLength >= 8) {
          const row = dataView.getUint16(0, true);
          const col = dataView.getUint16(2, true);
          const charCount = dataView.getUint16(6, true);
          const flags = data.byteLength > 8 ? dataView.getUint8(8) : 0;
          const compressed = (flags & 0x01) === 0;
          const decoded = readBiffUnicode(dataView, data.byteLength > 8 ? 9 : 8, charCount, compressed || data.byteLength <= 8);
          setSheetCell(sheet, row, col, decoded.text);
        } else if (type === 0x0203 && data.byteLength >= 14) {
          const row = dataView.getUint16(0, true);
          const col = dataView.getUint16(2, true);
          setSheetCell(sheet, row, col, formatBiffNumber(dataView.getFloat64(6, true)));
        } else if (type === 0x027e && data.byteLength >= 10) {
          const row = dataView.getUint16(0, true);
          const col = dataView.getUint16(2, true);
          setSheetCell(sheet, row, col, formatBiffNumber(decodeRkNumber(dataView.getUint32(6, true))));
        } else if (type === 0x00bd && data.byteLength >= 6) {
          const row = dataView.getUint16(0, true);
          let col = dataView.getUint16(2, true);
          for (let pos = 4; pos + 6 <= data.byteLength; pos += 6, col += 1) {
            setSheetCell(sheet, row, col, formatBiffNumber(decodeRkNumber(dataView.getUint32(pos + 2, true))));
          }
        } else if (type === 0x0205 && data.byteLength >= 8) {
          const row = dataView.getUint16(0, true);
          const col = dataView.getUint16(2, true);
          const boolErr = dataView.getUint8(6);
          const isError = dataView.getUint8(7);
          setSheetCell(sheet, row, col, isError ? `#ERR${boolErr}` : (boolErr ? 'TRUE' : 'FALSE'));
        }
      }
      offset = dataEnd;
    }

    if (!sawBof) return null;
    sheets.forEach((sheet, index) => {
      sheet.name = sheetNames[index] || sheet.name;
    });
    return { sheets, sheetNames: sheets.map((sheet) => sheet.name) };
  }

  function workbookSheetsToParsed(filename, sheets, extractor, warning = '') {
    const rowsBySheet = sheetMapsToRows(sheets);
    const sheetNames = sheets.map((sheet) => sheet.name);
    const sheetBlocks = [];
    let extractedCells = 0;
    rowsBySheet.forEach((rows, index) => {
      extractedCells += rows.reduce((sum, row) => sum + row.filter((cell) => String(cell || '').trim()).length, 0);
      sheetBlocks.push('', `## Sheet: ${sheetNames[index]}`, '', rowsToMarkdown(rows));
    });
    const office = buildWorkbookOfficeMeta(sheetNames, rowsBySheet, sheetBlocks.join('\n'));
    const summary = workbookSummaryLine(office);
    const lines = [`# Workbook: ${filename}`, summary ? summary : '', ...sheetBlocks].filter((line, index, arr) => {
      if (line !== '') return true;
      return index > 0 && arr[index - 1] !== '';
    });
    return {
      text: extractedCells > 0 ? normalizeExtractedText(lines.join('\n')) : '',
      extractor,
      warning,
      office,
    };
  }

  async function parseXlsBiff8(file) {
    const buffer = await readOfficeArrayBuffer(file);
    const bytes = new Uint8Array(buffer);
    let stream = null;
    if (isOleCompound(bytes)) {
      stream = readOleStreamByNames(buffer, ['Workbook', 'Book']);
    }
    if (!stream || !stream.byteLength) {
      // Some fixtures/exporters may expose a bare BIFF stream.
      if (bytes.byteLength >= 4) {
        const type = bytes[0] | (bytes[1] << 8);
        if (type === 0x0809) stream = bytes;
      }
    }
    if (!stream || !stream.byteLength) {
      return {
        text: '',
        extractor: 'xls-biff8',
        warning: 'XLS: OLE/BIFF поток Workbook не найден.',
        office: null,
      };
    }
    const parsed = parseBiff8Workbook(stream);
    if (!parsed) {
      return {
        text: '',
        extractor: 'xls-biff8',
        warning: 'XLS: BIFF8 запись BOF не распознана.',
        office: null,
      };
    }
    const result = workbookSheetsToParsed(file.name, parsed.sheets, 'xls-biff8', '');
    if (!result.text) {
      result.warning = 'XLS: BIFF8 прочитан, но текстовые ячейки не найдены (возможно, только формулы/пусто).';
    }
    return result;
  }

  function parseOdsTableRows(xml) {
    const rows = [];
    const rowBlocks = String(xml || '').match(/<table:table-row\b[\s\S]*?<\/table:table-row>/gi) || [];
    for (const rowXml of rowBlocks) {
      const cells = [];
      const cellBlocks = rowXml.match(/<table:table-cell\b[\s\S]*?(?:\/>|<\/table:table-cell>)/gi) || [];
      for (const cellXml of cellBlocks) {
        const repeat = Number.parseInt(cellXml.match(/table:number-columns-repeated="(\d+)"/i)?.[1] || '1', 10) || 1;
        const value = cellXml.match(/office:value="([^"]*)"/i)?.[1];
        const boolValue = cellXml.match(/office:boolean-value="([^"]*)"/i)?.[1];
        const text = xmlPlainText(cellXml);
        const cellText = text || (value != null ? decodeXmlEntities(value) : '') || (boolValue != null ? String(boolValue) : '');
        for (let index = 0; index < Math.min(repeat, 64); index += 1) cells.push(cellText);
      }
      if (cells.some((cell) => String(cell || '').trim())) rows.push(cells);
    }
    return rows;
  }

  async function parseOdsZip(file) {
    const { entries, warnings } = await readZipEntries(await readOfficeArrayBuffer(file));
    const sizeWarn = officeSizeWarning(file);
    if (sizeWarn) warnings.push(sizeWarn);
    const content = entries.has('content.xml') ? decodeBytes(entries.get('content.xml')) : '';
    if (!content) {
      return {
        text: '',
        extractor: 'ods-zip',
        warning: warnings.concat(['ODS: content.xml не найден.']).join(' '),
        office: null,
      };
    }
    const tableBlocks = content.match(/<table:table\b[\s\S]*?<\/table:table>/gi) || [];
    const sheets = [];
    tableBlocks.forEach((tableXml, index) => {
      const name = decodeXmlEntities(tableXml.match(/table:name="([^"]*)"/i)?.[1] || `Sheet${index + 1}`);
      const rows = parseOdsTableRows(tableXml);
      const cellMap = new Map();
      rows.forEach((row, rowIndex) => {
        row.forEach((cell, colIndex) => {
          if (!String(cell || '').trim()) return;
          if (!cellMap.has(rowIndex)) cellMap.set(rowIndex, new Map());
          cellMap.get(rowIndex).set(colIndex, cell);
        });
      });
      sheets.push({ name, cells: cellMap });
    });
    if (!sheets.length) {
      const fallback = xmlPlainText(content);
      return {
        text: fallback ? normalizeExtractedText(`# Workbook: ${file.name}\n\n${fallback}`) : '',
        extractor: 'ods-zip',
        warning: warnings.concat(fallback ? ['ODS: таблицы не найдены, извлечён plain text.'] : ['ODS: текст не извлечён.']).join(' '),
        office: null,
      };
    }
    const result = workbookSheetsToParsed(file.name, sheets, 'ods-zip', warnings.join(' '));
    return result;
  }

  function parseXlsbSharedStrings(bytes) {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const strings = [];
    let offset = 0;
    while (offset + 6 <= bytes.byteLength) {
      const type = view.getUint16(offset, true);
      const length = view.getUint32(offset + 2, true);
      const dataStart = offset + 6;
      const dataEnd = dataStart + length;
      if (dataEnd > bytes.byteLength) break;
      // BrtSSTItem = 0x0013
      if (type === 0x0013 && length >= 1) {
        let cursor = dataStart;
        const flags = view.getUint8(cursor);
        cursor += 1;
        if (cursor + 4 > dataEnd) {
          offset = dataEnd;
          continue;
        }
        const charCount = view.getUint32(cursor, true);
        cursor += 4;
        const compressed = (flags & 0x01) === 0;
        const decoded = readBiffUnicode(view, cursor, charCount, compressed);
        if (decoded.text) strings.push(decoded.text);
      }
      offset = dataEnd;
    }
    return strings;
  }

  async function parseXlsbZip(file) {
    const { entries, warnings } = await readZipEntries(await readOfficeArrayBuffer(file));
    const sizeWarn = officeSizeWarning(file);
    if (sizeWarn) warnings.push(sizeWarn);
    const shared = entries.has('xl/sharedstrings.bin')
      ? parseXlsbSharedStrings(entries.get('xl/sharedstrings.bin'))
      : [];
    const sheetNames = Array.from(entries.keys())
      .filter((name) => /^xl\/worksheets\/sheet\d+\.bin$/.test(name))
      .sort((a, b) => (
        Number.parseInt(a.match(/sheet(\d+)/)?.[1] || '0', 10) -
        Number.parseInt(b.match(/sheet(\d+)/)?.[1] || '0', 10)
      ));
    const sheets = [];
    sheetNames.forEach((name, index) => {
      const sheetBytes = entries.get(name);
      const cellMap = new Map();
      const fromShared = shared.filter(Boolean);
      // Best-effort: place shared strings as a single column preview when cell records are opaque.
      fromShared.forEach((text, row) => {
        if (!cellMap.has(row)) cellMap.set(row, new Map());
        cellMap.get(row).set(0, text);
      });
      if (!fromShared.length && sheetBytes) {
        const ascii = extractAsciiStrings(sheetBytes).concat(extractUtf16LeStrings(sheetBytes))
          .map((part) => normalizeExtractedText(part))
          .filter((part) => part.length >= 2);
        ascii.slice(0, 200).forEach((text, row) => {
          if (!cellMap.has(row)) cellMap.set(row, new Map());
          cellMap.get(row).set(0, text);
        });
      }
      sheets.push({ name: `Sheet${index + 1}`, cells: cellMap });
    });
    if (!sheets.some((sheet) => sheet.cells.size) && shared.length) {
      const cellMap = new Map();
      shared.forEach((text, row) => {
        cellMap.set(row, new Map([[0, text]]));
      });
      sheets.push({ name: 'SharedStrings', cells: cellMap });
    }
    const hasCells = sheets.some((sheet) => sheet.cells.size);
    if (!hasCells) {
      return {
        text: '',
        extractor: 'xlsb-best-effort',
        warning: warnings.concat([
          'XLSB: локальный разбор не извлёк текст. Нужен SheetJS в сессии или экспорт в .xlsx/.ods.',
        ]).join(' '),
        office: null,
      };
    }
    const result = workbookSheetsToParsed(
      file.name,
      sheets,
      'xlsb-best-effort',
      warnings.concat(['XLSB: best-effort без полной сетки ячеек BIFF12; формулы/форматирование могут отсутствовать.']).join(' ')
    );
    return result;
  }

  function officeSizeWarning(file) {
    const size = Number(file?.size) || 0;
    if (size <= MAX_OFFICE_PARSE_BYTES) return '';
    return `Файл ${bytesToHumanSafe(size)} превышает лимит разбора ${bytesToHumanSafe(MAX_OFFICE_PARSE_BYTES)}; извлечён усечённый текст.`;
  }

  function bytesToHumanSafe(bytes) {
    const value = Math.max(0, Number(bytes) || 0);
    if (value < 1024) return `${value} B`;
    if (value < 1024 * 1024) return `${(value / 1024).toFixed(1)} KB`;
    return `${(value / (1024 * 1024)).toFixed(1)} MB`;
  }

  async function readOfficeArrayBuffer(file) {
    const buffer = await file.arrayBuffer();
    if ((Number(file?.size) || buffer.byteLength) <= MAX_OFFICE_PARSE_BYTES) return buffer;
    return buffer.slice(0, MAX_OFFICE_PARSE_BYTES);
  }

  async function parseDocxOoxml(file) {
    const { entries, warnings } = await readZipEntries(await readOfficeArrayBuffer(file));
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

  function cellRefColumn(ref) {
    const letters = String(ref || '').match(/^([A-Za-z]+)/)?.[1];
    if (!letters) return -1;
    let col = 0;
    for (const ch of letters.toUpperCase()) {
      col = col * 26 + (ch.charCodeAt(0) - 64);
    }
    return col - 1;
  }

  function resolveWorksheetCellValue(attrs, body, sharedStrings) {
    const type = String(attrs.t || '').toLowerCase();
    const valueMatch = /<v\b[^>]*>([\s\S]*?)<\/v>/i.exec(body || '');
    const rawValue = valueMatch ? decodeXmlEntities(valueMatch[1]) : '';
    if (type === 's') {
      const index = Number.parseInt(rawValue, 10);
      return Number.isFinite(index) ? String(sharedStrings[index] ?? '') : '';
    }
    if (type === 'inlinestr') return xmlTextNodes(body);
    if (type === 'b') {
      if (!rawValue) return '';
      return rawValue === '1' || /^true$/i.test(rawValue) ? 'TRUE' : 'FALSE';
    }
    if (type === 'e') return rawValue ? `#${rawValue.replace(/^#/, '')}` : '';
    if (type === 'str') return normalizeExtractedText(rawValue);
    return normalizeExtractedText(rawValue);
  }

  function parseWorksheetRows(xml, sharedStrings) {
    const rows = [];
    const rowRe = /<row\b[^>]*>([\s\S]*?)<\/row>/gi;
    let rowMatch;
    while ((rowMatch = rowRe.exec(String(xml || '')))) {
      const sparse = [];
      let maxCol = -1;
      const cellRe = /<c\b([^>]*)(?:\/>|>([\s\S]*?)<\/c>)/gi;
      let cellMatch;
      let sequential = 0;
      while ((cellMatch = cellRe.exec(rowMatch[1]))) {
        const attrs = xmlAttributes(cellMatch[1]);
        const body = cellMatch[2] || '';
        const value = resolveWorksheetCellValue(attrs, body, sharedStrings);
        let col = cellRefColumn(attrs.r);
        if (col < 0) col = sequential;
        sequential = col + 1;
        sparse[col] = value;
        if (col > maxCol) maxCol = col;
      }
      const row = maxCol < 0 ? [] : Array.from({ length: maxCol + 1 }, (_v, i) => sparse[i] ?? '');
      rows.push(row);
    }
    return rows;
  }

  function buildWorkbookOfficeMeta(sheetNames, rowsBySheet, text) {
    const names = Array.isArray(sheetNames) ? sheetNames.filter((name) => String(name || '').trim()) : [];
    let rowCount = 0;
    let cellCount = 0;
    for (const rows of rowsBySheet || []) {
      const cleanRows = (rows || [])
        .map((row) => (row || []).map((cell) => String(cell ?? '').trim()))
        .filter((row) => row.some(Boolean));
      rowCount += cleanRows.length;
      cellCount += cleanRows.reduce((sum, row) => sum + row.filter(Boolean).length, 0);
    }
    const excerpt = normalizeExtractedText(String(text || ''))
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 120);
    return {
      sheetNames: names,
      sheetCount: names.length,
      rowCount,
      cellCount,
      excerpt,
    };
  }

  function formatOfficeAttachmentMeta(office) {
    if (!office || typeof office !== 'object') return '';
    const sheets = Array.isArray(office.sheetNames)
      ? office.sheetNames.map((name) => String(name || '').trim()).filter(Boolean)
      : [];
    const sheetLabel = sheets.length
      ? `${sheets.slice(0, 3).join(', ')}${sheets.length > 3 ? ` +${sheets.length - 3}` : ''}`
      : '';
    const counts = [];
    if (Number(office.sheetCount) > 0) counts.push(`${Number(office.sheetCount)} лист.`);
    if (Number(office.rowCount) > 0) counts.push(`${Number(office.rowCount)} стр.`);
    if (Number(office.cellCount) > 0) counts.push(`${Number(office.cellCount)} яч.`);
    return [sheetLabel, counts.join(', ')].filter(Boolean).join(' · ');
  }

  function workbookSummaryLine(office) {
    if (!office || typeof office !== 'object') return '';
    const sheets = Array.isArray(office.sheetNames) ? office.sheetNames.filter(Boolean) : [];
    const parts = [];
    if (sheets.length) parts.push(`Sheets: ${sheets.join(', ')}`);
    if (Number(office.rowCount) > 0) parts.push(`rows: ${Number(office.rowCount)}`);
    if (Number(office.cellCount) > 0) parts.push(`cells: ${Number(office.cellCount)}`);
    return parts.join(' · ');
  }

  async function parseXlsxOoxml(file) {
    const { entries, warnings } = await readZipEntries(await readOfficeArrayBuffer(file));
    const sizeWarn = officeSizeWarning(file);
    if (sizeWarn) warnings.push(sizeWarn);
    const workbookXml = entries.has('xl/workbook.xml') ? decodeBytes(entries.get('xl/workbook.xml')) : '';
    const sheetNames = parseWorkbookSheetNames(workbookXml);
    const sharedStrings = entries.has('xl/sharedstrings.xml')
      ? parseSharedStrings(decodeBytes(entries.get('xl/sharedstrings.xml')))
      : [];
    const worksheetNames = Array.from(entries.keys())
      .filter((name) => /^xl\/worksheets\/sheet\d+\.xml$/.test(name))
      .sort((a, b) => (
        Number.parseInt(a.match(/sheet(\d+)/)?.[1] || '0', 10) -
        Number.parseInt(b.match(/sheet(\d+)/)?.[1] || '0', 10)
      ));
    const resolvedSheetNames = worksheetNames.map((name, index) => (
      sheetNames[index] || name.replace(/^xl\/worksheets\//, '')
    ));
    const rowsBySheet = worksheetNames.map((name) => parseWorksheetRows(decodeBytes(entries.get(name)), sharedStrings));
    let extractedCells = 0;
    const sheetBlocks = [];
    rowsBySheet.forEach((rows, index) => {
      extractedCells += rows.reduce((sum, row) => sum + row.filter((cell) => String(cell || '').trim()).length, 0);
      sheetBlocks.push('', `## Sheet: ${resolvedSheetNames[index]}`, '', rowsToMarkdown(rows));
    });
    if (!worksheetNames.length && sheetNames.length) {
      sheetBlocks.push('', `Sheets: ${sheetNames.join(', ')}`);
    }
    const office = buildWorkbookOfficeMeta(
      resolvedSheetNames.length ? resolvedSheetNames : sheetNames,
      rowsBySheet,
      sheetBlocks.join('\n')
    );
    const summary = workbookSummaryLine(office);
    const lines = [`# Workbook: ${file.name}`, summary ? summary : '', ...sheetBlocks].filter((line, index, arr) => {
      if (line !== '') return true;
      return index > 0 && arr[index - 1] !== '';
    });
    return {
      text: extractedCells > 0 ? normalizeExtractedText(lines.join('\n')) : '',
      extractor: 'xlsx-ooxml',
      warning: warnings.join(' '),
      office,
    };
  }

  async function parsePptxOoxml(file) {
    const { entries, warnings } = await readZipEntries(await readOfficeArrayBuffer(file));
    const sizeWarn = officeSizeWarning(file);
    if (sizeWarn) warnings.push(sizeWarn);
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
    const { entries, warnings } = await readZipEntries(await readOfficeArrayBuffer(file));
    const sizeWarn = officeSizeWarning(file);
    if (sizeWarn) warnings.push(sizeWarn);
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
    const rowsBySheet = [];
    const sheetBlocks = [];
    for (const sheetName of sheetNames) {
      const sheet = workbook.Sheets ? workbook.Sheets[sheetName] : null;
      const rows = global.XLSX?.utils?.sheet_to_json
        ? global.XLSX.utils.sheet_to_json(sheet, { header: 1, raw: false, defval: '' })
        : [];
      rowsBySheet.push(rows);
      sheetBlocks.push('', `## Sheet: ${sheetName}`, '', rowsToMarkdown(rows));
    }
    const body = sheetBlocks.join('\n');
    const office = buildWorkbookOfficeMeta(sheetNames, rowsBySheet, body);
    const summary = workbookSummaryLine(office);
    const text = [`# Workbook: ${filename}`, summary, ...sheetBlocks].filter((line, index, arr) => {
      if (line !== '') return true;
      return index > 0 && arr[index - 1] !== '';
    }).join('\n').trim();
    return { text, office };
  }

  async function parseWorkbook(file) {
    if (!global.XLSX || typeof global.XLSX.read !== 'function') {
      return {
        text: '',
        extractor: 'metadata',
        warning: 'SheetJS недоступен. XLS/XLSX/XLSB не распознан в этой сессии.',
        office: null,
      };
    }
    const buffer = await file.arrayBuffer();
    const workbook = global.XLSX.read(buffer, { type: 'array', cellDates: true });
    const converted = workbookToText(workbook, file.name);
    return {
      text: converted.text,
      extractor: 'sheetjs',
      warning: '',
      office: converted.office,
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
      const local = await parseXlsBiff8(file);
      if (String(local.text || '').trim()) {
        const sizeWarn = officeSizeWarning(file);
        return sizeWarn ? { ...local, warning: [local.warning, sizeWarn].filter(Boolean).join(' ') } : local;
      }
      if (global.XLSX) return parseWorkbook(file);
      const parsed = binaryDocBestEffort(await readOfficeArrayBuffer(file), 'XLS');
      if (!String(parsed.text || '').trim()) {
        return {
          text: '',
          extractor: 'xls-best-effort',
          warning: [
            local.warning,
            'XLS: текст не извлечён. Экспортируйте в .xlsx или подключите SheetJS в сессии.',
            officeSizeWarning(file),
          ].filter(Boolean).join(' '),
          office: null,
        };
      }
      return {
        ...parsed,
        office: null,
        warning: [parsed.warning, officeSizeWarning(file)].filter(Boolean).join(' '),
      };
    }
    if (ext === '.ods') {
      const parsed = await parseOdsZip(file);
      if (String(parsed.text || '').trim() || !global.XLSX) return parsed;
      return parseWorkbook(file);
    }
    if (ext === '.xlsb') {
      if (global.XLSX) {
        const viaSheet = await parseWorkbook(file);
        if (String(viaSheet.text || '').trim()) return viaSheet;
      }
      return parseXlsbZip(file);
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
    formatOfficeAttachmentMeta,
    rtfToText,
    parseImageLike,
    parseFileToText
  });
})(typeof window !== 'undefined' ? window : globalThis);
