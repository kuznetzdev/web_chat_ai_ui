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
  assertPartialStreamFailureKeepsSourceManifest,
  assertStreamingTableDom,
} from './browser_acceptance_checks.mjs';

export async function runSuite() {
  await runBrowserAcceptanceSuite('browser chat runtime', async ({ page, origin, sessionMonitor }) => {
    const heartbeatLifecycleTimeoutMs = 10_000;
    const step = async (name, operation) => {
      process.stdout.write(`[browser chat runtime] START ${name}\n`);
      await operation();
      process.stdout.write(`[browser chat runtime] PASS ${name}\n`);
    };
    const heartbeatLifecycleDiagnostics = async () => {
      let browserSnapshot;
      try {
        browserSnapshot = await page.evaluate(`(() => {
          const heartbeatRequests = (window.__browserAcceptance?.requests || [])
            .filter((request) => request.path === '/api/session-heartbeat')
            .slice(-20);
          return {
            idleShutdownMs: window.LocalChatAI?.app?.state?.idleShutdownMs ?? null,
            visibilityState: document.visibilityState,
            heartbeatRequestCount: heartbeatRequests.length,
            heartbeatRequests,
          };
        })()`);
      } catch (error) {
        browserSnapshot = { diagnosticError: String(error?.message || error) };
      }
      return { monitorSnapshot: sessionMonitor.snapshot(), browserSnapshot };
    };
    const throwHeartbeatFailure = async (message) => {
      const diagnostics = await heartbeatLifecycleDiagnostics();
      throw new Error(`${message}; diagnostics=${JSON.stringify(diagnostics)}`);
    };
    const assertSessionHeartbeatLifecycle = async () => {
      try {
        await page.waitFor('window.LocalChatAI?.app?.state?.idleShutdownMs === 180000', heartbeatLifecycleTimeoutMs);
      } catch {
        await throwHeartbeatFailure('Browser did not receive the monitored idle shutdown configuration');
      }
      const deadline = Date.now() + heartbeatLifecycleTimeoutMs;
      while (sessionMonitor.activeSessions() < 1 && Date.now() < deadline) await new Promise((resolve) => setTimeout(resolve, 50));
      if (sessionMonitor.activeSessions() < 1) await throwHeartbeatFailure('Browser heartbeat did not register an active session');
      try {
        await page.waitFor(
          `window.__browserAcceptance?.requests?.some((request) =>
            request.path === '/api/session-heartbeat'
            && request.completedAt !== null
            && request.responseStatus === 200)`,
          heartbeatLifecycleTimeoutMs,
        );
      } catch {
        await throwHeartbeatFailure('Browser heartbeat did not complete with HTTP 200');
      }
      await page.evaluate(`window.dispatchEvent(new Event('pagehide'))`);
      const closeDeadline = Date.now() + heartbeatLifecycleTimeoutMs;
      while (sessionMonitor.activeSessions() !== 0 && Date.now() < closeDeadline) await new Promise((resolve) => setTimeout(resolve, 50));
      if (sessionMonitor.activeSessions() !== 0) await throwHeartbeatFailure('Browser pagehide did not close its heartbeat session');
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
    await step('assertStreamingTableDom', () => assertStreamingTableDom(page));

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
      'assertStreamingTableDom',
    ];
  });
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  await runSuite();
}
