import assert from 'node:assert/strict';
import { deflateSync } from 'node:zlib';
import { runBrowserAcceptanceSuite } from './browser_harness.mjs';

const PAGE_COUNT = 300;
const LAST_PAGE_MARKER = 'zircon compass verified at the southern observatory';
const FIRST_PAGE_MARKER = 'cobalt beacon verified at the northern observatory';
const FILLER = 'The local handbook describes archive routing, supply storage, and equipment care.';

function stream(bytes, dictionary = '') {
  return Buffer.concat([
    Buffer.from(`<< /Length ${bytes.length}${dictionary} >>\nstream\n`),
    bytes,
    Buffer.from('\nendstream'),
  ]);
}

// A self-contained PDF with valid cross-reference offsets. The scan contains a
// raster image only, while Flate-compressed streams carry the long PDF's text.
function fixturePdf({ scan = false } = {}) {
  const count = scan ? 1 : PAGE_COUNT;
  const pageRefs = Array.from({ length: count }, (_, index) => `${4 + index * 2} 0 R`);
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    `<< /Type /Pages /Kids [${pageRefs.join(' ')}] /Count ${count} >>`,
    scan
      ? stream(Buffer.from([128]), ' /Type /XObject /Subtype /Image /Width 1 /Height 1 /ColorSpace /DeviceGray /BitsPerComponent 8')
      : '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>',
  ];
  const resources = scan ? '/XObject << /Im1 3 0 R >>' : '/Font << /F1 3 0 R >>';
  for (let index = 0; index < count; index++) {
    const page = index + 1;
    let operators = 'q 72 0 0 72 72 650 cm /Im1 Do Q';
    if (!scan) {
      const lines = [`Field manual leaf ${page}`, ...Array(22).fill(FILLER)];
      if (page === 1) lines.push(FIRST_PAGE_MARKER);
      if (page === count) lines.push(LAST_PAGE_MARKER);
      operators = `BT /F1 10 Tf 12 TL 50 740 Td\n${lines.map(line => `(${line}) Tj T*`).join('\n')}\nET`;
    }
    objects.push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << ${resources} >> /Contents ${5 + index * 2} 0 R >>`);
    objects.push(stream(deflateSync(operators), ' /Filter /FlateDecode'));
  }
  const parts = [Buffer.from('%PDF-1.4\n%\xE2\xE3\xCF\xD3\n', 'latin1')];
  const offsets = [];
  let length = parts[0].length;
  for (const [index, object] of objects.entries()) {
    const body = Buffer.concat([Buffer.from(`${index + 1} 0 obj\n`), Buffer.from(object), Buffer.from('\nendobj\n')]);
    offsets.push(length);
    length += body.length;
    parts.push(body);
  }
  const xrefRows = offsets.map(offset => `${String(offset).padStart(10, '0')} 00000 n \n`).join('');
  parts.push(Buffer.from(`xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${xrefRows}trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${length}\n%%EOF\n`));
  return Buffer.concat(parts);
}

const storageCounts = page => page.evaluate(`(async () => ({
  documents: (await idbAllDocs()).length,
  sections: (await idbAllDocSections()).length,
  indexes: (await idbAllDocIndex()).length,
  links: (await idbAllDocLinks()).length,
}))()`);

const statusText = page => page.evaluate('document.querySelector("#documentReadingStatus").textContent');
const waitForImport = (page, timeout = 60_000) => page.waitFor('!document.querySelector("#documentReadingAdd").disabled', timeout);

function uploadPdf(page, name, bytes) {
  return page.evaluate(`(() => {
    const input = document.querySelector('#documentReadingInput');
    const bytes = Uint8Array.from(atob(${JSON.stringify(bytes.toString('base64'))}), char => char.charCodeAt(0));
    const upload = new DataTransfer();
    upload.items.add(new File([bytes], ${JSON.stringify(name)}, { type: 'application/pdf' }));
    input.files = upload.files;
    input.dispatchEvent(new Event('change', { bubbles: true }));
  })()`);
}

async function observeImportRequests(page, origin) {
  const { connection, sessionId } = page;
  const offOrigin = [];
  const modelRequests = [];
  const monitorErrors = [];
  const observe = ({ params }) => {
    const url = new URL(params.request.url);
    if (/^https?:$/.test(url.protocol) && url.origin !== origin) offOrigin.push(url.href);
    if (/\/(?:chat\/completions|embeddings)$/.test(url.pathname)) modelRequests.push(url.pathname);
  };
  const attach = event => {
    if (event.sessionId !== sessionId) return;
    const workerSession = event.params.sessionId;
    void (async () => {
      try {
        await connection.send('Network.enable', {}, workerSession);
      } catch (error) {
        monitorErrors.push(error.message);
      } finally {
        if (event.params.waitingForDebugger) {
          await connection.send('Runtime.runIfWaitingForDebugger', {}, workerSession);
        }
      }
    })().catch(error => monitorErrors.push(error.message));
  };
  connection.on('Network.requestWillBeSent', observe);
  connection.on('Target.attachedToTarget', attach);
  await connection.send('Target.setAutoAttach', { autoAttach: true, waitForDebuggerOnStart: true, flatten: true }, sessionId);
  return {
    offOrigin,
    modelRequests,
    monitorErrors,
    async stop() {
      await connection.send('Target.setAutoAttach', { autoAttach: false, waitForDebuggerOnStart: false, flatten: true }, sessionId);
      connection.off('Network.requestWillBeSent', observe);
      connection.off('Target.attachedToTarget', attach);
    },
  };
}

await runBrowserAcceptanceSuite('local PDF document import', async ({ page, origin }) => {
  await page.click('#closeSettingsBtn');
  await page.waitFor('!document.querySelector("main").inert');
  await page.click('.composer-tools-menu > summary');
  assert.ok(await page.evaluate(`document.querySelector('#documentReadingAdd').getClientRects().length > 0`));
  const pdf = fixturePdf();
  const emptyStorage = { documents: 0, sections: 0, indexes: 0, links: 0 };
  const requests = await observeImportRequests(page, origin);
  try {
    await page.evaluate(`(() => {
      const panel = document.querySelector('#documentReadingPanel');
      const status = document.querySelector('#documentReadingStatus');
      window.__pdfImportHistory = [];
      const sample = () => {
        const progress = document.querySelector('#documentReadingProgress');
        if (progress?.getClientRects().length && !progress.hidden) {
          window.__pdfImportHistory.push({
            status: status.textContent,
            max: progress.max,
            value: progress.hasAttribute('value') ? progress.value : null,
          });
        }
      };
      new MutationObserver(sample).observe(panel, { attributes: true, childList: true, characterData: true, subtree: true });
    })()`);

    await uploadPdf(page, 'field-manual.pdf', pdf);
    assert.ok(await page.evaluate(`document.querySelector('#documentReadingPanel').open`), 'show progress after file selection');
    await waitForImport(page);
    const finished = await statusText(page);
    assert.match(finished, /field-manual\.pdf.*добавлен/iu, 'a valid PDF completes import in the UI');
    await page.waitFor('document.querySelector("#documentReadingList").textContent.includes("field-manual.pdf")');
    assert.match(await page.evaluate('document.querySelector("#documentReadingList").textContent'), /Страниц:\s*300/u);
    const imported = await page.evaluate(`(async () => {
      const [doc] = await idbAllDocs();
      const sections = await idbDocSections(doc.id);
      const tail = sections.find(section => section.text.includes(${JSON.stringify(LAST_PAGE_MARKER)}));
      return {
        kind: doc.kind,
        pageCount: doc.pageCount,
        chars: sections.reduce((sum, section) => sum + section.text.length, 0),
        firstPageFound: sections.some(section => section.text.includes(${JSON.stringify(FIRST_PAGE_MARKER)})),
        tailPage: tail?.pageNumber,
      };
    })()`);
    assert.equal(imported.kind, 'pdf');
    assert.equal(imported.pageCount, PAGE_COUNT);
    assert.ok(imported.chars >= 400_000, `all long PDF content was indexed locally, found ${imported.chars} characters`);
    assert.equal(imported.firstPageFound, true);
    assert.equal(imported.tailPage, PAGE_COUNT, 'the last-page text keeps its source page');
    const progress = await page.evaluate('window.__pdfImportHistory');
    assert.ok(progress.some(item => /извлекаем текст/iu.test(item.status) &&
      item.max === PAGE_COUNT && item.value > 0 && item.value < PAGE_COUNT), 'visible import progress advances by PDF page');
    const fullStorage = await storageCounts(page);
    assert.equal(fullStorage.documents, 1);
    assert.equal(fullStorage.indexes, 1);

    // Delay opening this file until the test confirms the UI can cancel the pending read.
    await page.evaluate(`(() => {
      const original = FileReader.prototype.readAsArrayBuffer;
      window.__restorePdfReader = () => {
        FileReader.prototype.readAsArrayBuffer = original;
        delete window.__restorePdfReader;
      };
      FileReader.prototype.readAsArrayBuffer = function (file) {
        if (file.name !== 'cancel-manual.pdf') return original.call(this, file);
        window.__pdfReadPending = true;
      };
    })()`);
    await uploadPdf(page, 'cancel-manual.pdf', pdf);
    try {
      await page.waitFor(`window.__pdfReadPending === true &&
        document.querySelector('#documentReadingProgress')?.getClientRects().length > 0 &&
        /читаем|чтени/iu.test(document.querySelector('#documentReadingStatus').textContent)`);
      await page.click('#documentReadingCancel');
      await waitForImport(page);
    } finally {
      await page.evaluate('window.__restorePdfReader?.()');
    }
    assert.match(await statusText(page), /отменен[ао]/iu);
    assert.deepEqual(await storageCounts(page), fullStorage, 'cancelled PDF adds no cache records');

    // Cancel after a real page and suppress only graceful termination to model an unresponsive worker.
    await page.evaluate(`(() => {
      const panel = document.querySelector('#documentReadingPanel');
      const progress = document.querySelector('#documentReadingProgress');
      const status = document.querySelector('#documentReadingStatus');
      const cancel = document.querySelector('#documentReadingCancel');
      const original = Worker.prototype.postMessage;
      const probe = { page: 0, ignoredTermination: false };
      Worker.prototype.postMessage = function (message, ...args) {
        if (probe.page > 0 && message?.action === 'Terminate') {
          probe.ignoredTermination = true;
          return;
        }
        return original.call(this, message, ...args);
      };
      const observer = new MutationObserver(() => {
        if (!/извлекаем текст/iu.test(status.textContent) || progress.hidden || cancel.hidden ||
            cancel.disabled || progress.value <= 0 || progress.value >= progress.max) return;
        observer.disconnect();
        probe.page = progress.value;
        cancel.click();
      });
      observer.observe(panel, { attributes: true, childList: true, characterData: true, subtree: true });
      window.__pdfCancelProbe = probe;
      window.__restorePdfWorker = () => {
        observer.disconnect();
        Worker.prototype.postMessage = original;
        delete window.__restorePdfWorker;
      };
    })()`);
    try {
      await uploadPdf(page, 'cancel-extraction.pdf', pdf);
      await waitForImport(page, 10_000);
      const probe = await page.evaluate('window.__pdfCancelProbe');
      assert.ok(probe.page > 0, 'cancel fires after PDF.js extracts a real page');
      assert.equal(probe.ignoredTermination, true, 'cancel completes without a graceful worker termination reply');
    } finally {
      await page.evaluate('window.__restorePdfWorker?.()');
    }
    assert.match(await statusText(page), /отменен[ао]/iu);
    assert.deepEqual(await storageCounts(page), fullStorage, 'cancel during extraction adds no cache records');
    assert.equal(await page.evaluate(`document.querySelector('#documentReadingCancel').hidden &&
      document.querySelector('#documentReadingProgress').hidden &&
      !document.querySelector('#documentReadingList button').disabled`), true, 'the panel is ready for the next action');

    await page.click('#documentReadingList button[aria-label="Удалить документ field-manual.pdf"]');
    await page.waitFor('!document.querySelector("#documentReadingList").textContent.includes("field-manual.pdf")');
    assert.deepEqual(await storageCounts(page), emptyStorage, 'one click deletes the PDF, its sections and index');

    await uploadPdf(page, 'scan.pdf', fixturePdf({ scan: true }));
    await waitForImport(page);
    const scanStatus = await statusText(page);
    assert.match(scanStatus, /скан.*текстов.{0,4} сло|OCR/iu, 'a scan explains the text-layer limitation');
    assert.deepEqual(await storageCounts(page), emptyStorage);

    await uploadPdf(page, 'broken.pdf', Buffer.from('%PDF-1.4\ntruncated data'));
    await waitForImport(page);
    const brokenStatus = await statusText(page);
    assert.match(brokenStatus, /поврежд|некорректн|открыть PDF/iu, 'a corrupt PDF reports a distinct actionable error');
    assert.notEqual(brokenStatus, scanStatus);
    assert.deepEqual(await storageCounts(page), emptyStorage);
    assert.deepEqual(requests.monitorErrors, [], 'the network monitor starts before worker code runs');
    assert.deepEqual(requests.offOrigin, [], 'PDF imports make no external network requests');
    assert.deepEqual(requests.modelRequests, [], 'PDF import does not call the model');
  } finally {
    await requests.stop();
  }
  return ['300-page PDF text and last-page metadata', 'visible import progress', 'cancel during reading and extraction without writes', 'one-click deletion',
    'scan and corrupt PDF leave no cache', 'no external requests or model calls'];
});
