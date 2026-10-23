import { fileURLToPath } from 'node:url';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { mkdir, writeFile } from 'node:fs/promises';
import assert from 'node:assert/strict';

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
    localFile: join(tmpdir(), `web-chat-toggle-contrast-${process.pid}.json`),
    token: BROWSER_PROJECT_ROOT_TOKEN,
  });
  const sessionMonitor = createSessionMonitor({ idleMs: 120_000, startupGraceMs: 120_000 });
  const workspaceBackupDir = await createIsolatedWorkspaceBackupDir('web-chat-toggle-contrast-backups');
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
    await page.click('.composer-tools-menu > summary');
    await page.waitFor('document.querySelector(".composer-tools-menu")?.open === true');

    const inspect = async (theme) => {
      await page.evaluate(`document.documentElement.dataset.theme = ${JSON.stringify(theme)}`);
      return page.evaluate(`(async () => {
        const input = document.querySelector('#chatUseProjectMemoryToggle');
        const track = input?.nextElementSibling;
        if (!(input instanceof HTMLInputElement) || !(track instanceof HTMLElement)) return null;
        input.checked = false;
        await new Promise((resolve) => setTimeout(resolve, 500));
        const offStyle = getComputedStyle(track);
        const off = {
          backgroundColor: offStyle.backgroundColor,
          borderColor: offStyle.borderColor,
          thumb: getComputedStyle(track, '::after').backgroundColor,
        };
        input.checked = true;
        await new Promise((resolve) => setTimeout(resolve, 500));
        const onStyle = getComputedStyle(track);
        const on = {
          backgroundColor: onStyle.backgroundColor,
          borderColor: onStyle.borderColor,
        };
        input.focus({ focusVisible: true });
        const focus = getComputedStyle(track);
        return {
          offBackground: off.backgroundColor,
          offBorder: off.borderColor,
          offThumb: off.thumb,
          onBackground: on.backgroundColor,
          onBorder: on.borderColor,
          selectorMatches: track.matches('.toggle input:checked+span'),
          focusOutline: focus.outlineColor,
          focusOutlineWidth: focus.outlineWidth,
        };
      })()`);
    };
    const dark = await inspect('dark');
    const light = await inspect('light');
    for (const [theme, result] of [['dark', dark], ['light', light]]) {
      assert.ok(result, `${theme} toggle styles must be measurable`);
      assert.notEqual(result.offBackground, result.onBackground, `${theme} off/on tracks must differ: ${JSON.stringify(result)}`);
      assert.match(result.onBackground, /rgb\(255, 0, 50\)/, `${theme} on track must be MTS red`);
      assert.notEqual(result.offBorder, 'rgba(0, 0, 0, 0)', `${theme} off track needs a visible edge`);
      assert.match(result.offThumb, /rgb\(255, 255, 255\)/, `${theme} thumb must stay light`);
      assert.notEqual(result.focusOutlineWidth, '0px', `${theme} focus ring must be visible`);
      assert.match(result.focusOutline, /rgb\(255, 0, 50\)/, `${theme} focus ring must be MTS red`);
    }
    await mkdir(resolve(root, 'output/playwright/final'), { recursive: true });
    const capture = async (relativePath) => {
      const screenshot = await page.connection.send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: true }, page.sessionId);
      await writeFile(resolve(root, relativePath), Buffer.from(screenshot.data, 'base64'));
    };
    await page.evaluate('document.documentElement.dataset.theme = "dark"');
    await capture('output/playwright/final/toggles-dark.png');
    await page.evaluate('document.documentElement.dataset.theme = "light"');
    await capture('output/playwright/final/toggles-light.png');
    page.assertNoBrowserErrors();
    console.log(JSON.stringify({ ok: true, suite: 'toggle contrast', origin, dark, light }, null, 2));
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
