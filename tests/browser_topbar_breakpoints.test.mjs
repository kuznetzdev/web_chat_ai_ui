import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';

import { closeTransientUi, configureMockConnection, runBrowserAcceptanceSuite } from './browser_harness.mjs';

const VIEWPORTS = [
  { width: 390, height: 844, mobile: true, deviceScaleFactor: 2 },
  { width: 768, height: 1024, mobile: true, deviceScaleFactor: 2 },
  { width: 820, height: 1024, mobile: true, deviceScaleFactor: 2 },
  { width: 912, height: 900, mobile: false },
  { width: 1024, height: 768, mobile: false },
  { width: 1440, height: 900, mobile: false },
];

export async function runSuite() {
  await runBrowserAcceptanceSuite('topbar breakpoint regressions', async ({ page, origin }) => {
    await configureMockConnection(page, origin);
    await closeTransientUi(page);

    for (const viewport of VIEWPORTS) {
      await page.setViewport(viewport);
      await page.fill('#topModelSearchInput', '');
      await page.waitFor('!document.querySelector("#topModelSearchResults")?.hidden', 5_000);
      const picker = await page.evaluate(`(() => {
        const results = document.querySelector('#topModelSearchResults');
        const option = results?.querySelector('[data-model-pick]');
        const rect = option?.getBoundingClientRect();
        const hit = rect ? document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2) : null;
        return {
          width: window.innerWidth,
          overflow: getComputedStyle(document.querySelector('.top-actions')).overflow,
          pickerWidth: document.querySelector('#topModelPicker')?.getBoundingClientRect().width || 0,
          resultsWidth: results?.getBoundingClientRect().width || 0,
          visible: Boolean(rect && rect.width > 0 && rect.height > 0),
          hit: Boolean(hit && (hit === option || option.contains(hit))),
          fitsViewport: Boolean(rect && rect.left >= 0 && rect.right <= window.innerWidth + 1),
        };
      })()`);
      assert.equal(picker.visible, true, `model picker must remain visible at ${viewport.width}`);
      assert.equal(picker.hit, true, `model picker option must remain clickable at ${viewport.width}: ${JSON.stringify(picker)}`);
      assert.equal(picker.fitsViewport, true, `model picker option must fit viewport at ${viewport.width}`);
      assert.notEqual(picker.overflow, 'hidden', `top actions must not clip model picker at ${viewport.width}`);
      if (viewport.width >= 912) {
        assert.ok(picker.pickerWidth >= 280, `desktop model picker must be at least 280px at ${viewport.width}: ${JSON.stringify(picker)}`);
        assert.ok(picker.resultsWidth >= 360, `desktop model result panel must be at least 360px at ${viewport.width}: ${JSON.stringify(picker)}`);
      }
      if (viewport.width === 390) {
        assert.ok(picker.pickerWidth >= 270, `mobile model picker must keep a usable 270px target at 390: ${JSON.stringify(picker)}`);
      }

      if (viewport.width === 768 || viewport.width === 820) {
        await page.evaluate(`(() => {
          document.querySelector('#topModelSearchInput')?.blur();
          document.querySelector('#openSidebarBtn')?.click();
          return true;
        })()`);
        await page.waitFor('document.querySelector("#sidebar")?.classList.contains("open")', 5_000);
        await page.evaluate(`(() => {
          const button = Array.from(document.querySelectorAll('[data-chat-menu]')).find((node) => node.getClientRects().length > 0);
          if (!button) throw new Error('Visible chat menu trigger is missing');
          button.click();
          return true;
        })()`);
        await page.waitFor('!document.querySelector("#chatMenuDropdown")?.classList.contains("hidden")', 5_000);
        await page.click('#chatMenuDropdown [data-chat-menu-action="tags"]');
        await page.waitFor('!document.querySelector("#chatTagEditor")?.classList.contains("hidden")', 5_000);
        const tags = await page.evaluate(`(() => {
          const editor = document.querySelector('#chatTagEditor');
          const rect = editor?.getBoundingClientRect();
          const style = editor ? getComputedStyle(editor) : null;
          const topbar = document.querySelector('.topbar')?.getBoundingClientRect();
          return {
            width: rect?.width || 0,
            height: rect?.height || 0,
            display: style?.display || '',
            topbarHeight: topbar?.height || 0,
            noPageOverflow: document.documentElement.scrollWidth <= window.innerWidth + 1,
          };
        })()`);
        assert.equal(tags.width > 0 && tags.height > 0, true, `tag editor must be reachable at ${viewport.width}: ${JSON.stringify(tags)}`);
        assert.equal(tags.display, 'grid', `tag editor must use its compact row at ${viewport.width}`);
        assert.equal(tags.noPageOverflow, true, `tag editor must not overflow at ${viewport.width}`);
        await closeTransientUi(page);
        await page.click('#closeSidebarBtn');
      }
    }
    page.assertNoBrowserErrors();
    console.log(JSON.stringify({ ok: true, suite: 'topbar breakpoint regressions', origin, viewports: VIEWPORTS.map(({ width }) => width) }, null, 2));
  });
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  await runSuite();
}
