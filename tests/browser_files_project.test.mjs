import { fileURLToPath } from 'node:url';

import { configureMockConnection, runBrowserAcceptanceSuite } from './browser_harness.mjs';
import {
  assertProjectFilesPanelToggleUx,
  assertProjectRootSelectAndAutoSearch,
  assertAgentFolderReadModeUsesProjectRead,
  assertAgentFolderRagUsesReadyProjectIndex,
  assertProjectRootSelectCancelledAndAutoSearchGuards,
  assertProjectApiUnavailableMessage,
  assertFileAttachmentStoryLoop,
  assertDelayedTextAttachmentSendGuard,
  assertSemanticLiteAttachmentRetrievalStoryLoop,
  assertImageAttachmentRecognitionStoryLoop,
  assertAdditionalDocumentRecognitionStoryLoop,
  assertFileRegistryFlow,
  assertComposerClipboardAttachmentPreviews,
  assertFilesLibraryLabelsAndEmptyStates,
  assertFileSearchFindsChatSnapshotsAndRegistry,
  assertFileRegistryNoMatchState,
  assertWebSearchSourcesStoryLoop,
  assertResponseSourceCitations,
  assertFilesOnlySourceBoundaryStoryLoop,
  assertGeneratedImagePreviewsAndLightbox,
  assertMarkdownImagePreviewSafety,
  assertDropOverlayRecovery,
  assertIndependentDraftFilesModesAndProjectSources,
  assertProjectPathChangeClearsProjectFileSelections
} from './browser_acceptance_checks.mjs';

export async function runSuite() {
  await runBrowserAcceptanceSuite('browser files and project sources', async ({ page, origin }) => {
    await assertProjectFilesPanelToggleUx(page);
    await assertProjectRootSelectAndAutoSearch(page);
    await assertAgentFolderReadModeUsesProjectRead(page);
    await assertAgentFolderRagUsesReadyProjectIndex(page);
    await assertProjectRootSelectCancelledAndAutoSearchGuards(page);
    await assertProjectApiUnavailableMessage(page);
    await assertFileRegistryFlow(page);
    await assertComposerClipboardAttachmentPreviews(page);
    await assertFileAttachmentStoryLoop(page, origin);
    await assertDelayedTextAttachmentSendGuard(page, origin);
    await assertSemanticLiteAttachmentRetrievalStoryLoop(page, origin);
    await assertImageAttachmentRecognitionStoryLoop(page, origin);
    await assertAdditionalDocumentRecognitionStoryLoop(page, origin);
    await assertFilesLibraryLabelsAndEmptyStates(page);
    await assertFileSearchFindsChatSnapshotsAndRegistry(page);
    await assertFileRegistryNoMatchState(page);
    await assertWebSearchSourcesStoryLoop(page, origin);
    await assertFilesOnlySourceBoundaryStoryLoop(page, origin);
    await configureMockConnection(page, origin);
    await assertGeneratedImagePreviewsAndLightbox(page);
    await assertMarkdownImagePreviewSafety(page);
    await assertDropOverlayRecovery(page);
    await assertIndependentDraftFilesModesAndProjectSources(page);
    await assertProjectPathChangeClearsProjectFileSelections(page);
    await assertResponseSourceCitations(page, origin);

    return [
      'assertProjectFilesPanelToggleUx',
      'assertProjectRootSelectAndAutoSearch',
      'assertAgentFolderReadModeUsesProjectRead',
      'assertAgentFolderRagUsesReadyProjectIndex',
      'assertProjectRootSelectCancelledAndAutoSearchGuards',
      'assertProjectApiUnavailableMessage',
      'assertComposerClipboardAttachmentPreviews',
      'assertFileRegistryFlow',
      'assertFileAttachmentStoryLoop',
      'assertDelayedTextAttachmentSendGuard',
      'assertSemanticLiteAttachmentRetrievalStoryLoop',
      'assertImageAttachmentRecognitionStoryLoop',
      'assertAdditionalDocumentRecognitionStoryLoop',
      'assertFilesLibraryLabelsAndEmptyStates',
      'assertFileSearchFindsChatSnapshotsAndRegistry',
      'assertFileRegistryNoMatchState',
      'assertWebSearchSourcesStoryLoop',
      'assertFilesOnlySourceBoundaryStoryLoop',
      'assertGeneratedImagePreviewsAndLightbox',
      'assertMarkdownImagePreviewSafety',
      'assertDropOverlayRecovery',
      'assertIndependentDraftFilesModesAndProjectSources',
      'assertProjectPathChangeClearsProjectFileSelections',
      'assertResponseSourceCitations',
    ];
  });
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  await runSuite();
}
