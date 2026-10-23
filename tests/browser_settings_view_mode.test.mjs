import { fileURLToPath } from 'node:url';

import { assertSettingsCategoryNavigation, assertStageFiveQuickActions } from './browser_acceptance_checks.mjs';
import { runBrowserAcceptanceSuite } from './browser_harness.mjs';

export async function runSuite() {
  await runBrowserAcceptanceSuite('settings category navigation', async ({ page, origin }) => {
    await assertSettingsCategoryNavigation(page, origin);
    await assertStageFiveQuickActions(page, origin);
    return ['assertSettingsCategoryNavigation', 'assertStageFiveQuickActions'];
  });
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  runSuite().catch((error) => {
    console.error(error);
    process.exitCode = 1;
  });
}
