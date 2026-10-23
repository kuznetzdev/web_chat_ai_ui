import { fileURLToPath } from 'node:url';
import { join, resolve } from 'node:path';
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
    localFile: join(process.env.TEMP || process.cwd(), `web-chat-file-actions-${process.pid}.json`),
    token: BROWSER_PROJECT_ROOT_TOKEN,
  });
  const sessionMonitor = createSessionMonitor({ idleMs: 120_000, startupGraceMs: 120_000 });
  const workspaceBackupDir = await createIsolatedWorkspaceBackupDir('web-chat-composer-grid-backups');
  const server = createStaticServer(root, { projectRootStore, sessionMonitor, workspaceBackupDir });
  let browser = null;
  try {
    const origin = await listen(server);
    browser = await BrowserController.launch(executablePath);
    const page = await browser.newPage();
    await openApp(page, origin, { width: 1440, height: 900, mobile: false }, projectRootStore.token);
    await configureMockConnection(page, origin);
    if (await page.evaluate('Boolean(document.querySelector("#settingsPanel.open"))')) {
      await page.click('#closeSettingsBtn');
      await page.waitFor('!document.querySelector("#settingsPanel.open")');
    }

    const widths = [1440, 768, 390, 340];
    const results = [];
    await mkdir(resolve(root, 'output/playwright/final-v3-tools'), { recursive: true });
    for (const theme of ['dark', 'light']) {
      await page.evaluate(`document.documentElement.dataset.theme = ${JSON.stringify(theme)}`);
      for (const width of widths) {
        await page.setViewport({ width, height: 900, mobile: width <= 760 });
        await page.click('.composer-tools-menu > summary');
        await page.waitFor('document.querySelector(".composer-tools-menu")?.open === true');
        const metrics = await page.evaluate(`(() => {
          const popover = document.querySelector('#composerToolsPopover');
          const files = popover?.querySelector('.composer-file-actions');
          const mode = popover?.querySelector('.composer-mode-switch');
          const visibleFiles = [...(files?.querySelectorAll('button') || [])].filter((button) => getComputedStyle(button).display !== 'none' && button.getClientRects().length);
          const rects = visibleFiles.map((button) => button.getBoundingClientRect());
          const rows = [...new Set(rects.map((rect) => Math.round(rect.top)))];
          const modeStyle = mode ? getComputedStyle(mode) : null;
          const fileStyle = files ? getComputedStyle(files) : null;
          const modeHeading = [...(popover?.querySelectorAll('.composer-tools-section-label') || [])].find((node) => node.textContent.trim() === 'Режим');
          const sectionHeading = (text) => [...(popover?.querySelectorAll('.composer-tools-section-label') || [])].find((node) => node.textContent.trim() === text);
          const top = (node) => node?.getBoundingClientRect().top ?? null;
          const contextOrderNodes = [
            sectionHeading('Контекст'),
            popover?.querySelector('.composer-context-zones'),
            sectionHeading('Агент текущего чата'),
            popover?.querySelector('.composer-chat-agent-control'),
            modeHeading,
            mode,
            sectionHeading('Источники'),
            popover?.querySelector('.web-search-quick-toggle'),
            files,
          ];
          const contextOrderTops = contextOrderNodes.map(top);
          const modeHeadingRect = modeHeading?.getBoundingClientRect();
          const modeRect = mode?.getBoundingClientRect();
          return {
            viewport: { width: innerWidth, height: innerHeight },
            visibleFileCount: visibleFiles.length,
            fileTemplate: fileStyle?.gridTemplateColumns || '',
            modeTemplate: modeStyle?.gridTemplateColumns || '',
            modeRows: mode ? new Set([...mode.querySelectorAll('.operation-choice')].map((item) => Math.round(item.getBoundingClientRect().top))).size : 0,
            modeHeadingTop: modeHeadingRect ? Math.round(modeHeadingRect.top) : null,
            modeTop: modeRect ? Math.round(modeRect.top) : null,
            contextOrderTops,
            rows,
            widths: rects.map((rect) => Math.round(rect.width)),
            horizontalOverflow: Boolean(popover && popover.scrollWidth > popover.clientWidth + 1),
            verticalOverflow: Boolean(popover && popover.scrollHeight > popover.clientHeight + 1),
            overflowY: popover ? getComputedStyle(popover).overflowY : '',
            hiddenCodeRect: (() => { const node = document.querySelector('#projectFilesToggleBtn'); const rect = node?.getBoundingClientRect(); return rect ? [rect.width, rect.height] : null; })(),
          };
        })()`);
        assert.equal(metrics.visibleFileCount, 2, `${theme}/${width}: exactly two file actions must be visible`);
        assert.equal(metrics.horizontalOverflow, false, `${theme}/${width}: tools popover must not overflow horizontally`);
        assert.ok(!metrics.verticalOverflow || metrics.overflowY === 'auto', `${theme}/${width}: bounded vertical menu must scroll only when necessary`);
        assert.ok(metrics.modeHeadingTop !== null && metrics.modeTop !== null && metrics.modeHeadingTop < metrics.modeTop, `${theme}/${width}: mode heading must precede mode controls`);
        if (width <= 390) {
          assert.ok(metrics.contextOrderTops.every((top, index, tops) => Number.isFinite(top) && (index === 0 || top > tops[index - 1])), `${theme}/${width}: context, agent, mode and source zones must follow DOM order vertically; tops=${metrics.contextOrderTops.join(',')}`);
        }
        assert.deepEqual(metrics.hiddenCodeRect, [0, 0], `${theme}/${width}: Code action must remain unavailable`);
        if (width <= 340) {
          assert.equal(metrics.rows.length, 2, `${theme}/${width}: narrow file actions should stack`);
        } else {
          assert.equal(metrics.rows.length, 1, `${theme}/${width}: file actions should share one row`);
          assert.ok(Math.abs(metrics.widths[0] - metrics.widths[1]) <= 1, `${theme}/${width}: file actions should be equal width`);
        }
        if (width >= 360) assert.equal(metrics.modeRows, 1, `${theme}/${width}: modes should stay in three columns`);
        else assert.equal(metrics.modeRows, 3, `${theme}/${width}: modes should stack only below 360px`);
        results.push({ theme, width, ...metrics });
        const screenshot = await page.connection.send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: true }, page.sessionId);
        await writeFile(resolve(root, `output/playwright/final-v3-tools/${theme}-${width}.png`), Buffer.from(screenshot.data, 'base64'));
        await page.click('.composer-tools-menu > summary');
        await page.waitFor('document.querySelector(".composer-tools-menu")?.open !== true');
      }
    }
    page.assertNoBrowserErrors();
    console.log(JSON.stringify({ ok: true, suite: 'composer file actions grid', origin, results }, null, 2));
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
