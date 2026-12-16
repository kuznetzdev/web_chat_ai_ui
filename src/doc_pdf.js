'use strict';
// Извлечение существующего текстового слоя PDF из локального Blob.
(function initDocPdf(global) {
  const ns = global.LocalChatAI = global.LocalChatAI || {};
  const scriptUrl = global.document?.currentScript?.src;
  const assets = scriptUrl ? new URL('../assets/vendor/pdfjs/', scriptUrl) : null;
  const passwordMessage = 'PDF зашифрован. Выберите копию без защиты паролем.';

  function readBytes(file, { signal, onProgress }) {
    const report = completed => onProgress?.({ phase: 'reading', completed, total: file.size });
    report(0);
    signal?.throwIfAborted();
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      const abort = () => {
        reject(signal.reason);
        reader.abort();
      };
      const fail = cause => reject(new Error('Не удалось прочитать файл PDF.', { cause }));
      const cleanup = () => signal?.removeEventListener('abort', abort);
      reader.onload = () => {
        try {
          const data = new Uint8Array(reader.result);
          report(file.size);
          resolve(data);
        } catch (error) {
          reject(error);
        }
      };
      reader.onerror = () => fail(reader.error);
      reader.onprogress = event => {
        if (event.loaded >= file.size) return;
        try {
          report(event.loaded);
        } catch (error) {
          reject(error);
          reader.abort();
        }
      };
      reader.onloadend = cleanup;
      signal?.addEventListener('abort', abort, { once: true });
      try {
        reader.readAsArrayBuffer(file);
      } catch (error) {
        cleanup();
        fail(error);
      }
    });
  }

  function textFromItems(items) {
    const parts = [];
    for (const item of items) {
      if (typeof item.str !== 'string') continue;
      parts.push(item.str);
      if (item.hasEOL) parts.push('\n');
    }
    return parts.join('').trim();
  }

  async function loadPdfJs() {
    try {
      if (!assets || assets.origin !== global.location.origin) {
        throw new Error('Expected local PDF.js assets.');
      }
      return await import(new URL('build/pdf.min.mjs', assets).href);
    } catch (cause) {
      throw new Error('Не удалось загрузить локальный модуль чтения PDF.', { cause });
    }
  }

  async function openPdf(task) {
    try {
      return await task.promise;
    } catch (cause) {
      const message = cause?.name === 'PasswordException'
        ? passwordMessage
        : 'Не удалось открыть PDF. Файл поврежден или имеет неподдерживаемый формат.';
      throw new Error(message, { cause });
    }
  }

  async function readPages(pdf, { signal, onProgress }) {
    const pages = [];
    const pageCount = pdf.numPages;
    let emptyPageCount = 0;
    onProgress?.({ phase: 'extracting', completed: 0, total: pageCount });
    for (let pageNumber = 1; pageNumber <= pageCount; pageNumber++) {
      signal?.throwIfAborted();
      let page;
      let text;
      try {
        page = await pdf.getPage(pageNumber);
        signal?.throwIfAborted();
        const content = await page.getTextContent();
        signal?.throwIfAborted();
        text = textFromItems(content.items);
      } catch (cause) {
        signal?.throwIfAborted();
        throw new Error(`Не удалось извлечь текст со страницы ${pageNumber} PDF.`, { cause });
      } finally {
        page?.cleanup();
      }
      pages.push({ pageNumber, text });
      if (!text) emptyPageCount++;
      onProgress?.({ phase: 'extracting', completed: pageNumber, total: pageCount });
    }
    signal?.throwIfAborted();
    return { pages, pageCount, emptyPageCount };
  }

  async function extractPages(file, { signal, onProgress } = {}) {
    signal?.throwIfAborted();
    const data = await readBytes(file, { signal, onProgress });
    signal?.throwIfAborted();

    let port;
    let worker;
    let task;
    let workerFailed = false;
    let failed = false;
    let rejectStopped;
    const stopped = new Promise((_, reject) => {
      rejectStopped = reject;
    });
    const abort = () => rejectStopped(signal.reason);
    const onWorkerError = event => {
      workerFailed = true;
      event.preventDefault();
      rejectStopped(new Error('Локальный обработчик PDF завершился с ошибкой.', { cause: event.error }));
    };
    signal?.addEventListener('abort', abort, { once: true });
    const extract = async pdfjs => {
      task = pdfjs.getDocument({
        data,
        worker,
        cMapUrl: new URL('cmaps/', assets).href,
        standardFontDataUrl: new URL('standard_fonts/', assets).href,
        useWorkerFetch: true,
        useSystemFonts: false,
        useWasm: false,
        disableFontFace: true,
        disableWorkerRendering: true,
        enableXfa: false,
        stopAtErrors: true,
      });
      const pdf = await openPdf(task);
      signal?.throwIfAborted();
      // Пароль для открытия может быть пустым, но файл все равно зашифрован.
      if (await pdf.getPermissions() !== null) throw new Error(passwordMessage);
      signal?.throwIfAborted();
      return readPages(pdf, { signal, onProgress });
    };
    try {
      const pdfjs = await Promise.race([stopped, loadPdfJs()]);
      signal?.throwIfAborted();
      try {
        port = new Worker(new URL('build/pdf.worker.min.mjs', assets), { type: 'module' });
      } catch (cause) {
        throw new Error('Не удалось запустить локальный обработчик PDF.', { cause });
      }
      port.addEventListener('error', onWorkerError, { once: true });
      worker = new pdfjs.PDFWorker({ port });
      return await Promise.race([stopped, extract(pdfjs)]);
    } catch (error) {
      failed = true;
      throw error;
    } finally {
      try {
        // При отмене или сбое не ждем, пока занятой worker подтвердит Terminate.
        if (task) await Promise.race([stopped, task.destroy()]);
      } catch (error) {
        if (!failed) throw error;
        if (!signal?.aborted && !workerFailed) console.warn('Не удалось завершить чтение PDF.', error);
      } finally {
        signal?.removeEventListener('abort', abort);
        port?.removeEventListener('error', onWorkerError);
        port?.terminate();
        worker?.destroy();
      }
    }
  }

  ns.docPdf = { extractPages };
})(window);
