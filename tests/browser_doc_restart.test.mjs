import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createProjectRootStore, createSessionMonitor, createStaticServer } from '../server.js';
import { BrowserController, closeServer, findBrowserExecutable, listen, waitForAppReady } from './browser_harness.mjs';

export async function runSuite() {
  const executable = findBrowserExecutable();
  if (!executable) {
    if (process.env.REQUIRE_BROWSER === '1') throw new Error('Chromium is required');
    console.log(JSON.stringify({ suite: 'document process restart', skipped: true }));
    return;
  }
  // Only this test owns and removes these directories. Never use a normal browser profile.
  const temp = await mkdtemp(join(tmpdir(), 'web-chat-doc-restart-'));
  const profileDir = join(temp, 'chromium');
  await mkdir(profileDir);
  const rootStore = createProjectRootStore({
    env: {}, argv: [], cwd: resolve(import.meta.dirname, '..'),
    localFile: join(temp, 'roots.json'), token: 'synthetic-restart-token',
  });
  const makeServer = () => createStaticServer(resolve(import.meta.dirname, '..'), {
    projectRootStore: rootStore,
    sessionMonitor: createSessionMonitor({ idleMs: 180_000, startupGraceMs: 120_000 }),
    workspaceBackupDir: temp,
  });
  let server = makeServer();
  let browser;
  try {
    const origin = await listen(server);
    const port = Number(new URL(origin).port);
    browser = await BrowserController.launch(executable, { userDataDir: profileDir });
    let page = await browser.newPage();
    await page.navigate(`${origin}/`);
    await waitForAppReady(page);
    const saved = await page.evaluate(`(async () => {
      const savedKey = 'synthetic-opt-in-key-6c0b';
      const sessionKey = 'synthetic-session-key-8a12';
      const profile = { id: 'restart-saved', name: 'Saved fixture', baseUrl: location.origin,
        modelId: 'synthetic', authMode: 'bearer', saveKey: true, apiKey: savedKey };
      const temporary = { ...profile, id: 'restart-session', name: 'Session fixture', saveKey: false, apiKey: '' };
      state.profiles = [profile, temporary];
      state.currentProfileId = profile.id;
      setSessionConnectionKey(temporary.id, temporary.baseUrl, sessionKey);
      const chat = getCurrentChat();
      chat.title = 'Synthetic restart chat';
      chat.connectionProfileId = profile.id;
      chat.connectionRecipientRevision = 0;
      chat.connectionBindingStatus = 'bound';
      chat.connectionBindingVersion = 1;
      chat.settings = { ...chat.settings, baseUrl: profile.baseUrl, modelId: profile.modelId, authMode: profile.authMode };
      chat.messages.push({ id: 'restart-message', role: 'user', content: 'Synthetic persisted message' });
      await persistChat(chat);
      await persistMeta();
      const result = await window.LocalChatAI.documents.saveDocument({
        id: 'restart-doc', chatId: chat.id, projectId: chat.projectId, name: 'restart.md',
        versionHash: 'v1', text: '# Restart\\n\\nSynthetic albatross. [link](other.md)'
      });
      const automatic = JSON.stringify(buildBackupPayload());
      const explicit = JSON.stringify(await exportWorkspace());
      return { chatId: chat.id, warning: result.warning ?? null,
        sessionPresent: connectionKeyForProfile(temporary) === sessionKey,
        automaticSafe: !automatic.includes(savedKey) && !automatic.includes(sessionKey),
        explicitSafe: !explicit.includes(savedKey) && !explicit.includes(sessionKey),
        automaticDocs: JSON.parse(automatic).documents.exported,
        explicitDocs: JSON.parse(explicit).documents.docs.some(doc => doc.id === 'restart-doc') };
    })()`);
    assert.equal(saved.warning, null);
    assert.equal(saved.sessionPresent, true);
    assert.equal(saved.automaticSafe, true);
    assert.equal(saved.explicitSafe, true);
    assert.equal(saved.automaticDocs, false);
    assert.equal(saved.explicitDocs, true);
    page.assertNoBrowserErrors();
    const firstProcess = browser.browserProcess;
    await browser.close();
    browser = null;
    assert.ok(firstProcess.exitCode !== null || firstProcess.signalCode !== null, 'first Chromium process must exit');
    await closeServer(server);
    server = makeServer();
    await new Promise((resolveListen, rejectListen) => {
      server.once('error', rejectListen);
      server.listen(port, '127.0.0.1', resolveListen);
    });
    // Chromium leaves this file behind. It belongs to our temporary profile.
    await rm(join(profileDir, 'DevToolsActivePort'), { force: true });
    browser = await BrowserController.launch(executable, { userDataDir: profileDir });
    assert.notEqual(browser.browserProcess.pid, firstProcess.pid);
    page = await browser.newPage();
    await page.navigate(`${origin}/`);
    await waitForAppReady(page);
    const restored = await page.evaluate(`(async () => {
      const doc = await idbGetDoc('restart-doc');
      const sections = await idbRowsByDocId(DOCSECTION_STORE, 'restart-doc');
      const indexes = await idbDocIndex('restart-doc');
      const links = await idbRowsByDocId(DOCLINK_STORE, 'restart-doc');
      const meta = await idbGet(META_STORE, 'app');
      const saved = state.profiles.find(p => p.id === 'restart-saved');
      const temporary = state.profiles.find(p => p.id === 'restart-session');
      const chat = state.chats.find(c => c.id === ${JSON.stringify(saved.chatId)});
      const hits = indexes.length ? window.LocalChatAI.docIndex.searchIndex(indexes[0], 'albatross') : [];
      return { doc: doc?.versionHash, sections: sections.length > 0, indexes: indexes.length > 0,
        links: links.length > 0, search: hits.length > 0,
        chat: chat?.title === 'Synthetic restart chat' && chat.messages.some(m => m.id === 'restart-message'),
        selected: state.currentProfileId === 'restart-saved',
        saved: connectionKeyForProfile(saved) === 'synthetic-opt-in-key-6c0b',
        stored: meta.profiles.find(p => p.id === 'restart-saved')?.apiKey === 'synthetic-opt-in-key-6c0b',
        session: connectionKeyForProfile(temporary) === '', sessionMapEmpty: sessionConnectionKeys.size === 0 };
    })()`);
    assert.deepEqual(restored, {
      doc: 'v1', sections: true, indexes: true, links: true, search: true, chat: true,
      selected: true, saved: true, stored: true, session: true, sessionMapEmpty: true,
    });
    page.assertNoBrowserErrors();
    console.log(JSON.stringify({ ok: true, suite: 'document process restart', origin,
      checks: ['Chromium process restart', 'server restart on same port', 'IndexedDB documents and chat',
        'saved profile key', 'session key absent', 'backup policies'] }));
  } finally {
    try { if (browser) await browser.close(); }
    finally {
      try { await closeServer(server); }
      finally { await rm(temp, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); }
    }
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) await runSuite();
