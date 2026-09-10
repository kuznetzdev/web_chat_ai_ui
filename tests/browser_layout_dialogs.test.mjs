import { fileURLToPath } from 'node:url';

import { runBrowserAcceptanceSuite } from './browser_harness.mjs';
import {
  assertNoHorizontalOverflowAtViewports,
  assertMessageReadabilityAndPinnedTopbar,
  assertMobileTopbarCompact,
  assertTopbarStatusIsCompact,
  assertTopbarLongStatusLayoutStress,
  assertComposerIsCleanByDefault,
  assertComposerToolbarLayout,
  assertSidebarCloseButtonResponsive,
  assertMobileSidebarAriaState,
  assertSettingsPanelLayout,
  assertProfileActionsMenuVisible,
  assertSettingsFocusTrap,
  assertReleaseAuditAccessibility,
  assertChatStatisticsCommand,
  assertCommandMenuStoryLoop,
  assertEscapeClosesOnlyTopLayer,
  assertAgentEditorDraftCloseGuard,
  assertDialogPanelsBackgroundScrollContainment,
  assertChatMenuAndProjectActionDialog,
  assertChatListCollapseControls,
  assertChatListSearchAndFilters,
  assertDialogsReturnFocusToOpeners,
  assertResponsiveInteractiveLayout,
  assertInteractivePanelsResponsivePolish,
  assertChatSelectionToolbarResponsive,
  assertChatSelectionRowClickBehavior,
  assertPayloadIndicatorResponsiveCompactStatus,
  assertAgentDialogResponsiveSections,
  runViewportSmoke,
  assertResponsiveCompareDialog,
  assertAssistantInsightsPanelLocalOnly,
  assertJumpToLatestMessage,
  assertMobileTouchTargetsAndMessageActions,
  assertMobileTouchVisualThemes,
  assertSidebarDataMenuContract,
  assertLongTextLayoutStress,
  assertTogglesStoryLoop,
} from './browser_acceptance_checks.mjs';

export async function runSuite() {
  await runBrowserAcceptanceSuite('browser layout and dialogs', async ({ page, origin }) => {
    await assertNoHorizontalOverflowAtViewports(page);
    await assertMobileTopbarCompact(page);
    await assertTopbarStatusIsCompact(page);
    await assertTopbarLongStatusLayoutStress(page);
    await assertComposerIsCleanByDefault(page);
    await assertComposerToolbarLayout(page);
    await assertSidebarCloseButtonResponsive(page);
    await assertMobileSidebarAriaState(page);
    await assertSettingsPanelLayout(page);
    await assertProfileActionsMenuVisible(page);
    await assertSettingsFocusTrap(page);
    await assertReleaseAuditAccessibility(page);
    await assertChatStatisticsCommand(page);
    await assertCommandMenuStoryLoop(page);
    await assertEscapeClosesOnlyTopLayer(page);
    await assertAgentEditorDraftCloseGuard(page, origin);
    await assertDialogPanelsBackgroundScrollContainment(page);
    await assertChatMenuAndProjectActionDialog(page);
    await assertChatListCollapseControls(page);
    await assertChatListSearchAndFilters(page);
    await assertDialogsReturnFocusToOpeners(page);
    await assertResponsiveInteractiveLayout(page, origin);
    await assertInteractivePanelsResponsivePolish(page, origin);
    await assertMobileTouchTargetsAndMessageActions(page, origin);
    await assertMobileTouchVisualThemes(page, origin);
    await assertSidebarDataMenuContract(page, origin);
    await assertLongTextLayoutStress(page, origin);
    await assertTogglesStoryLoop(page, origin);
    await assertChatSelectionToolbarResponsive(page, origin);
    await assertChatSelectionRowClickBehavior(page, origin);
    await assertPayloadIndicatorResponsiveCompactStatus(page, origin);
    await assertAgentDialogResponsiveSections(page, origin);
    await assertJumpToLatestMessage(page);
    await runViewportSmoke(page, origin, { width: 360, height: 740, mobile: true, deviceScaleFactor: 2 });
    await runViewportSmoke(page, origin, { width: 390, height: 844, mobile: true, deviceScaleFactor: 2 });
    await runViewportSmoke(page, origin, { width: 768, height: 1024, mobile: true, deviceScaleFactor: 2 });
    await runViewportSmoke(page, origin, { width: 1366, height: 768, mobile: false });
    await runViewportSmoke(page, origin, { width: 1920, height: 1080, mobile: false });
    await assertResponsiveCompareDialog(page);
    await assertAssistantInsightsPanelLocalOnly(page, origin);
    await assertMessageReadabilityAndPinnedTopbar(page, origin);

    return [
      'assertNoHorizontalOverflowAtViewports',
      'assertMobileTopbarCompact',
      'assertTopbarStatusIsCompact',
      'assertTopbarLongStatusLayoutStress',
      'assertComposerIsCleanByDefault',
      'assertComposerToolbarLayout',
      'assertSidebarCloseButtonResponsive',
      'assertMobileSidebarAriaState',
      'assertSettingsPanelLayout',
      'assertProfileActionsMenuVisible',
      'assertSettingsFocusTrap',
      'assertReleaseAuditAccessibility',
      'assertChatStatisticsCommand',
      'assertCommandMenuStoryLoop',
      'assertEscapeClosesOnlyTopLayer',
      'assertAgentEditorDraftCloseGuard',
      'assertDialogPanelsBackgroundScrollContainment',
      'assertChatMenuAndProjectActionDialog',
      'assertChatListCollapseControls',
      'assertChatListSearchAndFilters',
      'assertDialogsReturnFocusToOpeners',
      'assertResponsiveInteractiveLayout',
      'assertInteractivePanelsResponsivePolish',
      'assertMobileTouchTargetsAndMessageActions',
      'assertMobileTouchVisualThemes',
      'assertSidebarDataMenuContract',
      'assertLongTextLayoutStress',
      'assertTogglesStoryLoop',
      'assertChatSelectionToolbarResponsive',
      'assertChatSelectionRowClickBehavior',
      'assertPayloadIndicatorResponsiveCompactStatus',
      'assertAgentDialogResponsiveSections',
      'assertJumpToLatestMessage',
      'runViewportSmoke',
      'runViewportSmoke',
      'runViewportSmoke',
      'runViewportSmoke',
      'runViewportSmoke',
      'assertResponsiveCompareDialog',
      'assertAssistantInsightsPanelLocalOnly',
      'assertMessageReadabilityAndPinnedTopbar',
    ];
  });
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  await runSuite();
}
