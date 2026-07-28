import { fileURLToPath } from 'node:url';

import { assertSettingsSimpleAdvancedModeContract } from './browser_acceptance_checks.mjs';
import { runBrowserAcceptanceSuite } from './browser_harness.mjs';

export async function runSuite() {
  await runBrowserAcceptanceSuite('settings simple and advanced modes', async ({ page, origin }) => {
    await assertSettingsSimpleAdvancedModeContract(page, origin);
    return ['assertSettingsSimpleAdvancedModeContract'];
  });
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  runSuite().catch((error) => {
    console.error(error);
    process.exitCode = 1;
  });
}
