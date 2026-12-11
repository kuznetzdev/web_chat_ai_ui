import assert from 'node:assert/strict';
import { runBrowserAcceptanceSuite } from './browser_harness.mjs';

await runBrowserAcceptanceSuite('ui-pr3-regression', async ({ page }) => {
  const meter = await page.evaluate(`(() => {
    const indicator = document.querySelector('#contextWindowIndicator');
    const label = document.querySelector('#contextWindowTokens');
    return {
      hidden: indicator?.hidden,
      text: label?.textContent || '',
      visible: Boolean(label?.getClientRects().length),
    };
  })()`);
  assert.equal(meter.hidden, false, 'chat context meter should be visible');
  assert.equal(meter.visible, true, 'meter label should have visible geometry');
  assert.match(meter.text, /^≈.+ токенов · ≈.+ токенов · \d+%$/, 'meter should show readable usage, budget and percentage');
  assert.doesNotMatch(meter.text, /\?/, 'meter label must not expose placeholder question marks');

  assert.equal(await page.evaluate(`document.querySelector('#profileKeyStorageStatus')?.dataset.state`), 'session');
  await page.setChecked('#profileSaveKeyToggle', true);
  assert.equal(await page.evaluate(`document.querySelector('#profileKeyStorageStatus')?.dataset.state`), 'pending');
  await page.setChecked('#profileSaveKeyToggle', false);
  assert.equal(await page.evaluate(`document.querySelector('#profileKeyStorageStatus')?.dataset.state`), 'session');

  await page.evaluate(`(() => {
    const select = document.querySelector('#authModeSelect');
    select.value = 'none';
    select.dispatchEvent(new Event('change', { bubbles: true }));
  })()`);
  assert.equal(await page.evaluate(`document.querySelector('#profileKeyStorageStatus')?.dataset.state`), 'empty');
  assert.equal(await page.evaluate(`document.querySelector('#apiKey')?.value`), '');

  await page.evaluate(`(() => {
    const select = document.querySelector('#authModeSelect');
    select.value = 'bearer';
    select.dispatchEvent(new Event('change', { bubbles: true }));
  })()`);
  await page.fill('#apiKey', 'temporary-test-key');
  assert.equal(await page.evaluate(`document.querySelector('#profileKeyStorageStatus')?.dataset.state`), 'session');
  return ['visible meter label', 'session/pending/empty key-status transitions', 'no-auth key clearing'];
});
