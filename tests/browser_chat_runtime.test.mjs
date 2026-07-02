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
  await runBrowserAcceptanceSuite('browser chat runtime', async ({ page, origin }) => {
    await assertParallelChatRuntime(page, origin);
    await configureMockConnection(page, origin);
    await assertCurrentStreamComposerDraftAndBlockCopy(page, origin);
    await assertChatDraftSwitchingViaUiControls(page, origin);
    await assertMessageActionsStoryLoop(page, origin);
    await assertComposerSendStopStoryLoop(page, origin);
    await assertStreamingResponseStoryLoop(page, origin);
    await assertStopChatButtonStopsStreamingRequest(page, origin);
    await assertAbRegenerationCreatesTwoVariants(page, origin);
    await assertModelPickerSearchAndCompareSelection(page);
    await assertSmartAutoTitleWithoutRealLlm(page);
    await assertTitleSanitizationAndPrompt(page);
    await assertSmartTitlePayloadStoryLoop(page);
    await uploadTextFixtures(page);
    await sendChatMessage(page);
    await assertOperationRouting(page);
    await assertNonChatRetryAndEditSafety(page);
    await assertComposerKeyboardShortcuts(page);
    await assertComposerHeightResetsAfterProgrammaticClear(page);
    await assertPartialStreamFailureKeepsSourceManifest(page, origin);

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
