(function initDocuments(global) {
  'use strict';

  const ns = global.LocalChatAI = global.LocalChatAI || {};
  const EXTENSIONS = /\.(?:md|markdown|mdx|txt|html?|docx|pdf)$/i;

  async function saveDocument({ id, chatId = '', projectId = '', name, kind, mimeType, text, versionHash, contentHash = '', requireChat = false }) {
    if (typeof id !== 'string' || !id.trim() || typeof versionHash !== 'string' || !versionHash.trim()) {
      throw new TypeError('Для сохранения документа нужны идентификатор и версия.');
    }
    if (typeof chatId !== 'string' || typeof projectId !== 'string' || (!chatId.trim() && !projectId.trim())) {
      throw new TypeError('Укажите чат или проект для локального документа.');
    }

    const { sections, links, warning, kind: docKind, sectionVersion } = ns.docSections.sectionizeDocument({
      id, name, kind, mimeType, text, versionHash,
    });
    if (warning) return { document: null, warning };

    const index = ns.docIndex.buildIndex({ docId: id, versionHash, sections });
    const document = {
      id, chatId, projectId, name: String(name || ''), kind: docKind, versionHash, contentHash,
      sectionVersion, sectionCount: sections.length, updatedAt: nowIso(),
    };
    await idbPutDocumentVersion(document, { sections, index, links, requireChat });
    return { document, warning: null };
  }

  async function importFile(file, { chatId, projectId }) {
    if (!EXTENSIONS.test(file.name)) throw new Error('Выберите файл Markdown, TXT, HTML или DOCX.');
    if (file.size > MAX_OFFICE_PARSE_BYTES) throw new Error('Файл превышает лимит 25 МБ.');
    const kind = ns.docSections.detectDocKind(file.name, file.type);
    const id = uid('doc');
    const info = { id, chatId, projectId, name: file.name, kind, mimeType: file.type, versionHash: id, requireChat: true };
    if (kind === 'pdf') return saveDocument(info);
    const parsed = kind === 'docx' ? await ns.fileParsers.parseFileToText(file) : { text: await file.text() };
    if (!parsed.text?.trim() && parsed.warning) throw new Error(`Не удалось извлечь текст из файла «${file.name}».`);
    const result = await saveDocument({ ...info, text: parsed.text });
    return { ...result, extractionWarning: parsed.warning || '' };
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
