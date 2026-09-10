import { fileURLToPath } from 'node:url';

import assert from 'node:assert/strict';

import { runBrowserAcceptanceSuite } from './browser_harness.mjs';

export async function runSuite() {
  await runBrowserAcceptanceSuite('toast deduplication and cap', async ({ page }) => {
    await page.evaluate(`document.querySelector('#toastBox')?.replaceChildren()`);

    const reused = await page.evaluate(`(() => {
      toast('  Повторяемое сообщение  ', 'ERROR', 90);
      const first = document.querySelector('#toastBox .toast');
      toast('Повторяемое сообщение', 'error', 320);
      const second = document.querySelector('#toastBox .toast');
      return {
        sameNode: first === second,
        count: document.querySelectorAll('#toastBox .toast').length,
        role: second?.getAttribute('role') || '',
        key: second?.dataset.toastKey || '',
        visualEmphasis: second?.classList.contains('toast-reannounce') || false,
        text: second?.textContent?.trim() || '',
      };
    })()`);
    assert.deepEqual(reused, {
      sameNode: true,
      count: 1,
      role: 'alert',
      key: 'error:Повторяемое сообщение',
      visualEmphasis: true,
      text: 'Повторяемое сообщение',
    });

    await page.evaluate(`new Promise((resolve) => setTimeout(resolve, 120))`);
    assert.equal(await page.evaluate(`document.querySelectorAll('#toastBox .toast').length`), 1, 'reused toast lifetime must be reset');

    const expiryWindow = await page.evaluate(`(async () => {
      document.querySelector('#toastBox')?.replaceChildren();
      toast('expiry-window', 'info', 20);
      await new Promise((resolve) => setTimeout(resolve, 50));
      toast('expiry-window', 'info', 500);
      return { count: document.querySelectorAll('#toastBox .toast').length };
    })()`);
    assert.deepEqual(expiryWindow, { count: 1 }, 'expired toast must not leave a fading duplicate node');

    const capped = await page.evaluate(`(() => {
      document.querySelector('#toastBox')?.replaceChildren();
      toast('one', 'info', 5000);
      toast('two', 'warn', 5000);
      toast('three', 'success', 5000);
      toast('one', 'info', 5000);
      toast('four', 'error', 5000);
      const nodes = [...document.querySelectorAll('#toastBox .toast')];
      const first = nodes[0]?.textContent?.trim() || '';
      return { count: nodes.length, first, texts: nodes.map((node) => node.textContent.trim()) };
    })()`);
    assert.deepEqual(capped, { count: 3, first: 'one', texts: ['one', 'three', 'four'] });

    const geometry = {};
    for (const viewport of [
      { width: 1366, height: 768, mobile: false },
      { width: 390, height: 844, mobile: true, deviceScaleFactor: 2 },
    ]) {
      await page.setViewport(viewport);
      geometry[viewport.width] = await page.evaluate(`(() => {
        const box = document.querySelector('#toastBox')?.getBoundingClientRect();
        const nodes = [...document.querySelectorAll('#toastBox .toast')].map((node) => node.getBoundingClientRect());
        return {
          box: box ? { left: box.left, right: box.right, width: box.width } : null,
          inside: nodes.every((node) => node.left >= 0 && node.right <= innerWidth + 1),
        };
      })()`);
    }
    assert.equal(geometry[1366].inside, true);
    assert.equal(geometry[390].inside, true);

    await page.click('#toastBox .toast');
    await page.waitFor('document.querySelectorAll("#toastBox .toast").length < 3');
    page.assertNoBrowserErrors();
    return ['toast deduplication/reuse', 'toast cap', 'toast geometry', 'toast dismiss'];
  });
}

if (process.argv[1] === fileURLToPath(import.meta.url)) await runSuite();
