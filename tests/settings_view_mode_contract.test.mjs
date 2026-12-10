import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const [html, views, app, db, settings, styles, browserChecks] = await Promise.all([
  readFile(new URL('../local_chat_ui.html', import.meta.url), 'utf8'),
  readFile(new URL('../src/app_views.js', import.meta.url), 'utf8'),
  readFile(new URL('../src/app.js', import.meta.url), 'utf8'),
  readFile(new URL('../src/db.js', import.meta.url), 'utf8'),
  readFile(new URL('../src/app_settings.js', import.meta.url), 'utf8'),
  readFile(new URL('../src/styles.css', import.meta.url), 'utf8'),
  readFile(new URL('./browser_acceptance_checks.mjs', import.meta.url), 'utf8'),
]);
const packageJson = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8'));
const browserSuite = await readFile(new URL('./browser_settings_view_mode.test.mjs', import.meta.url), 'utf8');
const profileState = await readFile(new URL('../src/app_state.js', import.meta.url), 'utf8');

for (const id of [
  'settingsNavConnection',
  'settingsCategoryConnection',
  'connectionProfileSummary',
  'editProfileBtn',
  'profileEditorSaveBtn',
]) {
  assert.match(html, new RegExp(`id="${id}"`), `missing settings contract id: ${id}`);
}
assert.match(html, /id="profileEditorSaveBtn"[^>]*data-profile-submit="save"[^>]*data-settings-primary-action/);
assert.doesNotMatch(html, /<button[^>]*id="checkBtn"/, 'legacy check-only button id must not represent the unified save action');
assert.match(html, /id="connectionProfileCheckStatus"[^>]*role="status"[^>]*aria-live="polite"/);
assert.doesNotMatch(html, /id="connectionProfileSummaryText"[^>]*role="status"/);
assert.doesNotMatch(html, /id="connectionProfileSummary"[^>]*role="status"/);
assert.match(html, /<details class="settings-group settings-disclosure" id="settingsCategoryContextWorkspace" data-settings-group="workspace"/);
assert.doesNotMatch(html.match(/<details[^>]*id="settingsCategoryContextWorkspace"[^>]*>/)?.[0] || '', /role="tabpanel"|data-settings-category=/);
for (const headingId of ['settingsConnectionHeading', 'settingsModelHeading', 'settingsResponseHeading', 'settingsSourcesHeading', 'settingsWorkspaceHeading']) {
  assert.match(html, new RegExp(`<h2[^>]*id="${headingId}"`), `missing accessible settings heading: ${headingId}`);
}
assert.equal(html.indexOf('id="profileEditorSaveBtn"') < html.indexOf('id="settingsCategoryModel"'), true, 'profile editor save action must stay in the always-available connection category');
assert.equal((html.match(/class="btn btn-primary settings-primary-action"/g) || []).length, 1, 'profile editor must expose one primary save action');
assert.equal((html.match(/data-settings-group=/g) || []).length >= 5, true, 'advanced settings must expose five clear groups');
assert.equal((html.match(/data-response-preset=/g) || []).length, 3, 'simple mode must expose exactly three response presets');

for(const label of ['Ответ и формат','Файлы и поиск','Контекст и инструкции','Проект и инструкции','Диагностика модели'])assert.ok(html.includes(label));
assert.equal((html.match(/<details class="settings-group settings-disclosure"/g)||[]).length,4,'four native settings disclosures, including nested workspace disclosure');
assert.match(html,/<div class="composer-toolbar-left">[\s\S]*?id="thinkingToggle"[\s\S]*?<\/div>/,'the single requested thinking toggle belongs to composer');
assert.equal((html.match(/id="thinkingToggle"/g)||[]).length,1);
assert.match(html,/id="thinkingStatus"/,'requested preference must have an explicit effective status');
assert.match(views, /const settingsCategoryIds=\['connection','model','response','sources','context','appearance','diagnostics'\]/);
assert.match(views, /function activateSettingsCategory\(/);
assert.match(views, /function setSettingsViewMode\(/);
assert.match(views, /function renderSettingsViewMode\(/);
assert.match(app, /setSettingsViewMode\(meta\?\.settingsViewMode/);
assert.match(db, /settingsViewMode:getSettingsViewMode\(\)/);
assert.match(db, /persistProfileAndCurrentChatAtomically[\s\S]*idbTransaction\(\[META_STORE,CHAT_STORE\],'readwrite'/);
assert.match(views, /dom\.profileEditorSaveBtn\.addEventListener\('click',saveAndCheckConnectionProfile\)/);
assert.equal((views.match(/dom\.profileEditorSaveBtn\.addEventListener\('click'/g) || []).length, 1, 'profile save action must be bound exactly once');
assert.doesNotMatch(views, /dom\.checkBtn\.addEventListener\('click'/, 'legacy check target must not own a click handler');
assert.match(profileState, /async function saveAndCheckConnectionProfile\(\)/);
assert.match(profileState, /const mode=connectionProfileEditorMode/);
assert.match(profileState, /await submitConnectionProfileEdit\(\)/);
assert.match(profileState, /\['create','edit'\]\.includes\(mode\)/);
assert.match(profileState, /await checkConnection\(\)/);
assert.match(profileState, /reportConnectionProfilePersistenceError/);
assert.match(profileState, /function renderConnectionProfileEditor\([\s\S]*renderConnectionProfileMutationLock\(mode\)/);
assert.match(html, /id="profileEditorStatus"[^>]*role="status"[^>]*aria-live="polite"[^>]*aria-atomic="true"/);
assert.doesNotMatch(views, /\[dom\.profileEditorStatus,[^\]]*\][\s\S]*removeAttribute\('role'\)/, 'profile editor live status semantics must survive DOM normalization');
assert.match(profileState, /function renderConnectionProfileMutationLock\([\s\S]*aria-busy/);
assert.match(profileState, /connectionProfileDisabledSnapshot=new Map\(\)/);
assert.doesNotMatch(profileState.slice(profileState.indexOf('function renderConnectionProfileMutationLock'), profileState.indexOf('function beginConnectionProfileMutation')), /control\.disabled=pending/, 'mutation overlay must restore exact prior disabled state');
assert.match(profileState, /modelSearchResults[\s\S]*topModelSearchResults[\s\S]*connectionProfileInertSnapshot/);
assert.match(profileState, /function isConnectionProfileMutationPending\(\)/);
assert.match(profileState, /function beginConnectionProfileMutation\(\)[\s\S]*function endConnectionProfileMutation\(\)/);
for (const controlName of ['profileSelect', 'profileName', 'baseUrl', 'apiKey', 'modelInput', 'profileSaveKeyToggle', 'createProfileBtn', 'editProfileBtn', 'renameProfileBtn', 'deleteProfileBtn', 'profileEditorSaveBtn', 'profileEditorCancelBtn', 'loadModelsBtn', 'checkSelectedModelsBtn']) {
  assert.ok(profileState.includes(controlName), `profile mutation lock control: ${controlName}`);
}
const editProfileSource = profileState.slice(
  profileState.indexOf('function beginConnectionProfileEdit()'),
  profileState.indexOf('function cancelConnectionProfileEdit()'),
);
assert.match(editProfileSource, /connectionProfileEditorOpener=dom\.editProfileBtn/);
assert.match(editProfileSource, /captureConnectionProfileEditorSnapshot\(\)/);
assert.match(editProfileSource, /connectionProfileEditorMode='edit'/);
assert.match(editProfileSource, /renderConnectionProfileEditor\(\{focus:true\}\)/);
const createProfileSource = profileState.slice(
  profileState.indexOf('async function createConnectionProfile()'),
  profileState.indexOf('async function renameConnectionProfile()'),
);
assert.doesNotMatch(createProfileSource, /onApplied:[\s\S]*connectionProfileEditorMode='view'/, 'create must not publish view mode before persistence succeeds');
assert.match(createProfileSource, /await persistConnectionProfileTransaction\([\s\S]*connectionProfileEditorMode='view'/, 'create must stay pending until the atomic write succeeds');
assert.doesNotMatch(settings, /settingsViewMode|settingsMode/, 'view mode must stay outside chat settings and payload settings');
assert.match(styles, /\.settings-nav\{[^}]*overflow-y:auto/);
assert.match(styles, /\.settings-box\{[^}]*overflow-y:auto/);
assert.match(styles, /data-profile-editor-mode="view"[\s\S]*data-profile-editor-fields/);
assert.match(browserChecks, /assertSettingsCategoryNavigation/);
assert.match(browserChecks, /const liveStatus = document\.querySelector\('#connectionProfileCheckStatus'\)/);
assert.match(browserChecks, /liveStatus\.childElementCount === 0/);
assert.match(browserChecks, /editProfileBtn'\)\?\.closest\('\[role="status"\]'\) === null/);
assert.doesNotMatch(browserChecks, /connectionProfileSummaryText'\)\?\.getAttribute\('role'\) === 'status'/);
assert.doesNotMatch(browserChecks, /requests\.slice\(21\)/, 'settings browser checks must use an action-local request baseline');
assert.match(browserChecks, /const beforeCheck = await page\.evaluate\('window\.__browserAcceptance\.requests\.length'\);[\s\S]*requests\.slice\(\$\{beforeCheck\}\)/);
assert.match(browserChecks, /page\.click\('#editProfileBtn'\)[\s\S]*page\.fill\('#baseUrl'[\s\S]*page\.fill\('#modelInput'[\s\S]*const beforeCheck[\s\S]*page\.click\('#profileEditorSaveBtn'\)/);
assert.match(browserChecks, /waitForConnectionProfileEditorMode\(page,[\s\S]*page\.click\('#editProfileBtn'\)[\s\S]*waitForConnectionProfileEditorMode\(page,[\s\S]*page\.fill\('#baseUrl'/, 'profile story must wait for view and edit readiness around one user click');
const ui009ProfileStory = browserChecks.slice(
  browserChecks.indexOf('export async function assertConnectionSettingsProfileStoryLoop'),
  browserChecks.indexOf('export async function assertSettingsFocusTrap'),
);
const createdProfileBarrier = browserChecks.slice(
  browserChecks.indexOf('async function waitForCreatedConnectionProfileReady'),
  browserChecks.indexOf('async function selectConnectionProfileAndWait'),
);
for (const marker of ["profileEditorMode === 'view'", "getAttribute('aria-busy') !== 'true'", "querySelector('#profileSelect')", 'currentProfileId', 'visibleAndEnabled(create)', 'visibleAndEnabled(edit)']) {
  assert.ok(createdProfileBarrier.includes(marker), `UI-009 creation barrier marker: ${marker}`);
}
assert.equal(createdProfileBarrier.includes("getAttribute('aria-busy') === 'false'"), false, 'stable readiness must accept an omitted aria-busy attribute');
assert.equal((ui009ProfileStory.match(/await waitForCreatedConnectionProfileReady\(page,/g) || []).length, 2, 'both UI-009 creates must cross the shared completion barrier');
assert.match(ui009ProfileStory, /profileId: savedProfile\.id, phase: 'saved-profile'[\s\S]*const unsavedProfile/, 'the first create must finish before the second create starts');
const profileApplyBarrier = browserChecks.slice(
  browserChecks.indexOf('async function selectConnectionProfileAndWait'),
  browserChecks.indexOf('async function readAppliedConnectionProfileState'),
);
for (const marker of ['profileSelect', 'currentProfileId', '#baseUrl', '#modelInput', '#apiKey', '#profileSaveKeyToggle', 'isConnectionProfileMutationPending', 'create?.disabled === false', 'edit?.disabled === false']) {
  assert.ok(profileApplyBarrier.includes(marker), `UI-009 profile apply barrier marker: ${marker}`);
}
assert.equal((ui009ProfileStory.match(/await selectConnectionProfileAndWait\(page,/g) || []).length, 6, 'every subsequent UI-009 profile selection must use the shared apply barrier');
assert.doesNotMatch(ui009ProfileStory, /profileSelect\.dispatchEvent\(new Event\('change'/, 'UI-009 story must not bypass the shared async profile apply barrier');
for (const marker of ['stepAriaBusy', 'mutationPending', 'profileCount', 'profileOptionCount', 'profileStatusState', 'profileStatusText', 'createButton']) {
  assert.ok(browserChecks.includes(marker), `UI-009 persistence diagnostics marker: ${marker}`);
}
const postUi009Checks = browserChecks.slice(browserChecks.indexOf('export async function assertSettingsFocusTrap'));
for (const navigation of postUi009Checks.matchAll(/await page\.navigate\(`\$\{origin\}\/`\);/g)) {
  const readinessWindow = postUi009Checks.slice(navigation.index, navigation.index + 240);
  assert.match(readinessWindow, /await waitForAppReady\(page\);/, `post-UI-009 navigation at offset ${navigation.index} must wait for bound handlers`);
}
const exportSecretScenario = browserChecks.slice(
  browserChecks.indexOf('export async function assertBrowserExportDoesNotLeakSavedApiKey'),
  browserChecks.indexOf('export async function assertWorkspaceBackupBrowserRuntimeContract'),
);
assert.match(exportSecretScenario, /editProfileBtn[\s\S]*waitUntil\([\s\S]*profileEditorMode === 'edit'[\s\S]*setValue\('#baseUrl'[\s\S]*profileEditorSaveBtn[\s\S]*waitForExportSecurityPrecondition/, 'export story must wait for profile editor readiness and the persisted security precondition');
assert.doesNotMatch(exportSecretScenario, /profileEditorSaveBtn[\s\S]{0,160}sleep\(/, 'profile save must not use a timing guess');
for (const marker of ['waitForExportSecurityPrecondition', '10_000', 'isConnectionProfileMutationPending', "idbGet(META_STORE, 'app')", 'publicCurrentKeyRedacted', "profile?.apiKey === ''", 'fieldBaseUrlMatches', 'fieldModelMatches', 'fieldSaveKeyMatches', 'fieldKeyMatches', 'persistedProfileFound', 'persistedSaveKeyMatches', 'persistedKeyMatches', 'actionsEnabled']) {
  assert.ok(exportSecretScenario.includes(marker), `export security precondition marker: ${marker}`);
}
assert.match(exportSecretScenario, /getAttribute\('aria-busy'\) !== 'true'/, 'export security barrier must accept absent or false aria-busy');
assert.doesNotMatch(exportSecretScenario, /profileEditorMode === 'view'[\s\S]{0,180}getAttribute\('aria-busy'\) === 'false'/, 'export security barrier must not require a serialized false aria-busy value');
assert.equal(
  exportSecretScenario.indexOf("await idbGet(META_STORE, 'app')") < exportSecretScenario.indexOf('const profile = app.state.profiles.find'),
  true,
  'the security barrier must read the current in-memory profile after the asynchronous IndexedDB observation',
);
const exportWaitDiagnostics = exportSecretScenario.slice(
  exportSecretScenario.indexOf("throw new Error('Timed out waiting for export assertion"),
  exportSecretScenario.indexOf('const setValue ='),
);
for (const marker of ['slice(-8)', 'phase:', 'download:', 'type:', 'size:', 'hasText:', 'textLength:', 'containsEnteredKey:']) {
  assert.ok(exportWaitDiagnostics.includes(marker), `safe export wait diagnostic marker: ${marker}`);
}
assert.doesNotMatch(exportWaitDiagnostics, /downloads:\s*window\.__ui032Downloads/, 'export diagnostics must not expose the raw download records');
assert.doesNotMatch(exportWaitDiagnostics, /\burl\s*:/, 'export diagnostics must not expose object URLs');
assert.doesNotMatch(exportWaitDiagnostics, /\btext\s*:/, 'export diagnostics must not expose downloaded text');
for (const marker of ['panelProfileEditorMode', 'stepProfileEditorMode', 'selectedProfileId', 'currentProfileId', 'openDialogs', 'editButton', 'saveButton']) {
  assert.ok(browserChecks.includes(marker), `profile editor wait diagnostics marker: ${marker}`);
}
assert.doesNotMatch(browserChecks, /page\.click\('#checkBtn'\)|querySelector\('#checkBtn'\)/);
assert.doesNotMatch(browserChecks, /requests\.slice\(\$\{beforeCheck\}\)\.some\([\s\S]{0,220}&&[\s\S]{0,220}connectionProfileCheckStatus/, 'request, live status and focus waits must be diagnosed separately');
assert.match(browserChecks, /requestPaths:[\s\S]*statusState:[\s\S]*statusText:[\s\S]*activeElement:[\s\S]*editProfileBtnExists:/);
assert.match(browserChecks, /const pointerDiagnostic = \(selector\) =>/);
assert.match(browserChecks, /settingsControlDiagnostics/);
assert.match(browserChecks, /settingsContentRequiresScroll/);
assert.match(browserChecks, /settingsContentFullyFits/);
assert.match(browserChecks, /settingsOverflowContract/);
assert.match(browserChecks, /settingsBackgroundScrollStable/);
assert.match(browserChecks, /settingsScrollDiagnostics/);
assert.doesNotMatch(browserChecks, /assert\.equal\(panelState\.settingsScrollable, true/);
assert.match(browserChecks, /data-settings-nav=\"connection\"/);
assert.match(browserChecks, /data-settings-nav=\"context\"/);
assert.match(browserChecks, /'#editProfileBtn'/);
assert.match(browserChecks, /'#profileEditorSaveBtn'/);
assert.match(browserChecks, /'#streamToggle \+ span'/);
assert.doesNotMatch(browserChecks, /for \(const selector of \['#closeSettingsBtn', '#profileEditorSaveBtn', '#loadModelsBtn'\]\)/);
for (const diagnosticField of ['waitPhase,', 'profileEditorStatusText:', 'baseUrlValue:', 'baseUrlValid:', 'submitDisabled:']) {
  assert.equal(browserChecks.includes(diagnosticField), true, `missing save-and-check diagnostic field: ${diagnosticField}`);
}
assert.match(browserChecks, /const beforeLoad = await page\.evaluate\('window\.__browserAcceptance\.requests\.length'\);[\s\S]*requests\.slice\(\$\{beforeLoad\}\)/);
const settingsLayoutSource = browserChecks.slice(
  browserChecks.indexOf('export async function assertSettingsPanelLayout(page)'),
  browserChecks.indexOf('export async function assertConnectionSettingsProfileStoryLoop(page, origin)'),
);
assert.match(settingsLayoutSource, /settings-nav/);
assert.match(settingsLayoutSource, /settings-box/);
assert.match(browserChecks, /connectionProfileCheckStatus[\s\S]*dataset\.state === 'success'/);
assert.match(browserChecks, /connectionProfileCheckStatus[\s\S]*dataset\.state === 'error'/);
assert.match(profileState, /setConnectionProfileCheckStatus/);
const connectionCheck = views.match(/async function checkConnection\(\)\{([\s\S]*?)\n\}/)?.[1] || '';
assert.match(connectionCheck, /setConnectionStatus\('checking','Проверяю подключение…'\)/,
  'connection checks must show their checking state in the global status indicator');
assert.match(connectionCheck, /setConnectionStatus\('success',/,
  'successful connection checks must update the global status indicator');
assert.match(connectionCheck, /setConnectionStatus\('error',/,
  'failed connection checks must update the global status indicator');
assert.match(profileState, /function focusConnectionProfileOpener\(opener=connectionProfileEditorOpener\)/);
assert.match(profileState, /focusConnectionProfileOpener\(opener\)/, 'profile editor actions must restore focus to the captured opener');
const applyProfileSource = profileState.slice(
  profileState.indexOf('async function applyProfile('),
  profileState.indexOf('function beginConnectionProfileCreate('),
);
assert.match(applyProfileSource, /await persistConnectionProfileTransaction\(/);
assert.match(applyProfileSource, /beginConnectionProfileMutation\(\)[\s\S]*try\{[\s\S]*finally\{endConnectionProfileMutation\(\)\}/, 'profile select must hold the shared mutation guard through persistence');
assert.match(applyProfileSource, /connectionProfileLockedSelectValue[\s\S]*return false/, 'competing profile selection must restore the locked selection');
assert.doesNotMatch(applyProfileSource, /saveSettingsToCurrentChat|persistMeta\(/, 'profile switch must not split profile and chat persistence');
assert.match(views, /dom\.profileSelect\.addEventListener\('change',\(\)=>\{applyProfile\(dom\.profileSelect\.value\)\.catch\(reportConnectionProfilePersistenceError\)\}\)/);
assert.match(profileState, /async function deleteConnectionProfile\([\s\S]*setConnectionProfileCheckStatus\(\)/);
assert.match(browserChecks, /checkingStatus:[\s\S]*statusAfterSwitch:[\s\S]*statusAfterLate:/);
assert.match(views, /async function refreshModelCatalog[\s\S]*modelCatalogScopeMatches\(scope\)/, 'catalog completion must retain scoped ownership');
assert.match(views, /async function loadModels\(\)[\s\S]*refreshModelCatalog\(true\)/, 'manual refresh forces a fresh catalog request');
assert.doesNotMatch(views.split('\n').find(line=>line.startsWith('async function loadModels(')), /resetModelCatalogState|checkModelAvailabilityOnce/, 'refresh preserves the prior catalog and never generates');
const cancelCatalogActionsSource = views.slice(
  views.indexOf('function cancelModelCatalogActions()'),
  views.indexOf('function beginModelCatalogAction('),
);
assert.match(cancelCatalogActionsSource, /submitButton\.disabled=profileMutationPending/);
assert.match(views, /function finishModelCatalogAction\([\s\S]*isConnectionProfileMutationPending/);
assert.match(views, /function selectModelById\(modelId\)\{if\(typeof isConnectionProfileMutationPending/);
assert.match(views, /function handleModelPickerKeydown\(event,container\)\{if\(typeof isConnectionProfileMutationPending/);
assert.doesNotMatch(cancelCatalogActionsSource, /submitButton\.disabled=false/);
assert.equal(browserChecks.includes("const competingCheckRecord = await run('deferred', { data: [] }, 'check');"), true);
assert.equal(browserChecks.includes("const competingLoadRecord = await run('success', { data: [{ id: 'provider/load-wins' }] });"), true);
assert.match(browserChecks, /result\.checkThenLoad = \{[\s\S]*statusAfterLate:/);
assert.match(browserChecks, /focused profile second-stage chat failure/);
assert.match(browserChecks, /window\.persistProfileAndCurrentChatAtomically = \(\) => Promise\.reject/);
assert.match(browserChecks, /window\.persistProfileAndCurrentChatAtomically = async \(chat\)/);
const deleteProfileSource = profileState.slice(
  profileState.indexOf('async function deleteConnectionProfile()'),
  profileState.indexOf('// === ФИЧА 3:'),
);
assert.match(deleteProfileSource, /await persistConnectionProfileTransaction\(/, 'delete must use the atomic profile and current-chat path');
assert.match(deleteProfileSource, /beginConnectionProfileMutation\(\)[\s\S]*confirmDialog[\s\S]*finally\{endConnectionProfileMutation\(\)\}/, 'delete must acquire before confirm and always release the shared guard');
assert.doesNotMatch(deleteProfileSource, /saveSettingsToCurrentChat|persistMeta\(/, 'delete must not perform a second non-atomic profile/chat save');
assert.match(browserSuite, /runBrowserAcceptanceSuite\('settings category navigation'/);
assert.match(browserSuite, /assertSettingsCategoryNavigation\(page, origin\)/);

assert.equal(packageJson.scripts['test:settings_view_mode_contract'], 'node tests/settings_view_mode_contract.test.mjs');
assert.equal(packageJson.scripts['test:browser_settings_view_mode'], 'node tests/browser_settings_view_mode.test.mjs');
assert.equal(packageJson.scripts['test:nonbrowser'].split(' && ').includes('npm run test:settings_view_mode_contract'), true);
assert.equal(packageJson.scripts['test:browser:live'].split(' && ').includes('npm run test:browser_settings_view_mode'), true);
assert.equal(packageJson.scripts.verify.split(' && ').includes('npm run test:settings_view_mode_contract'), true);
assert.equal(packageJson.scripts['test:browser'].split(' && ').includes('npm run test:browser_settings_view_mode'), true);


assert.match(html, /id="settingsCurrentSection"/, 'settings header must follow active category');
assert.match(html, /class="settings-category-back"[^>]*>[\s\S]*?Все разделы/, 'mobile back action needs a clear label');
for(const theme of ['system','light','dark']){
  assert.match(html, new RegExp('data-theme-preference="'+theme+'"[^>]*>\\s*<span class="theme-preference-icon"'), 'theme choice needs a vector icon');
}
assert.match(views, /if\(content\)content\.scrollTop=0/, 'settings category change must reset scroll');
assert.match(views, /settings-category-back'\)\?\.focus/, 'mobile category opening must focus a visible control');
assert.match(views, /input\.setAttribute\('aria-label',label\)/, 'unlabelled switches need accessible names');
assert.match(styles, /\.theme-preference-icon svg\{/, 'theme icons need normalized sizing');

console.log('settings view mode contract: PASS');
