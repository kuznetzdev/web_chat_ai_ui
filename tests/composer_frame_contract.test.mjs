import assert from 'node:assert/strict';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';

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

const executablePath = findBrowserExecutable();
if (!executablePath) {
  console.log(JSON.stringify({ ok: true, skipped: true, reason: 'Chromium-compatible browser executable was not found' }));
} else {
  const root = resolve(import.meta.dirname, '..');
  const projectRootStore = createProjectRootStore({
    env: {},
    argv: [],
    cwd: root,
    localFile: join(tmpdir(), `web-chat-composer-frame-${process.pid}.json`),
    token: BROWSER_PROJECT_ROOT_TOKEN,
  });
  const sessionMonitor = createSessionMonitor({ idleMs: 120_000, startupGraceMs: 120_000 });
  const workspaceBackupDir = await createIsolatedWorkspaceBackupDir('web-chat-composer-frame-backups');
  const server = createStaticServer(root, { projectRootStore, sessionMonitor, workspaceBackupDir });
  let browser = null;
  try {
    const origin = await listen(server);
    browser = await BrowserController.launch(executablePath);
    const page = await browser.newPage();
    await openApp(page, origin, { width: 1440, height: 900, mobile: false }, projectRootStore.token);
    if (await page.evaluate('!document.querySelector("#localLoginBanner")?.classList.contains("hidden")')) {
      await page.click('#localLoginContinueBtn');
      await page.waitFor('document.querySelector("#localLoginBanner")?.classList.contains("hidden")');
    }
    if (await page.evaluate('Boolean(document.querySelector("#storageSafetyDismissBtn:not([hidden])"))')) {
      await page.click('#storageSafetyDismissBtn');
    }
    await configureMockConnection(page, origin);
    await page.click('#closeSettingsBtn');
    await page.waitFor('!document.querySelector("#settingsPanel.open")');

  await page.evaluate('document.getElementById("messageInput").focus()');
  await page.evaluate('new Promise((resolve) => setTimeout(resolve, 450))');
  const textareaFocus = await page.evaluate(`(() => {
    const input = document.getElementById('messageInput');
    const box = document.getElementById('composerBox');
    const inner = document.querySelector('.composer-inner');
    const inputStyle = getComputedStyle(input);
    const boxStyle = getComputedStyle(box);
    const innerStyle = getComputedStyle(inner);
    return {
      active: document.activeElement?.id,
      outerFocused: inner.matches(':has(#messageInput:focus)'),
      outerBorder: innerStyle.borderColor,
      outerShadow: innerStyle.boxShadow,
      innerBorderWidth: boxStyle.borderTopWidth,
      innerShadow: boxStyle.boxShadow,
      inputOutline: inputStyle.outlineStyle,
    };
  })()`);
  assert.equal(textareaFocus.active, 'messageInput');
  assert.equal(textareaFocus.outerFocused, true);
  assert.match(textareaFocus.outerBorder, /rgb\(255, 0, 50\)/);
  assert.equal(textareaFocus.innerBorderWidth, '0px');
  assert.equal(textareaFocus.innerShadow, 'none');
  assert.equal(textareaFocus.inputOutline, 'none');

  await page.evaluate('document.querySelector(".composer-tools-menu > summary").focus({ focusVisible: true })');
  await page.evaluate('new Promise((resolve) => setTimeout(resolve, 450))');
  const summaryFocus = await page.evaluate(`(() => {
    const summary = document.querySelector('.composer-tools-menu > summary');
    const inner = document.querySelector('.composer-inner');
    const summaryStyle = getComputedStyle(summary);
    const innerStyle = getComputedStyle(inner);
    return {
      active: document.activeElement === summary,
      focusVisible: summary.matches(':focus-visible'),
      summaryOutline: summaryStyle.outlineStyle,
      outerBorder: innerStyle.borderColor,
      outerShadow: innerStyle.boxShadow,
    };
  })()`);
  assert.equal(summaryFocus.active, true);
  assert.equal(summaryFocus.focusVisible, true);
  assert.notEqual(summaryFocus.summaryOutline, 'none');
  assert.doesNotMatch(summaryFocus.outerBorder, /rgb\(255, 0, 50\)/);
  assert.equal(summaryFocus.outerShadow, 'none');

    console.log(JSON.stringify({ ok: true, textareaFocus, summaryFocus }));
    page.assertNoBrowserErrors();
  } finally {
    if (browser) await browser.close();
    await closeBrowserTestServer(server, workspaceBackupDir);
  }
}
