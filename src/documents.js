(function initDocuments(global) {
  'use strict';

  const ns = global.LocalChatAI = global.LocalChatAI || {};
  const EXTENSIONS = /\.(?:md|markdown|mdx|txt|html?|docx|pdf|zip)$/i;
  const scriptUrl = global.document?.currentScript?.src;

  function validateIdentity({ id, versionHash, chatId = '', projectId = '' }) {
    if (typeof id !== 'string' || !id.trim() || typeof versionHash !== 'string' || !versionHash.trim()) {
      throw new TypeError('Для сохранения документа нужны идентификатор и версия.');
    }
    if (typeof chatId !== 'string' || typeof projectId !== 'string' || (!chatId.trim() && !projectId.trim())) {
      throw new TypeError('Укажите чат или проект для локального документа.');
    }
  }

  async function storePrepared({ id, chatId = '', projectId = '', name, versionHash, contentHash = '', requireChat = false, pdf },
    { sections, links, warning, kind, sectionVersion, index, pageCount, emptyPageCount }, { signal, onProgress } = {}) {
    signal?.throwIfAborted();
    if (warning) return { document: null, warning };
    const document = {
      id, chatId, projectId, name: String(name || ''), kind, versionHash, contentHash,
      sectionVersion, sectionCount: sections.length, updatedAt: nowIso(),
    };
    if (pdf) {
      document.pageCount = pdf.pageCount;
      document.emptyPageCount = pdf.emptyPageCount;
    }
    if (kind === 'confluence') {
      document.pageCount = pageCount;
      document.emptyPageCount = emptyPageCount;
    }
    onProgress?.({ phase: 'saving' });
    await idbPutDocumentVersion(document, { sections, index, links, requireChat, signal });
    return { document, warning: null };
  }

  async function saveDocument(info) {
    validateIdentity(info);
    const result = ns.docSections.sectionizeDocument(info);
    if (!result.warning) result.index = ns.docIndex.buildIndex({ docId: info.id, versionHash: info.versionHash, sections: result.sections });
    return storePrepared(info, result);
  }

  function prepareInWorker(input, { signal, onProgress }) {
    signal?.throwIfAborted();
    return new Promise((resolve, reject) => {
      const worker = new Worker(new URL('doc_import_worker.js', scriptUrl));
      function finish(error, result) {
        worker.terminate();
        signal?.removeEventListener('abort', cancel);
        if (error) reject(error);
        else resolve(result);
      }
      const cancel = () => finish(signal.reason);
      signal?.addEventListener('abort', cancel, { once: true });
      worker.onmessage = ({ data }) => {
        if (data.progress) onProgress?.(data.progress);
        else finish(data.error ? new Error(data.error) : null, data.result);
      };
      worker.onerror = event => { event.preventDefault(); finish(new Error('Не удалось подготовить индекс документа.')); };
      worker.onmessageerror = () => finish(new Error('Не удалось получить данные документа из фоновой обработки.'));
      try { worker.postMessage(input); } catch (error) { finish(error); }
    });
  }

  async function importFile(file, { chatId, projectId, signal, onProgress }) {
    signal?.throwIfAborted();
    if (!EXTENSIONS.test(file.name)) throw new Error('Выберите файл PDF, Markdown, TXT, HTML, DOCX или HTML-экспорт Confluence в ZIP.');
    const kind = /\.zip$/i.test(file.name) ? 'confluence' : ns.docSections.detectDocKind(file.name, file.type);
    if (kind === 'docx' && file.size > MAX_OFFICE_PARSE_BYTES) throw new Error('DOCX превышает лимит локального парсера 25 МБ.');
    const id = uid('doc');
    const info = { id, chatId, projectId, name: file.name, kind, mimeType: file.type, versionHash: id, requireChat: true };
    validateIdentity(info);
    onProgress?.({ phase: 'reading' });
    let input, extractionWarning = '';
    if (kind === 'pdf') {
      const { pages, pageCount, emptyPageCount } = await ns.docPdf.extractPages(file, { signal, onProgress });
      info.pdf = { pageCount, emptyPageCount };
      input = { ...info, pages };
      if (emptyPageCount > 0) extractionWarning = `Страниц без извлеченного текста: ${emptyPageCount} из ${pageCount}.`;
    } else if (kind === 'confluence') {
      input = { ...info, archive: file };
    } else {
      const parsed = kind === 'docx' ? await ns.fileParsers.parseFileToText(file) : { text: await file.text() };
      if (!parsed.text?.trim() && parsed.warning) throw new Error(`Не удалось извлечь текст из файла «${file.name}».`);
      extractionWarning = parsed.warning || '';
      input = { ...info, text: parsed.text };
    }
    const prepared = await prepareInWorker(input, { signal, onProgress });
    if (kind === 'confluence' && prepared.emptyPageCount) {
      extractionWarning = `Страниц импортировано: ${prepared.pageCount}. HTML-файлов без распознанного текста: ${prepared.emptyPageCount}.`;
    }
    const result = await storePrepared(info, prepared, { signal, onProgress });
    return { ...result, extractionWarning };
  }

  function listChatDocuments(scope) {
    return idbReadChatDocuments(scope, false);
  }

  async function loadChatSnapshot(scope) {
    const records = await idbReadChatDocuments(scope, true);
    for (const record of records) {
      const { document, sections, index } = record;
      if (document.sectionCount !== sections.length || !index) {
        throw new Error('Индекс локального документа неполон. Добавьте документ заново.');
      }
      sections.sort((left, right) => left.index - right.index);
    }
    return records;
  }

  ns.documents = Object.freeze({ saveDocument, importFile, listChatDocuments, loadChatSnapshot });
})(typeof window !== 'undefined' ? window : globalThis);
