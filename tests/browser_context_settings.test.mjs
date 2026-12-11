import { fileURLToPath } from 'node:url';

import { runBrowserAcceptanceSuite } from './browser_harness.mjs';
import {
  inspectContext,
  assertContextInspectorStaleCompactExcluded,
  assertContextInspectorPayloadBudgetDiagnostics,
  assertContextInspectorPayloadContract,
  assertPromptAndProjectContextToggles,
  assertWebSearchQuickToggle,
  assertProjectMemoryStoryLoop,
  assertAgentBuilderScrollContainment,
  runAiBuilder,
  assertManualAgentEditorSavesAdvancedRetrievalAndFiles,
  assertAiBuilderFollowUpClearsDraft,
  assertAiBuilderLateResponseIgnored,
  assertAiBuilderInvalidConfigMessage,
  assertSaveAgentIdbFailureIsHonest,
  assertPersonaEditorStoryLoop,
  assertAgentPersonaPayloadOnSend,
  assertAgentFileRetrievalPayloadUsesChunks,
  assertEndpointAndAgentSafety,
  assertAgentListActiveMarkerStoryLoop,
  assertConnectionSettingsProfileStoryLoop,
  assertModelsAfterConnectionKeyChange,
  assertBrowserExportDoesNotLeakSavedApiKey,
  assertBrowserImportJsonCreatesSanitizedChat,
  assertDesktopAndPayload,
  assertResponseParametersPayloadStoryLoop,
  assertAiCompactContext,
  assertCompactRailAndNetworkDiagnostics,
  assertLocalPersistenceAfterReload,
  assertLocalUserEntryStoryLoop,
  assertSemanticSettingsPersistAndRenderStatus,
  assertSemanticDiagnosticsContextInspectorStoryLoop,
  assertSemanticAttachmentAndAgentPayloadStoryLoop,
  assertSemanticSupportingContextPayloadStoryLoop,
  assertSemanticProjectIndexControlsStoryLoop,
  assertWorkspaceBackupBrowserRuntimeContract,
  sendChatMessage,
  uploadTextFixtures
} from './browser_acceptance_checks.mjs';

export async function runSuite() {
  await runBrowserAcceptanceSuite('browser context settings and persistence', async ({ page, origin }) => {
    await uploadTextFixtures(page);
    await sendChatMessage(page);
    await inspectContext(page);
    await assertContextInspectorStaleCompactExcluded(page);
    await assertContextInspectorPayloadBudgetDiagnostics(page);
    await assertContextInspectorPayloadContract(page);
    await assertPromptAndProjectContextToggles(page);
    await assertWebSearchQuickToggle(page);
    await assertProjectMemoryStoryLoop(page);
    await assertAgentBuilderScrollContainment(page);
    await runAiBuilder(page);
    await assertManualAgentEditorSavesAdvancedRetrievalAndFiles(page);
    await assertAiBuilderFollowUpClearsDraft(page);
    await assertAiBuilderLateResponseIgnored(page);
    await assertAiBuilderInvalidConfigMessage(page);
    await assertSaveAgentIdbFailureIsHonest(page);
    await assertPersonaEditorStoryLoop(page);
    await assertAgentPersonaPayloadOnSend(page);
    await assertAgentFileRetrievalPayloadUsesChunks(page);
    await assertAgentListActiveMarkerStoryLoop(page);
    await assertEndpointAndAgentSafety(page, origin);
    await assertConnectionSettingsProfileStoryLoop(page, origin);
    await assertDesktopAndPayload(page);
    await assertAiCompactContext(page, origin);
    await assertLocalPersistenceAfterReload(page, origin);
    await assertLocalUserEntryStoryLoop(page, origin);
    await assertSemanticSettingsPersistAndRenderStatus(page, origin);
    await assertSemanticProjectIndexControlsStoryLoop(page, origin);
    await assertSemanticDiagnosticsContextInspectorStoryLoop(page, origin);
    await assertSemanticAttachmentAndAgentPayloadStoryLoop(page, origin);
    await assertSemanticSupportingContextPayloadStoryLoop(page, origin);
    await assertBrowserExportDoesNotLeakSavedApiKey(page, origin);
    await assertWorkspaceBackupBrowserRuntimeContract(page, origin);
    await assertBrowserImportJsonCreatesSanitizedChat(page, origin);
    await assertResponseParametersPayloadStoryLoop(page, origin);
    await assertCompactRailAndNetworkDiagnostics(page, origin);
    await assertModelsAfterConnectionKeyChange(page, origin);

    return [
      'uploadTextFixtures',
      'sendChatMessage',
      'inspectContext',
      'assertContextInspectorStaleCompactExcluded',
      'assertContextInspectorPayloadBudgetDiagnostics',
      'assertContextInspectorPayloadContract',
      'assertPromptAndProjectContextToggles',
      'assertWebSearchQuickToggle',
      'assertProjectMemoryStoryLoop',
      'assertAgentBuilderScrollContainment',
      'runAiBuilder',
      'assertManualAgentEditorSavesAdvancedRetrievalAndFiles',
      'assertAiBuilderFollowUpClearsDraft',
      'assertAiBuilderLateResponseIgnored',
      'assertAiBuilderInvalidConfigMessage',
      'assertSaveAgentIdbFailureIsHonest',
      'assertPersonaEditorStoryLoop',
      'assertAgentPersonaPayloadOnSend',
      'assertAgentFileRetrievalPayloadUsesChunks',
      'assertAgentListActiveMarkerStoryLoop',
      'assertEndpointAndAgentSafety',
      'assertConnectionSettingsProfileStoryLoop',
      'assertDesktopAndPayload',
      'assertAiCompactContext',
      'assertCompactRailAndNetworkDiagnostics',
      'assertLocalPersistenceAfterReload',
      'assertLocalUserEntryStoryLoop',
      'assertSemanticSettingsPersistAndRenderStatus',
      'assertSemanticProjectIndexControlsStoryLoop',
      'assertSemanticDiagnosticsContextInspectorStoryLoop',
      'assertSemanticAttachmentAndAgentPayloadStoryLoop',
      'assertSemanticSupportingContextPayloadStoryLoop',
      'assertBrowserExportDoesNotLeakSavedApiKey',
      'assertWorkspaceBackupBrowserRuntimeContract',
      'assertBrowserImportJsonCreatesSanitizedChat',
      'assertResponseParametersPayloadStoryLoop',
      'assertModelsAfterConnectionKeyChange',
    ];
  });
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  await runSuite();
}
