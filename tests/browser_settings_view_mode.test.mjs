import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';

import { assertSettingsCategoryNavigation, assertStageFiveQuickActions } from './browser_acceptance_checks.mjs';
import { runBrowserAcceptanceSuite } from './browser_harness.mjs';

export async function runSuite() {
  await runBrowserAcceptanceSuite('settings category navigation', async ({ page, origin }) => {
    for (const width of [320,390]) {
      await page.setViewport({width,height:740,mobile:true});
      await page.evaluate(`document.querySelector('#settingsNavConnection').click()`);
      await page.waitFor(`document.querySelector('#editProfileBtn').getClientRects().length > 0`);
      const fits = await page.evaluate(`(() => {
        const box = document.querySelector('.settings-box');
        const rect = document.querySelector('#editProfileBtn').getBoundingClientRect();
        return rect.right <= innerWidth && box.scrollWidth <= box.clientWidth + 1;
      })()`);
      assert.ok(fits, 'profile actions must stay inside '+width+'px');
      await page.click('#editProfileBtn');
      await page.waitFor(`document.querySelector('#profileEditorSaveBtn').getClientRects().length > 0`);
      await page.evaluate(`toast('Проверка уведомления', 'success', 5000)`);
      assert.ok(await page.evaluate(`document.querySelector('#toastBox').getBoundingClientRect().bottom <= document.querySelector('#profileEditorActions').getBoundingClientRect().top`), 'notification must not cover editor actions');
      assert.ok(await page.evaluate(`(() => {
        const save=document.querySelector('#profileEditorSaveBtn');
        const cancel=document.querySelector('#profileEditorCancelBtn');
        return getComputedStyle(save).backgroundColor !== getComputedStyle(cancel).backgroundColor &&
          [save,cancel].every(btn=>btn.getBoundingClientRect().right <= innerWidth);
      })()`), 'editor primary must differ from cancel');
      await page.click('#profileEditorCancelBtn');
      await page.click('.settings-category-back');
    }
    await page.setViewport({width:1366,height:900,mobile:false});
    await assertSettingsCategoryNavigation(page, origin);
    await assertStageFiveQuickActions(page, origin);
    return ['assertSettingsCategoryNavigation', 'assertStageFiveQuickActions'];
  });
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  runSuite().catch((error) => {
    console.error(error);
    process.exitCode = 1;
  });
}
