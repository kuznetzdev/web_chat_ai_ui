import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { runBrowserAcceptanceSuite, waitForAppReady } from './browser_harness.mjs';

export async function runSuite() {
  await runBrowserAcceptanceSuite('v5 migration preserves saved profile credentials', async ({ page, origin }) => {
    // This browser has its own temporary profile. Replace its database with a synthetic v5 fixture.
    await page.evaluate(`(async () => {
      state.storage.db.close();
      state.storage.db = null;
      await new Promise((resolve, reject) => {
        const request = indexedDB.deleteDatabase(DB_NAME);
        request.onsuccess = resolve;
        request.onerror = () => reject(request.error);
        request.onblocked = () => reject(new Error('Fixture database is still open'));
      });
      await new Promise((resolve, reject) => {
        const request = indexedDB.open(DB_NAME, 5);
        request.onupgradeneeded = () => {
          const db = request.result;
          for (const name of [CHAT_STORE, AGENT_STORE, AGENTFILE_STORE, AGENTCHUNK_STORE, SEMANTICCHUNK_STORE, FILE_STORE]) {
            db.createObjectStore(name, { keyPath: 'id' });
          }
          const meta = db.createObjectStore(META_STORE, { keyPath: 'key' });
          meta.put({
            key: 'app', currentProfileId: 'fixture-profile',
            profiles: [{ id: 'fixture-profile', name: 'Synthetic profile', baseUrl: location.origin, modelId: '',
              authMode: 'bearer', saveKey: true, apiKey: 'synthetic-migration-key-only' }]
          });
        };
        request.onsuccess = () => { request.result.close(); resolve(); };
        request.onerror = () => reject(request.error);
      });
    })()`);
    await page.navigate(`${origin}/?migration=v6`);
    try {
      await waitForAppReady(page);
    } catch (error) {
      const diagnostics = await page.evaluate(`({ loading: state.storage.loading, enabled: state.storage.enabled, failure: state.storage.failureKind, reason: state.storage.failedReason, status: document.querySelector('#appStatus')?.textContent, chat: Boolean(state.currentChatId) })`);
      throw new Error(`Migration startup failed: ${JSON.stringify(diagnostics)}`, { cause: error });
    }
    const checkProfile = async () => page.evaluate(`(async () => {
      const meta = await idbGet(META_STORE, 'app');
      const stored = meta.profiles.find(profile => profile.id === 'fixture-profile');
      const loaded = state.profiles.find(profile => profile.id === 'fixture-profile');
      return { version: state.storage.db.version, stored: stored?.saveKey === true && stored.apiKey === 'synthetic-migration-key-only',
        loaded: loaded?.saveKey === true && loaded.apiKey === 'synthetic-migration-key-only',
        selected: state.currentProfileId === 'fixture-profile' };
    })()`);
    const expected = { version: 6, stored: true, loaded: true, selected: true };
    assert.deepEqual(await checkProfile(), expected, 'upgrade must preserve saved credentials');
    await page.evaluate(`(async () => {
      await window.LocalChatAI.documents.saveDocument({
        id: 'migration-doc', chatId: 'migration-chat', projectId: 'migration-project',
        name: 'fixture.md', versionHash: 'v1', text: '# Fixture\\n\\nSynthetic document text.'
      });
      await persistMeta();
    })()`);
    assert.deepEqual(await checkProfile(), expected, 'document writes and metadata persistence must preserve credentials');
    const exportSafe = await page.evaluate(`(async () => {
      const automatic = JSON.stringify(buildBackupPayload());
      const explicit = JSON.stringify(await exportWorkspace());
      return { automatic: !automatic.includes('synthetic-migration-key-only'), explicit: !explicit.includes('synthetic-migration-key-only') };
    })()`);
    assert.deepEqual(exportSafe, { automatic: true, explicit: true }, 'portable backups must exclude saved keys');
    await page.navigate(`${origin}/?migration=reload`);
    await waitForAppReady(page);
    assert.deepEqual(await checkProfile(), expected, 'saved credentials must survive reload');
    assert.equal(await page.evaluate(`(async () => (await idbGetDoc('migration-doc'))?.versionHash === 'v1')()`), true);
    return ['v5 to v6 upgrade', 'saved profile key persistence', 'document persistence', 'backup key exclusion', 'reload'];
  });
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) await runSuite();
