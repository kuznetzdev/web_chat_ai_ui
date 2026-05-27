import { fileURLToPath } from 'node:url';

import { runBrowserAcceptanceSuite } from './browser_harness.mjs';
import {
  inspectContext,
  assertPromptAndProjectContextToggles,
  runAiBuilder,
  assertAiBuilderInvalidConfigMessage,
  assertEndpointAndAgentSafety,
  assertDesktopAndPayload,
  assertAiCompactContext,
  assertLocalPersistenceAfterReload,
  sendChatMessage,
  uploadTextFixtures
} from './browser_acceptance_checks.mjs';

export async function runSuite() {
  await runBrowserAcceptanceSuite('browser context settings and persistence', async ({ page, origin }) => {
    await uploadTextFixtures(page);
    await sendChatMessage(page);
    await inspectContext(page);
    await assertPromptAndProjectContextToggles(page);
    await runAiBuilder(page);
    await assertAiBuilderInvalidConfigMessage(page);
    await assertEndpointAndAgentSafety(page, origin);
    await assertDesktopAndPayload(page);
    await assertAiCompactContext(page, origin);
    await assertLocalPersistenceAfterReload(page, origin);

    return [
      'uploadTextFixtures',
      'sendChatMessage',
      'inspectContext',
      'assertPromptAndProjectContextToggles',
      'runAiBuilder',
      'assertAiBuilderInvalidConfigMessage',
      'assertEndpointAndAgentSafety',
      'assertDesktopAndPayload',
      'assertAiCompactContext',
      'assertLocalPersistenceAfterReload',
    ];
  });
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  await runSuite();
}
