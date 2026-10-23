import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { mkdir, writeFile } from 'node:fs/promises';

import { createProjectRootStore, createSessionMonitor, createStaticServer } from '../server.js';
import {
  BROWSER_PROJECT_ROOT_TOKEN,
  BrowserController,
  closeBrowserTestServer,
  configureMockConnection,
  createIsolatedWorkspaceBackupDir,
  findBrowserExecutable,
  listen,
  openApp,
} from './browser_harness.mjs';

export async function runSuite() {
  const executablePath = findBrowserExecutable();
  if (!executablePath) {
    console.log(JSON.stringify({ ok: true, skipped: true, reason: 'Chromium-compatible browser executable was not found' }));
    return;
  }
  const root = resolve(import.meta.dirname, '..');
  const projectRootStore = createProjectRootStore({
    env: {}, argv: [], cwd: root,
    localFile: join(tmpdir(), `web-chat-model-picker-mobile-${process.pid}.json`),
    token: BROWSER_PROJECT_ROOT_TOKEN,
  });
  const sessionMonitor = createSessionMonitor({ idleMs: 120_000, startupGraceMs: 120_000 });
  const workspaceBackupDir = await createIsolatedWorkspaceBackupDir('web-chat-model-picker-mobile-backups');
  const server = createStaticServer(root, { projectRootStore, sessionMonitor, workspaceBackupDir });
  let browser = null;
  try {
    const origin = await listen(server);
    browser = await BrowserController.launch(executablePath);
    const page = await browser.newPage();
    await openApp(page, origin, { width: 1440, height: 900, mobile: false }, projectRootStore.token);
    await configureMockConnection(page, origin);
    await page.click('#closeSettingsBtn');
    await page.waitFor('!document.querySelector("#settingsPanel.open")');
    await page.setViewport({ width: 390, height: 740, mobile: true });
    await page.setViewport({ width: 390, height: 740, mobile: true });
    await page.fill('#topModelSearchInput', '');
    await page.waitFor('!document.querySelector("#topModelSearchResults")?.hidden');

    const state = await page.evaluate(`(() => {
      const topbar = document.querySelector('.topbar');
      const picker = document.querySelector('#topModelPicker');
      const input = document.querySelector('#topModelSearchInput');
      const results = document.querySelector('#topModelSearchResults');
      const option = results?.querySelector('[data-model-pick]');
      const topbarRect = topbar?.getBoundingClientRect();
      const pickerRect = picker?.getBoundingClientRect();
      const resultsRect = results?.getBoundingClientRect();
      const optionRect = option?.getBoundingClientRect();
      const point = optionRect ? { x: optionRect.left + 8, y: optionRect.top + optionRect.height / 2 } : null;
      const hit = point ? document.elementFromPoint(point.x, point.y) : null;
      const style = topbar ? getComputedStyle(topbar) : null;
      return {
        viewport: { width: window.innerWidth, height: window.innerHeight },
        topbar: { left: topbarRect?.left ?? -1, right: topbarRect?.right ?? -1, top: topbarRect?.top ?? -1, bottom: topbarRect?.bottom ?? -1, height: topbarRect?.height ?? -1, overflow: style?.overflow || '' },
        picker: { left: pickerRect?.left ?? -1, right: pickerRect?.right ?? -1 },
        results: { hidden: Boolean(results?.hidden), left: resultsRect?.left ?? -1, right: resultsRect?.right ?? -1, top: resultsRect?.top ?? -1, bottom: resultsRect?.bottom ?? -1 },
        option: { left: optionRect?.left ?? -1, right: optionRect?.right ?? -1, top: optionRect?.top ?? -1, bottom: optionRect?.bottom ?? -1 },
        hit: hit?.closest?.('#topModelSearchResults [data-model-pick]') === option,
        expanded: input?.getAttribute('aria-expanded') || '',
        horizontalOverflow: document.documentElement.scrollWidth > window.innerWidth + 1,
      };
    })()`);

    assert.equal(state.viewport.width, 390);
    assert.equal(state.topbar.height <= 104, true, `two-row mobile topbar must remain compact: ${JSON.stringify(state)}`);
    assert.equal(state.topbar.overflow, 'visible', `topbar must not clip the model picker: ${JSON.stringify(state)}`);
    assert.equal(state.results.hidden, false, `model picker must be open: ${JSON.stringify(state)}`);
    assert.equal(state.results.left >= 0, true, `model picker left edge must stay in viewport: ${JSON.stringify(state)}`);
    assert.equal(state.results.right <= state.viewport.width, true, `model picker right edge must stay in viewport: ${JSON.stringify(state)}`);
    assert.equal(state.option.left >= 0 && state.option.right <= state.viewport.width, true, `model option must fit viewport: ${JSON.stringify(state)}`);
    assert.equal(state.option.top >= state.topbar.bottom - 1, true, `model list must open below topbar: ${JSON.stringify(state)}`);
    assert.equal(state.hit, true, `model option must remain hit-testable outside topbar: ${JSON.stringify(state)}`);
    assert.equal(state.expanded, 'true');
    assert.equal(state.horizontalOverflow, false, `mobile model picker must not create horizontal overflow: ${JSON.stringify(state)}`);

    await page.evaluate(`document.querySelector('#topModelSearchInput')?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))`);
    const escaped = await page.evaluate(`(() => ({
      hidden: document.querySelector('#topModelSearchResults')?.hidden,
      expanded: document.querySelector('#topModelSearchInput')?.getAttribute('aria-expanded'),
      active: document.activeElement?.id,
    }))()`);
    assert.deepEqual(escaped, { hidden: true, expanded: 'false', active: 'openSettingsBtn' });

    await mkdir(resolve(root, 'output/playwright/final'), { recursive: true });
    const capture = async (path) => {
      const screenshot = await page.connection.send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: true }, page.sessionId);
      await writeFile(resolve(root, path), Buffer.from(screenshot.data, 'base64'));
    };
    await capture('output/playwright/final/model-picker-mobile-dark.png');
    await page.evaluate(`document.documentElement.dataset.theme = 'light'`);
    await page.fill('#topModelSearchInput', '');
    await page.waitFor('!document.querySelector("#topModelSearchResults")?.hidden');
    const lightState = await page.evaluate(`(() => {
      const results = document.querySelector('#topModelSearchResults');
      const rect = results?.getBoundingClientRect();
      const style = getComputedStyle(document.body);
      return { left: rect?.left ?? -1, right: rect?.right ?? -1, background: style.backgroundColor, hidden: Boolean(results?.hidden) };
    })()`);
    assert.equal(lightState.hidden, false);
    assert.equal(lightState.left >= 0 && lightState.right <= 390, true, `light model picker must fit viewport: ${JSON.stringify(lightState)}`);
    await capture('output/playwright/final/model-picker-mobile-light.png');
    page.assertNoBrowserErrors();
    console.log(JSON.stringify({ ok: true, suite: 'mobile model picker overflow', origin, state, escaped, lightState }, null, 2));
  } finally {
    if (browser) await browser.close();
    await closeBrowserTestServer(server, workspaceBackupDir);
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  runSuite().catch((error) => {
    console.error(error);
    process.exitCode = 1;
  });
}
