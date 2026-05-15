(function initFileParsers(global) {
  'use strict';

  const ns = global.LocalChatAI = global.LocalChatAI || {};
  const constants = ns.constants || {};

  const TEXT_EXTENSIONS = new Set([...(constants.SUPPORTED_TEXT_EXTENSIONS || []), ...(constants.SUPPORTED_CODE_EXTENSIONS || [])]);
  const CODE_FILENAMES = new Set(constants.SUPPORTED_CODE_FILENAMES || []);
  const OFFICE_EXTENSIONS = new Set(constants.SUPPORTED_OFFICE_EXTENSIONS || []);
  const BINARY_EXTENSIONS = new Set(constants.SUPPORTED_BINARY_DOC_EXTENSIONS || []);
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
    return isTextLikeFileName(name) || OFFICE_EXTENSIONS.has(ext) || BINARY_EXTENSIONS.has(ext);
  }

  function isTextLikeFileName(name) {
    const ext = extensionOf(name);
    return TEXT_EXTENSIONS.has(ext) || isCodeFileName(name);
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

  function binaryDocBestEffort(buffer) {
    const bytes = new Uint8Array(buffer || new ArrayBuffer(0));
    let text = '';
    for (const byte of bytes) {
      if (byte === 9 || byte === 10 || byte === 13 || (byte >= 32 && byte <= 126) || byte >= 192) {
        text += String.fromCharCode(byte);
      } else {
        text += ' ';
      }
    }
    const cleaned = text.replace(/[^\S\r\n]+/g, ' ').replace(/\n{3,}/g, '\n\n').trim();
    return {
      text: cleaned,
      warning: 'DOC распознан частично. Лучше загрузить DOCX/PDF/TXT.'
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
        warning: 'SheetJS недоступен. XLS/XLSX/XLSB не распознан в этой сессии.'
      };
    }
    const buffer = await file.arrayBuffer();
    const workbook = global.XLSX.read(buffer, { type: 'array', cellDates: true });
    return {
      text: workbookToText(workbook, file.name),
      warning: ''
    };
  }

  async function parseTextLike(file) {
    const raw = await file.text();
    const ext = extensionOf(file.name);
    if (ext === '.json') return prettyJson(raw);
    if (ext === '.html' || ext === '.htm') {
      return { text: htmlToSafeText(raw) || raw, warning: 'HTML загружен как безопасный текст, без исполнения.' };
    }
    return { text: raw, warning: '' };
  }

  async function parseFileToText(file, options = {}) {
    const ext = extensionOf(file.name);
    if (isTextLikeFileName(file.name)) {
      return parseTextLike(file);
    }
    if (['.xlsx', '.xls', '.xlsb', '.ods'].includes(ext)) {
      return parseWorkbook(file);
    }
    if (ext === '.csv') return parseTextLike(file);
    if (ext === '.doc') {
      return binaryDocBestEffort(await file.arrayBuffer());
    }
    if (ext === '.docx' && options.docxParser) {
      return options.docxParser(file);
    }
    if (ext === '.pdf' && options.pdfParser) {
      return options.pdfParser(file);
    }
    return {
      text: '',
      warning: 'Текст не извлечён: бинарный или неподдерживаемый формат. В payload попадёт metadata.'
    };
  }

  ns.fileParsers = Object.freeze({
    extensionOf,
    isSupportedFileName,
    isTextLikeFileName,
    trimTextByLimits,
    prettyJson,
    htmlToSafeText,
    binaryDocBestEffort,
    rowsToMarkdown,
    workbookToText,
    parseFileToText
  });
})(typeof window !== 'undefined' ? window : globalThis);
