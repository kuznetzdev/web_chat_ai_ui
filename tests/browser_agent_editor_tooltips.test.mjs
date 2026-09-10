import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';

import { createProjectRootStore, createSessionMonitor, createStaticServer } from '../server.js';
import {
  BrowserController,
  closeServer,
  findBrowserExecutable,
  listen,
  openApp,
  waitForAppReady,
} from './browser_harness.mjs';

export async function runSuite() {
  const executablePath = findBrowserExecutable();
  if (!executablePath) {
    console.log('browser_agent_editor_tooltips: SKIP (Chromium-compatible browser was not found)');
    return;
  }
  const root = resolve(import.meta.dirname, '..');
  const projectRootStore = createProjectRootStore({
    env: {}, argv: [], cwd: root,
    localFile: join(tmpdir(), `web-chat-agent-tooltips-${process.pid}.json`),
    token: 'agent-tooltips-test-token',
  });
  const sessionMonitor = createSessionMonitor({ idleMs: 60_000, startupGraceMs: 60_000 });
  const server = createStaticServer(root, { projectRootStore, sessionMonitor });
  let browser = null;
  try {
    const origin = await listen(server);
    browser = await BrowserController.launch(executablePath);
    const page = await browser.newPage();
    await openApp(page, origin, { width: 390, height: 740, mobile: true }, projectRootStore.token);
    await waitForAppReady(page);
    await page.evaluate(`openAgentDialog(null)`);
    await page.waitFor('document.querySelector("#agentDialogBackdrop")?.classList.contains("visible")');

    for (const theme of ['light', 'dark']) {
      await page.evaluate(`document.documentElement.dataset.theme = ${JSON.stringify(theme)}`);
      const result = await page.evaluate(`(() => {
        const triggers = [...document.querySelectorAll('#agentDialogBox .agent-field-help')];
        const trigger = triggers[0];
        trigger?.focus();
        const tooltip = trigger ? getComputedStyle(trigger, '::after') : null;
        const described = triggers.map((node) => document.getElementById(node.getAttribute('aria-describedby') || '')?.textContent?.trim() || '');
        return {
          count: triggers.length,
          labels: triggers.map((node) => node.getAttribute('aria-label') || ''),
          described,
          uniqueDescriptions: new Set(triggers.map((node) => node.getAttribute('aria-describedby'))).size,
          active: document.activeElement === trigger,
          position: tooltip?.position || '',
          visibility: tooltip?.visibility || '',
          opacity: tooltip?.opacity || '',
          whiteSpace: tooltip?.whiteSpace || '',
          maxWidth: tooltip?.maxWidth || '',
          background: tooltip?.backgroundColor || '',
          color: tooltip?.color || '',
          horizontalOverflow: document.documentElement.scrollWidth > window.innerWidth + 1,
        };
      })()`);
      assert.equal(result.count, 8, `${theme}: only the eight ambiguous agent fields need help`);
      assert.equal(result.labels.every((label) => label.startsWith('Подсказка: ')), true, `${theme}: help triggers need useful names`);
      assert.equal(result.described.every((text) => text.length >= 24), true, `${theme}: every trigger needs concise practical help`);
      assert.equal(result.uniqueDescriptions, result.count, `${theme}: descriptions must not be shared accidentally`);
      assert.equal(result.active, true, `${theme}: help must be keyboard focusable`);
      assert.equal(result.position, 'fixed', `${theme}: tooltip must escape the scrolling editor`);
      assert.equal(result.visibility, 'visible', `${theme}: focused tooltip must be visible`);
      assert.equal(result.opacity, '1', `${theme}: focused tooltip must be opaque`);
      assert.equal(result.whiteSpace, 'normal', `${theme}: long help must wrap`);
      assert.notEqual(result.maxWidth, 'none', `${theme}: tooltip must fit a narrow viewport`);
      assert.notEqual(result.background, 'rgba(0, 0, 0, 0)', `${theme}: tooltip needs a readable surface`);
      assert.notEqual(result.color, result.background, `${theme}: tooltip text and surface must differ`);
      assert.equal(result.horizontalOverflow, false, `${theme}: tooltip must not widen the page`);
    }
    page.assertNoBrowserErrors();
    console.log('browser_agent_editor_tooltips: PASS');
  } finally {
    await browser?.close();
    await closeServer(server);
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  runSuite().catch((error) => {
    console.error(error);
    process.exitCode = 1;
  });
}
