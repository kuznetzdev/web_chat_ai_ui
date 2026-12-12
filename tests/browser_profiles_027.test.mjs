import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { createProjectRootStore, createSessionMonitor, createStaticServer } from '../server.js';
import { BROWSER_PROJECT_ROOT_TOKEN, BrowserController, closeBrowserTestServer, createIsolatedWorkspaceBackupDir, findBrowserExecutable, listen, openApp, openSettingsPanel, waitForAppReady } from './browser_harness.mjs';

export async function runSuite() {
  const executable = process.env.CHROME_PATH || findBrowserExecutable();
  if (!executable) {
    if (process.env.REQUIRE_BROWSER === '1') throw new Error('Browser executable not found');
    console.log(JSON.stringify({ ok: true, skipped: true, reason: 'Browser executable not found' }));
    return;
  }
  const root = resolve(import.meta.dirname, '..');
  const projectRootStore = createProjectRootStore({ env: {}, argv: [], cwd: root, localFile: join(tmpdir(), `profiles-027-${process.pid}.json`), token: BROWSER_PROJECT_ROOT_TOKEN });
  const sessionMonitor = createSessionMonitor({ idleMs: 120_000, startupGraceMs: 120_000 });
  const backupDir = await createIsolatedWorkspaceBackupDir('profiles-027');
  const server = createStaticServer(root, { projectRootStore, sessionMonitor, workspaceBackupDir: backupDir });
  let browser;
  try {
    const origin = await listen(server);
    browser = await BrowserController.launch(executable);
    const page = await browser.newPage();
    // Block network requests to non-local hosts, including non-fetch resource requests.
    page.connection.on('Fetch.requestPaused', message => {
      if (message.sessionId !== page.sessionId) return;
      const { requestId, request } = message.params;
      const local = new URL(request.url).origin === origin;
      page.connection.send(local ? 'Fetch.continueRequest' : 'Fetch.failRequest',
        local ? { requestId } : { requestId, errorReason: 'BlockedByClient' }, page.sessionId).catch(() => {});
    });
    await page.connection.send('Fetch.enable', { patterns: [{ urlPattern: '*' }] }, page.sessionId);
    await openApp(page, origin, { width: 1280, height: 900, mobile: false }, projectRootStore.token);
    await openSettingsPanel(page);
    await page.waitFor('document.querySelector("#profileManager")');
    await page.click('#createProfileBtn');
    await page.fill('#profileName', 'Profile A');
    await page.fill('#baseUrl', origin);
    await page.fill('#modelInput', 'model-a');
    const before = await page.evaluate('window.LocalChatAI.app.state.profiles.length');
    await page.click('#profileDraftCheckBtn');
    await page.waitFor('document.querySelector("#profileDraftCheckStatus")?.dataset.state === "success"');
    assert.equal(await page.evaluate('window.LocalChatAI.app.state.profiles.length'), before, 'Checking a draft must not save it');
    await page.click('#profileEditorSaveBtn');
    await page.waitFor(`window.LocalChatAI.app.state.profiles.some(p => p.name === 'Profile A') && !document.querySelector('#profileSelect').disabled`);
    const a = await page.evaluate(`window.LocalChatAI.app.state.profiles.find(p => p.name === 'Profile A').id`);
    await page.click('#createProfileBtn');
    await page.fill('#profileName', 'Profile B');
    await page.fill('#baseUrl', origin);
    await page.fill('#modelInput', 'model-b');
    await page.click('#profileEditorSaveBtn');
    await page.waitFor(`window.LocalChatAI.app.state.profiles.some(p => p.name === 'Profile B') && !document.querySelector('#profileSelect').disabled`);
    const b = await page.evaluate(`window.LocalChatAI.app.state.profiles.find(p => p.name === 'Profile B').id`);
    assert.equal(await page.evaluate('document.querySelector("#modelInput").value'), 'model-b');
    await page.evaluate(`document.querySelector('#profileSelect').value=${JSON.stringify(a)}; document.querySelector('#profileSelect').dispatchEvent(new Event('change', {bubbles:true}))`);
    await page.waitFor(`window.LocalChatAI.app.state.currentProfileId === ${JSON.stringify(a)} && !document.querySelector('#profileSelect').disabled`);
    assert.equal(await page.evaluate('document.querySelector("#modelInput").value'), 'model-a');
    // Selecting another server must respect a draft attachment even without messages.
    await page.evaluate(`(() => {
      const state = window.LocalChatAI.app.state;
      state.pendingFiles = [{name:'draft.txt', text:'draft'}];
      const row = Array.from(document.querySelectorAll('.profile-manager-item')).find(item=>item.textContent.includes('Profile B'));
      row.querySelector('.profile-manager-actions .btn-secondary').click();
    })()`);
    await page.waitFor(`document.querySelector('#dialogBackdrop').classList.contains('visible')`);
    assert.ok((await page.evaluate("document.querySelector('#dialogText').textContent")).includes('Profile B'));
    await page.click('#dialogCancel');
    await page.waitFor('!window.isConnectionProfileMutationPending()');
    assert.equal(await page.evaluate('window.LocalChatAI.app.state.currentProfileId'), a);
    assert.equal(await page.evaluate('window.LocalChatAI.app.state.pendingFiles[0].name'), 'draft.txt');
    await page.evaluate('window.LocalChatAI.app.state.pendingFiles = []');
    // B is now unused because the current chat was rebound to A.
    await page.waitFor(`Array.from(document.querySelectorAll('.profile-manager-item')).some(row => row.dataset.active === 'true' && row.textContent.includes('Profile A'))`);
    await page.waitFor(`Array.from(document.querySelectorAll('.profile-manager-item')).some(row => row.textContent.includes('Profile B'))`);
    await page.evaluate(`Array.from(document.querySelectorAll('.profile-manager-item')).find(row=>row.textContent.includes('Profile B')).querySelector('.profile-manager-delete').click()`);
    await page.waitFor(`document.querySelector('#dialogBackdrop').classList.contains('visible')`);
    await page.click('#dialogOk');
    await page.waitFor(`!window.LocalChatAI.app.state.profiles.some(p=>p.id===${JSON.stringify(b)})`);
    await page.navigate(`${origin}/`);
    await waitForAppReady(page);
    await openSettingsPanel(page);
    assert.equal(await page.evaluate('window.LocalChatAI.app.state.currentProfileId'), a);
    assert.equal(await page.evaluate('document.querySelector("#modelInput").value'), 'model-a');
    assert.equal(await page.evaluate(`window.LocalChatAI.app.state.profiles.some(p=>p.id===${JSON.stringify(b)})`), false);
    await page.setViewport({ width: 390, height: 740, mobile: true });
    await page.click('#settingsNavConnection');
    await page.waitFor(`document.querySelector('#profileManager').getBoundingClientRect().width > 0`);
    const layout = await page.evaluate(`(() => { const root=document.querySelector('#profileManager'); const r=root.getBoundingClientRect(); return { left:r.left,right:r.right,width:innerWidth,scroll:document.documentElement.scrollWidth }; })()`);
    assert.ok(layout.right > layout.left && layout.left >= -1 && layout.right <= layout.width + 1 && layout.scroll <= layout.width + 1, `Profile manager must fit narrow view: ${JSON.stringify(layout)}`);
    page.assertNoBrowserErrors();
    console.log(JSON.stringify({ ok: true, suite: 'profiles 0.27 browser', layout }));
  } finally {
    if (browser) await browser.close();
    await closeBrowserTestServer(server, backupDir);
  }
}
if (process.argv[1] === fileURLToPath(import.meta.url)) runSuite().catch(error => { console.error(error); process.exitCode = 1; });
