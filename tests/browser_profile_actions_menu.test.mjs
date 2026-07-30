import { fileURLToPath } from 'node:url';

import { assertProfileActionsMenuVisible } from './browser_acceptance_checks.mjs';
import { runBrowserAcceptanceSuite } from './browser_harness.mjs';

export async function runSuite() {
  await runBrowserAcceptanceSuite('profile actions menu visibility', async ({ page }) => {
    await assertProfileActionsMenuVisible(page);
    return ['assertProfileActionsMenuVisible'];
  });
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  await runSuite();
}
