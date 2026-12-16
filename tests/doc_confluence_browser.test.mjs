import assert from 'node:assert/strict';
import { runBrowserAcceptanceSuite } from './browser_harness.mjs';
import { confluenceExport, confluenceZip } from './doc_confluence_fixture.mjs';

function upload(page, filename, bytes) {
  return page.evaluate(`(() => {
    const input = document.querySelector('#documentReadingInput');
    const content = Uint8Array.from(atob(${JSON.stringify(bytes.toString('base64'))}), char => char.charCodeAt(0));
    const transfer = new DataTransfer();
    transfer.items.add(new File([content], ${JSON.stringify(filename)}, { type: 'application/zip' }));
    input.files = transfer.files;
    input.dispatchEvent(new Event('change', { bubbles: true }));
  })()`);
}

const status = page => page.evaluate('document.querySelector("#documentReadingStatus").textContent');
const waitForImport = page => page.waitFor('!document.querySelector("#documentReadingAdd").disabled');
const persistedIds = page => page.evaluate(`(async () => Promise.all([
  idbAllDocs(), idbAllDocSections(), idbAllDocIndex(), idbAllDocLinks(),
].map(async rows => (await rows).map(row => row.id))))()`);

await runBrowserAcceptanceSuite('Confluence HTML ZIP document import', async ({ page }) => {
  await page.click('#closeSettingsBtn');
  await page.waitFor('!document.querySelector("main").inert');
  await page.click('.composer-tools-menu > summary');
  await page.click('#documentReadingPanel > summary');
  const acceptance = await page.evaluate('document.querySelector("#documentReadingInput").accept.split(",").includes(".zip")');
  assert.equal(acceptance, true);

  await upload(page, 'ops.zip', confluenceExport());
  await waitForImport(page);
  assert.match(await status(page), /ops\.zip.*добавлен/iu);
  assert.match(await status(page), /Страниц импортировано: 2\. HTML-файлов без распознанного текста: 1\./u);
  await page.waitFor('document.querySelector("#documentReadingList").textContent.includes("ops.zip")');
  assert.match(await page.evaluate('document.querySelector("#documentReadingList").textContent'), /Страниц в индексе:\s*2.*пропущено HTML:\s*1/u);
  const imported = await page.evaluate(`(async () => {
    const [document] = await idbAllDocs();
    const sections = await idbDocSections(document.id);
    const [index] = await idbDocIndex(document.id);
    const result = window.LocalChatAI.docProtocol.runAction([{ document, sections, index }], { action: 'search', query: 'резервмаркер' });
    return { kind: document.kind, pageCount: document.pageCount, emptyPageCount: document.emptyPageCount, heading: result.matches[0].heading };
  })()`);
  assert.deepEqual(imported, { kind: 'confluence', pageCount: 2, emptyPageCount: 1, heading: 'Восстановление & проверка › Команды 🚀' });
  const before = await persistedIds(page);
  assert.equal(before[0].length, 1);
  assert.equal(before[2].length, 1);

  await upload(page, 'bad.zip', confluenceZip([
    ['Valid.html', '<div class="wiki-content">valid page</div>'],
    ['Broken.html', '<div class="wiki-content">broken page</div>', { size: 1 }],
  ]));
  await waitForImport(page);
  assert.match(await status(page), /распаковки ZIP/iu);
  assert.deepEqual(await persistedIds(page), before, 'corruption on a later page leaves all stores intact');

  // Keep the real extraction worker and cancel through the UI on its first progress event.
  await page.evaluate(`(() => {
    const original = Worker.prototype.postMessage;
    Worker.prototype.postMessage = function (input, ...args) {
      if (input.archive?.name === 'cancel.zip') {
        const onMessage = this.onmessage;
        this.onmessage = event => {
          onMessage.call(this, event);
          if (event.data.progress?.phase === 'extracting' && event.data.progress.completed === 1) {
            document.querySelector('#documentReadingCancel').click();
          }
        };
      }
      return original.call(this, input, ...args);
    };
    window.__restoreConfluenceWorker = () => { Worker.prototype.postMessage = original; };
  })()`);
  try {
    await upload(page, 'cancel.zip', confluenceExport());
    await waitForImport(page);
    assert.match(await status(page), /отменен[ао]/iu);
    assert.deepEqual(await persistedIds(page), before, 'cancel during extraction leaves all stores intact');
  } finally {
    await page.evaluate('window.__restoreConfluenceWorker()');
  }
});
