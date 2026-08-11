import { fileURLToPath } from 'node:url';

import {
  configureMockConnection,
  runBrowserAcceptanceSuite,
} from './browser_harness.mjs';
import {
  assertParallelChatRuntime,
  assertModelPickerSearchAndCompareSelection,
  assertSmartAutoTitleWithoutRealLlm,
  assertSmartTitlePayloadStoryLoop,
  assertTitleSanitizationAndPrompt,
  uploadTextFixtures,
  sendChatMessage,
  assertOperationRouting,
  assertNonChatRetryAndEditSafety,
  assertComposerKeyboardShortcuts,
  assertComposerHeightResetsAfterProgrammaticClear,
  assertCurrentStreamComposerDraftAndBlockCopy,
  assertMessageActionsStoryLoop,
  assertComposerSendStopStoryLoop,
  assertStreamingResponseStoryLoop,
  assertChatDraftSwitchingViaUiControls,
  assertStopChatButtonStopsStreamingRequest,
  assertAbRegenerationCreatesTwoVariants,
  assertPartialStreamFailureKeepsSourceManifest
} from './browser_acceptance_checks.mjs';

export async function runSuite() {
  await runBrowserAcceptanceSuite('browser chat runtime', async ({ page, origin, sessionMonitor }) => {
    const step = async (name, operation) => {
      process.stdout.write(`[browser chat runtime] START ${name}\n`);
      await operation();
      process.stdout.write(`[browser chat runtime] PASS ${name}\n`);
    };
    const assertSessionHeartbeatLifecycle = async () => {
      await page.waitFor('window.LocalChatAI?.app?.state?.idleShutdownMs === 180000');
      const deadline = Date.now() + 5_000;
      while (sessionMonitor.activeSessions() < 1 && Date.now() < deadline) await new Promise((resolve) => setTimeout(resolve, 50));
      if (sessionMonitor.activeSessions() < 1) throw new Error('Browser heartbeat did not register an active session');
      await page.evaluate(`window.dispatchEvent(new Event('pagehide'))`);
      const closeDeadline = Date.now() + 5_000;
      while (sessionMonitor.activeSessions() !== 0 && Date.now() < closeDeadline) await new Promise((resolve) => setTimeout(resolve, 50));
      if (sessionMonitor.activeSessions() !== 0) throw new Error('Browser pagehide did not close its heartbeat session');
    };
    await step('assertSessionHeartbeatLifecycle', assertSessionHeartbeatLifecycle);
    await step('assertParallelChatRuntime', () => assertParallelChatRuntime(page, origin));
    await configureMockConnection(page, origin);
    await step('assertCurrentStreamComposerDraftAndBlockCopy', () => assertCurrentStreamComposerDraftAndBlockCopy(page, origin));
    await step('assertChatDraftSwitchingViaUiControls', () => assertChatDraftSwitchingViaUiControls(page, origin));
    await step('assertMessageActionsStoryLoop', () => assertMessageActionsStoryLoop(page, origin));
    await step('assertComposerSendStopStoryLoop', () => assertComposerSendStopStoryLoop(page, origin));
    await step('assertStreamingResponseStoryLoop', () => assertStreamingResponseStoryLoop(page, origin));
    await step('assertStopChatButtonStopsStreamingRequest', () => assertStopChatButtonStopsStreamingRequest(page, origin));
    await step('assertAbRegenerationCreatesTwoVariants', () => assertAbRegenerationCreatesTwoVariants(page, origin));
    await step('assertModelPickerSearchAndCompareSelection', () => assertModelPickerSearchAndCompareSelection(page));
    await step('assertSmartAutoTitleWithoutRealLlm', () => assertSmartAutoTitleWithoutRealLlm(page));
    await step('assertTitleSanitizationAndPrompt', () => assertTitleSanitizationAndPrompt(page));
    await step('assertSmartTitlePayloadStoryLoop', () => assertSmartTitlePayloadStoryLoop(page));
    await step('uploadTextFixtures', () => uploadTextFixtures(page));
    await step('sendChatMessage', () => sendChatMessage(page));
    await step('assertOperationRouting', () => assertOperationRouting(page));
    await step('assertNonChatRetryAndEditSafety', () => assertNonChatRetryAndEditSafety(page));
    await step('assertComposerKeyboardShortcuts', () => assertComposerKeyboardShortcuts(page));
    await step('assertComposerHeightResetsAfterProgrammaticClear', () => assertComposerHeightResetsAfterProgrammaticClear(page));
    await step('assertPartialStreamFailureKeepsSourceManifest', () => assertPartialStreamFailureKeepsSourceManifest(page, origin));

    return [
      'assertParallelChatRuntime',
      'assertCurrentStreamComposerDraftAndBlockCopy',
      'assertChatDraftSwitchingViaUiControls',
      'assertMessageActionsStoryLoop',
      'assertComposerSendStopStoryLoop',
      'assertStreamingResponseStoryLoop',
      'assertStopChatButtonStopsStreamingRequest',
      'assertAbRegenerationCreatesTwoVariants',
      'assertModelPickerSearchAndCompareSelection',
      'assertSmartAutoTitleWithoutRealLlm',
      'assertTitleSanitizationAndPrompt',
      'assertSmartTitlePayloadStoryLoop',
      'uploadTextFixtures',
      'sendChatMessage',
      'assertOperationRouting',
      'assertNonChatRetryAndEditSafety',
      'assertComposerKeyboardShortcuts',
      'assertComposerHeightResetsAfterProgrammaticClear',
      'assertPartialStreamFailureKeepsSourceManifest',
    ];
  });
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  await runSuite();
}
