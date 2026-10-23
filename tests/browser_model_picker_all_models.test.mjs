import assert from 'node:assert/strict';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';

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
    localFile: join(tmpdir(), `web-chat-model-picker-all-${process.pid}.json`),
    token: BROWSER_PROJECT_ROOT_TOKEN,
  });
  const sessionMonitor = createSessionMonitor({ idleMs: 120_000, startupGraceMs: 120_000 });
  const workspaceBackupDir = await createIsolatedWorkspaceBackupDir('web-chat-model-picker-all-backups');
  const server = createStaticServer(root, { projectRootStore, sessionMonitor, workspaceBackupDir });
  let browser = null;
  try {
    const origin = await listen(server);
    browser = await BrowserController.launch(executablePath);
    const page = await browser.newPage();
    await openApp(page, origin, { width: 1440, height: 900, mobile: false }, projectRootStore.token);
    await configureMockConnection(page, origin);

    const models = Array.from({ length: 75 }, (_model, index) => `fixture-model-${String(index).padStart(3, '0')}`);
    const lastModel = models.at(-1);
    await page.click('#settingsNavModel');
    await page.waitFor('document.querySelector("#settingsCategoryModel")?.getAttribute("aria-hidden") !== "true"');
    await page.evaluate(`(() => {
      const app = window.LocalChatAI.app;
      app.state.models = ${JSON.stringify(models)};
      const filter = document.querySelector('#modelAvailabilityFilter');
      filter.value = 'all';
      filter.dispatchEvent(new Event('change', { bubbles: true }));
      document.querySelector('#modelSearchInput').value = '';
      document.querySelector('#modelSearchInput').dispatchEvent(new Event('input', { bubbles: true }));
    })()`);

    const settingsState = await page.evaluate(`(() => {
      const list = document.querySelector('#modelSearchResults');
      const options = [...list.querySelectorAll('[data-model-pick]')];
      return {
        count: options.length,
        containsLast: options.at(-1)?.dataset.modelPick === ${JSON.stringify(lastModel)},
        scrollable: list.scrollHeight > list.clientHeight,
      };
    })()`);
    assert.equal(settingsState.count, models.length, `settings picker must render the complete catalog: ${JSON.stringify(settingsState)}`);
    assert.equal(settingsState.containsLast, true, 'settings picker must include the last model');
    assert.equal(settingsState.scrollable, true, 'settings picker must keep the expanded catalog reachable in its scroll container');

    await page.evaluate(`(() => {
      const input = document.querySelector('#modelSearchInput');
      for (let index = 1; index < ${models.length}; index += 1) input.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, cancelable: true }));
      input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
    })()`);
    await page.waitFor(`document.querySelector('#modelInput')?.value === ${JSON.stringify(lastModel)}`);

    await page.click('#closeSettingsBtn');
    await page.waitFor('!document.querySelector("#settingsPanel.open")');
    await page.fill('#topModelSearchInput', '');
    await page.waitFor('!document.querySelector("#topModelSearchResults")?.hidden');
    const topState = await page.evaluate(`(() => {
      const list = document.querySelector('#topModelSearchResults');
      const options = [...list.querySelectorAll('[data-model-pick]')];
      return {
        count: options.length,
        containsLast: options.some(option => option.dataset.modelPick === ${JSON.stringify(lastModel)}),
        selected: options.find(option => option.dataset.modelPick === ${JSON.stringify(lastModel)})?.getAttribute('aria-selected'),
        scrollable: list.scrollHeight > list.clientHeight,
      };
    })()`);
    assert.equal(topState.count, models.length, `top picker must render the complete catalog: ${JSON.stringify(topState)}`);
    assert.equal(topState.containsLast, true, 'top picker must include the last model');
    assert.equal(topState.selected, 'true', 'the last model selected in settings must remain selected in the top picker');
    assert.equal(topState.scrollable, true, 'top picker must keep the expanded catalog reachable in its scroll container');

    await page.click(`#topModelSearchResults [data-model-pick="${lastModel}"]`);
    await page.waitFor(`document.querySelector('#modelInput')?.value === ${JSON.stringify(lastModel)}`);

    console.log(JSON.stringify({ ok: true, suite: 'all models in expanded pickers', models: models.length, settingsSelected: lastModel, topSelected: lastModel }));
  } finally {
    await browser?.close();
    await closeBrowserTestServer(server, workspaceBackupDir);
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  runSuite().catch((error) => {
    console.error(error);
    process.exitCode = 1;
  });
}
