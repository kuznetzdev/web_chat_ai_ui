import assert from 'node:assert/strict';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';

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

const root = resolve(import.meta.dirname, '..');

export async function runSuite() {
  const executablePath = findBrowserExecutable();
  if (!executablePath) {
    console.log('browser_impeccable_polish: SKIP (Chromium-compatible browser was not found)');
    return;
  }
  const projectRootStore = createProjectRootStore({
    env: {}, argv: [], cwd: root,
    localFile: join(tmpdir(), `web-chat-impeccable-${process.pid}.json`),
    token: 'impeccable-polish-test-token',
  });
  const sessionMonitor = createSessionMonitor({ idleMs: 60_000, startupGraceMs: 60_000 });
  const workspaceBackupDir = await createIsolatedWorkspaceBackupDir('web-chat-impeccable-backups');
  const server = createStaticServer(root, { projectRootStore, sessionMonitor, workspaceBackupDir });
  let browser = null;
  try {
    const origin = await listen(server);
    browser = await BrowserController.launch(executablePath);
    const page = await browser.newPage();
    await openApp(page, origin, { width: 1440, height: 900, mobile: false }, projectRootStore.token);
    await waitForAppReady(page);

    const evidence = [];
    for (const viewport of [{ width: 1440, height: 900 }, { width: 390, height: 740 }]) {
      await page.setViewport({ ...viewport, mobile: viewport.width < 600 });
      for (const theme of ['dark', 'light']) {
        await page.evaluate(`document.documentElement.dataset.theme = ${JSON.stringify(theme)}`);
        const state = await page.evaluate(`(() => {
          const read = (selector, pseudo) => {
            const node = document.querySelector(selector);
            return node ? getComputedStyle(node, pseudo) : null;
          };
          const active = document.createElement('div');
          active.className = 'chat-row active';
          active.textContent = 'Проверка активного чата';
          document.body.append(active);
          const assistant = document.createElement('div');
          assistant.className = 'message msg-assistant';
          assistant.innerHTML = '<div class="bubble">Проверка</div>';
          document.body.append(assistant);
          const typingFixture = document.createElement('span');
          typingFixture.className = 'typing-dot';
          document.body.append(typingFixture);
          const activeComputed = getComputedStyle(active);
          const bubbleComputed = getComputedStyle(assistant.querySelector('.bubble'));
          const activeStyle = {
            border: activeComputed.borderTopColor,
            boxShadow: activeComputed.boxShadow,
          };
          const bubbleStyle = {
            borderLeftWidth: bubbleComputed.borderLeftWidth,
            borderLeftStyle: bubbleComputed.borderLeftStyle,
          };
          const before = read('.topbar', '::before');
          const sidebarBefore = read('.sidebar', '::before');
          const meter = read('.token-meter-fill');
          const menuItem = read('#dataMenuDropdown .chat-menu-item');
          const typing = getComputedStyle(typingFixture);
          const snapshot = {
            topbarStripe: { content: before?.content || '', height: before?.height || '' },
            sidebarRail: { content: sidebarBefore?.content || '', width: sidebarBefore?.width || '' },
            active: activeStyle,
            assistant: bubbleStyle,
            meterTransition: meter?.transitionProperty || '',
            menuTransition: menuItem?.transitionProperty || '',
            typingAnimation: typing?.animationName || '',
          };
          active.remove();
          assistant.remove();
          typingFixture.remove();
          return {
            theme: ${JSON.stringify(theme)},
            viewport: window.innerWidth,
            ...snapshot,
          };
        })()`);
        assert.equal(state.topbarStripe.content, 'none');
        assert.equal(state.topbarStripe.height, 'auto');
        assert.equal(state.sidebarRail.content, 'none');
        assert.equal(state.sidebarRail.width, 'auto');
        assert.ok(['', 'none'].includes(state.active.boxShadow));
        assert.equal(state.assistant.borderLeftWidth, '0px');
        assert.equal(state.meterTransition.includes('width'), false);
        assert.equal(state.menuTransition.includes('padding-left'), false);
        assert.equal(state.typingAnimation, 'typingBreath');
        evidence.push(state);
      }
    }

    const lightbox = await page.evaluate(`(async () => {
      const app = window.LocalChatAI?.app;
      const image = document.querySelector('#imageLightboxImage');
      app?.openImageLightbox('data:image/gif;base64,R0lGODlhAQABAAD/ACwAAAAAAQABAAACADs=', 'Проверка');
      const opened = { hidden: image?.hidden === true, hasSrc: Boolean(image?.getAttribute('src')) };
      app?.closeImageLightbox();
      await new Promise(resolve => setTimeout(resolve, 0));
      const closed = { hidden: image?.hidden === true, hasSrc: Boolean(image?.getAttribute('src')) };
      return { opened, closed };
    })()`);
    assert.deepEqual(lightbox, {
      opened: { hidden: false, hasSrc: true },
      closed: { hidden: true, hasSrc: false },
    });
    assert.deepEqual(page.exceptions, []);
    assert.deepEqual(page.consoleErrors, []);
    console.log('browser_impeccable_polish: PASS', JSON.stringify({ evidence, lightbox }));
  } finally {
    await browser?.close();
    await closeBrowserTestServer(server, workspaceBackupDir);
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  runSuite().catch(error => {
    console.error(error);
    process.exitCode = 1;
  });
}
