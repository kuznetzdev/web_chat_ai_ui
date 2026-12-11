import assert from 'node:assert/strict';
import { runBrowserAcceptanceSuite } from './browser_harness.mjs';

await runBrowserAcceptanceSuite('ui-pr3-regression', async ({ page, origin }) => {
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

  await page.click('#createProfileBtn');
  await page.fill('#profileName', 'No auth transition');
  await page.fill('#baseUrl', origin);
  await page.click('#profileEditorSaveBtn');
  await page.waitFor(`window.LocalChatAI.app.state.profiles.some(profile => profile.name === 'No auth transition' && profile.authMode === 'none') && document.querySelector('#settingsPanel').dataset.profileEditorMode === 'view'`);
  await page.click('#editProfileBtn');
  await page.evaluate(`(() => {
    const select = document.querySelector('#authModeSelect');
    select.value = 'bearer';
    select.dispatchEvent(new Event('change', { bubbles: true }));
  })()`);
  await page.fill('#apiKey', 'synthetic-transition-key');
  assert.equal(await page.evaluate(`document.querySelector('#profileKeyStorageStatus')?.dataset.state`), 'session', 'new bearer key must show its session-only status even if the saved profile is no-auth');
  await page.setChecked('#profileSaveKeyToggle', true);
  assert.equal(await page.evaluate(`document.querySelector('#profileKeyStorageStatus')?.dataset.state`), 'pending', 'new bearer key must show pending storage');
  await page.click('#profileEditorSaveBtn');
  await page.waitFor(`window.LocalChatAI.app.state.profiles.some(profile => profile.name === 'No auth transition' && profile.authMode === 'bearer' && profile.saveKey) && document.querySelector('#settingsPanel').dataset.profileEditorMode === 'view'`);
  assert.equal(await page.evaluate(`document.querySelector('#profileKeyStorageStatus')?.dataset.state`), 'saved');
  await page.click('#editProfileBtn');
  await page.fill('#baseUrl', `${origin}/different/v1`);
  const changedUrlStatus = await page.evaluate(`({state: document.querySelector('#profileKeyStorageStatus').dataset.state, text: document.querySelector('#profileKeyStorageStatus').textContent})`);
  assert.equal(changedUrlStatus.state, 'pending');
  assert.match(changedUrlStatus.text, /введите.*ключ/i, 'a changed endpoint must require the old key to be re-entered');
  await page.fill('#apiKey', '');
  await page.fill('#apiKey', 'synthetic-transition-key');
  assert.equal(await page.evaluate(`document.querySelector('#profileKeyStorageStatus')?.dataset.state`), 'pending', 'the key for a new URL is pending until saved');
  await page.evaluate(`(() => {
    const previousFetch = window.fetch;
    window.fetch = (resource, init) => {
      const url = new URL(typeof resource === 'string' ? resource : resource.url, location.href);
      return url.origin === location.origin && url.pathname === '/different/v1/models'
        ? previousFetch(location.origin + '/models', init) : previousFetch(resource, init);
    };
  })()`);
  await page.click('#profileEditorSaveBtn');
  await page.waitFor(`document.querySelector('#settingsPanel').dataset.profileEditorMode === 'view' && currentConnectionProfile()?.baseUrl.endsWith('/different/v1')`);
  assert.equal(await page.evaluate(`document.querySelector('#profileKeyStorageStatus')?.dataset.state`), 'saved');
  assert.equal(await page.evaluate(`(async () => {
    const meta = await idbGet(META_STORE, 'app');
    const profile = meta.profiles.find(item => item.name === 'No auth transition');
    return profile?.baseUrl.endsWith('/different/v1') && profile.apiKey === 'synthetic-transition-key';
  })()`), true, 'the explicitly re-entered key must be committed with the new URL');
  await page.click('#editProfileBtn');
  await page.setChecked('#profileSaveKeyToggle', false);
  assert.equal(await page.evaluate(`document.querySelector('#profileKeyStorageStatus')?.dataset.state`), 'pending');
  assert.match(await page.evaluate(`document.querySelector('#profileKeyStorageStatus')?.textContent`), /удалён.*после сохранения/i);
  await page.click('#profileEditorSaveBtn');
  await page.waitFor(`document.querySelector('#settingsPanel').dataset.profileEditorMode === 'view' && currentConnectionProfile()?.saveKey === false`);
  assert.equal(await page.evaluate(`document.querySelector('#profileKeyStorageStatus')?.dataset.state`), 'session');
  assert.equal(await page.evaluate(`(async () => {
    const meta = await idbGet(META_STORE, 'app');
    return meta.profiles.find(item => item.name === 'No auth transition')?.apiKey || '';
  })()`), '', 'session-only key must be removed from IndexedDB');
  return ['visible meter label', 'session/pending/empty key-status transitions', 'no-auth key clearing', 'no-auth to bearer and same-key endpoint change'];
});
