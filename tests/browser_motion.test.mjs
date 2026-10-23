import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';

import { createProjectRootStore, createSessionMonitor, createStaticServer } from '../server.js';
import {
  BrowserController,
  closeBrowserTestServer,
  findBrowserExecutable,
  createIsolatedWorkspaceBackupDir,
  listen,
  openApp,
  waitForAppReady,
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
    localFile: join(tmpdir(), `web-chat-motion-${process.pid}.json`),
    token: 'motion-test-root-token',
  });
  const sessionMonitor = createSessionMonitor({ idleMs: 60_000, startupGraceMs: 60_000 });
  const workspaceBackupDir = await createIsolatedWorkspaceBackupDir('web-chat-motion-backups');
  const server = createStaticServer(root, { projectRootStore, sessionMonitor, workspaceBackupDir });
  let browser = null;
  try {
    const origin = await listen(server);
    browser = await BrowserController.launch(executablePath);
    const page = await browser.newPage();
    await openApp(page, origin, { width: 1440, height: 900, mobile: false }, projectRootStore.token);
    await waitForAppReady(page);

    const runtime = await page.evaluate(`(() => ({
      anime: Boolean(window.anime && typeof window.anime.animate === 'function'),
      motionScript: Boolean(document.querySelector('script[src*="app_motion.js"]')),
      reducedQuery: window.matchMedia('(prefers-reduced-motion: reduce)').matches,
    }))()`);
    assert.equal(runtime.anime, true, 'Anime.js must load from the local bundle');
    assert.equal(runtime.motionScript, true, 'motion module must be present');

    await page.connection.send('Emulation.setEmulatedMedia', {
      features: [{ name: 'prefers-reduced-motion', value: 'reduce' }],
    }, page.sessionId);
    assert.equal(await page.evaluate("window.matchMedia('(prefers-reduced-motion: reduce)').matches"), true);
    await page.click('.composer-tools-menu > summary');
    const reducedOpen = await page.evaluate(`(() => ({
      open: document.querySelector('.composer-tools-menu')?.open,
      opacity: getComputedStyle(document.querySelector('.composer-tools-popover')).opacity,
    }))()`);
    assert.equal(reducedOpen.open, true, 'reduced motion must still open the panel');
    assert.equal(reducedOpen.opacity, '1', 'reduced motion must settle immediately');
    await page.click('.composer-tools-menu > summary');
    await page.waitFor('document.querySelector(".composer-tools-menu")?.open === false', 500);
    await page.connection.send('Emulation.setEmulatedMedia', { features: [] }, page.sessionId);

    const openedStates = [];
    const closedStates = [];
    for (const viewport of [{ width: 1440, height: 900 }, { width: 390, height: 740 }]) {
      await page.setViewport({ ...viewport, mobile: viewport.width < 600 });
      for (const theme of ['dark', 'light']) {
        await page.evaluate(`document.documentElement.dataset.theme = ${JSON.stringify(theme)}`);
        await page.click('.composer-tools-menu > summary');
        await page.click('.composer-tools-menu > summary');
        await page.click('.composer-tools-menu > summary');
        await page.waitFor('document.querySelector(".composer-tools-menu")?.open === true', 2_000);
        await page.waitFor('getComputedStyle(document.querySelector(".composer-tools-popover")).opacity === "1"', 2_000);
        const opened = await page.evaluate(`(() => {
          const menu = document.querySelector('.composer-tools-menu');
          const panel = document.querySelector('.composer-tools-popover');
          const rect = panel?.getBoundingClientRect();
          return { theme: document.documentElement.dataset.theme, viewport: window.innerWidth, open: Boolean(menu?.open), aria: menu?.querySelector('summary')?.getAttribute('aria-expanded'), width: rect?.width || 0, height: rect?.height || 0, right: rect?.right || 0 };
        })()`);
        assert.equal(opened.open, true, 'repeated opening must settle open');
        assert.equal(opened.aria, 'true');
        assert.ok(opened.width > 0 && opened.height > 0, 'tools panel must retain geometry after animation');
        assert.ok(opened.right <= viewport.width + 1, 'tools panel must stay within the viewport');
        openedStates.push(opened);

        await page.click('.composer-tools-menu > summary');
        await page.waitFor('document.querySelector(".composer-tools-menu")?.open === false', 2_000);
        const closed = await page.evaluate(`(() => ({
          theme: document.documentElement.dataset.theme,
          viewport: window.innerWidth,
          open: document.querySelector('.composer-tools-menu')?.open,
          aria: document.querySelector('.composer-tools-menu > summary')?.getAttribute('aria-expanded'),
          display: getComputedStyle(document.querySelector('.composer-tools-popover')).display,
        }))()`);
        assert.equal(closed.open, false, 'tools panel must close after exit animation');
        assert.equal(closed.aria, 'false');
        assert.equal(closed.display, 'none');
        closedStates.push(closed);
      }
    }
    assert.deepEqual(page.exceptions, [], 'motion must not create runtime exceptions');
    assert.deepEqual(page.consoleErrors, [], 'motion must not create console errors');
    console.log('browser_motion: PASS', JSON.stringify({ runtime, openedStates, closedStates }));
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
