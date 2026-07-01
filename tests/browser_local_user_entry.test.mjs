import { fileURLToPath } from 'node:url';

import { runBrowserAcceptanceSuite } from './browser_harness.mjs';
import { assertLocalUserEntryStoryLoop } from './browser_acceptance_checks.mjs';

export async function runSuite() {
  await runBrowserAcceptanceSuite('browser local user entry', async ({ page, origin }) => {
    await assertLocalUserEntryStoryLoop(page, origin);
    return ['assertLocalUserEntryStoryLoop'];
  });
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  await runSuite();
}
