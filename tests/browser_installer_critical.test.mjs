import { fileURLToPath } from 'node:url';

import {
  assertBrowserExportDoesNotLeakSavedApiKey,
  assertBrowserImportJsonCreatesSanitizedChat,
  assertConnectionSettingsProfileStoryLoop,
  assertLocalPersistenceAfterReload,
  assertSettingsSimpleAdvancedModeContract,
  assertWorkspaceBackupBrowserRuntimeContract,
} from './browser_acceptance_checks.mjs';
import { runBrowserAcceptanceSuite } from './browser_harness.mjs';

export async function runSuite() {
  await runBrowserAcceptanceSuite('installer-critical browser acceptance', async ({ page, origin }) => {
    await assertSettingsSimpleAdvancedModeContract(page, origin);
    await assertConnectionSettingsProfileStoryLoop(page, origin);
    await assertLocalPersistenceAfterReload(page, origin);
    await assertBrowserExportDoesNotLeakSavedApiKey(page, origin);
    await assertWorkspaceBackupBrowserRuntimeContract(page, origin);
    await assertBrowserImportJsonCreatesSanitizedChat(page, origin);

    return [
      'assertSettingsSimpleAdvancedModeContract',
      'assertConnectionSettingsProfileStoryLoop',
      'assertLocalPersistenceAfterReload',
      'assertBrowserExportDoesNotLeakSavedApiKey',
      'assertWorkspaceBackupBrowserRuntimeContract',
      'assertBrowserImportJsonCreatesSanitizedChat',
    ];
  });
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  await runSuite();
}
