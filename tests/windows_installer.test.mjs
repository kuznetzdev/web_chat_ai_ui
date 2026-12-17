import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const root = resolve(import.meta.dirname, '..');

function readRequired(relativePath) {
  const path = resolve(root, relativePath);
  assert.equal(existsSync(path), true, `${relativePath} must exist`);
  return readFileSync(path, 'utf8').replace(/^\uFEFF/, '');
}

function requireText(source, text, label = text) {
  assert.ok(source.includes(text), `Missing required fragment: ${label}`);
}

const packageJson = JSON.parse(readRequired('package.json'));
assert.equal(packageJson.version, '0.24.1');
assert.equal(packageJson.scripts['test:windows_installer'], 'node tests/windows_installer.test.mjs');
assert.equal(packageJson.scripts['test:browser_ui_pr3_regression'], 'node tests/browser_ui_pr3_regression.test.mjs', 'PR #3 browser regression must have a dedicated live-browser runner');
assert.equal(packageJson.scripts.test, 'npm run test:nonbrowser && npm run test:browser:live');
assert.equal(packageJson.scripts['test:browser:live'], 'npm run test:browser_download_isolation_live && npm run test:browser_settings_view_mode && npm run test:browser_model_picker_mobile && npm run test:browser_model_picker_all_models && npm run test:browser_toggle_contrast && npm run test:browser_topbar_breakpoints && npm run test:browser_motion && npm run test:browser_toast_dedup && npm run test:browser_agent_editor_tooltips && npm run test:browser_composer_file_actions_grid && npm run test:browser_ui_pr3_regression && npm run test:browser_impeccable_polish && npm run test:browser_doc_storage && npm run test:browser_doc_migration && npm run test:browser_doc_restart && npm run test:browser_document_chat && npm run test:browser_document_pdf && npm run test:browser_chat_reveal && npm run test:browser_document_rag && npm run test:browser_doc_confluence && npm run test:browser_acceptance');
assert.equal(
  packageJson.scripts['test:browser:installer-critical'],
  'npm run test:browser_download_isolation_live && npm run test:composer_frame && node tests/browser_installer_critical.test.mjs',
  'installer release gate must execute the composer focus browser test on a browser-equipped runner',
);
assert.equal(packageJson.scripts['test:nonbrowser'].split(' && ').includes('npm run test:composer_frame'), false, 'browser-dependent composer frame must not run in the deterministic non-browser suite');
assert.ok(packageJson.scripts['test:browser:installer-critical'].split(' && ').includes('npm run test:composer_frame'), 'composer focus test must run in the mandatory browser gate');
assert.match(packageJson.scripts['test:nonbrowser'], /test:windows_installer/);
assert.match(packageJson.scripts['test:nonbrowser'], /test:windows_launcher && npm run test:windows_launcher_concurrency && npm run test:windows_installer/);
assert.match(packageJson.scripts['test:nonbrowser'], /test:menu_model_visual_contract && npm run test:impeccable_polish/);
assert.match(packageJson.scripts['package:windows:installer'], /package-windows-installer\.ps1/);

const installer = readRequired('tools/installer/WebChatAIUI.iss');
for (const required of [
  'AppId={{A6201D46-23DE-4D67-91AA-5465A30E1A98}',
  'PrivilegesRequired=lowest',
  'DefaultDirName={localappdata}\\Programs\\Web Chat AI UI',
  'ArchitecturesAllowed=x64compatible',
  'ArchitecturesInstallIn64BitMode=x64compatible',
  'DefaultGroupName=Web Chat AI UI',
  'LicenseFile={#SourceRoot}\\LICENSE',
  'Name: "desktopicon"',
  'Filename: "{app}\\Web Chat.exe"',
  'Flags: nowait postinstall skipifsilent',
  'Source: "{#SourceRoot}\\*"; DestDir: "{app}"; Flags: ignoreversion recursesubdirs createallsubdirs',
  'function PrepareToInstall(var NeedsRestart: Boolean): String;',
  'function InitializeUninstall(): Boolean;',
  "ExpandConstant('{sys}\\WindowsPowerShell\\v1.0\\powershell.exe')",
  "ExpandConstant('{app}\\tools\\stop-web-chat.ps1')",
  "ExpandConstant('{app}\\unins000.exe')",
]) {
  requireText(installer, required);
}
assert.doesNotMatch(installer, /taskkill|UninstallDelete|\.local\\\*/i);
assert.match(installer, /if ResultCode <> 0 then[\s\S]*Result := False/);
assert.match(installer, /ExistingInstallationDetected[\s\S]*not FileExists\(StopScriptPath\)[\s\S]*Result := False/);

const builder = readRequired('tools/package-windows-installer.ps1');
for (const required of [
  'package-windows-app.ps1',
  'ConvertFrom-Json',
  'ISCC.exe',
  'WebChatAIUI-$appVersion-win-x64-Setup.exe',
  'Get-InstallerSha256',
  'SHA256',
  '/DAppVersion=',
  '/DSourceRoot=',
  '/DOutputRoot=',
]) {
  requireText(builder, required);
}

assert.match(builder, /\[System\.Security\.Cryptography\.SHA256\]::Create\(\)/, 'installer must use SHA256 available in Windows PowerShell 5.1');
assert.match(builder, /ComputeHash\(\$stream\)/, 'installer must hash the complete setup file');
assert.doesNotMatch(builder, /Get-FileHash\b/, 'setup checksum must not rely on a missing PowerShell command');

const workflow = readRequired('.github/workflows/release-windows.yml');
const installerCriticalBrowser = readRequired('tests/browser_installer_critical.test.mjs');
const expectedCriticalChecks = [
  'assertSettingsSimpleAdvancedModeContract',
  'assertConnectionSettingsProfileStoryLoop',
  'assertLocalPersistenceAfterReload',
  'assertBrowserExportDoesNotLeakSavedApiKey',
  'assertWorkspaceBackupBrowserRuntimeContract',
  'assertBrowserImportJsonCreatesSanitizedChat',
];
for (const criticalCheck of expectedCriticalChecks) {
  assert.match(
    installerCriticalBrowser,
    new RegExp(`await ${criticalCheck}\\(page, origin\\)`),
    `installer-critical browser runner must execute ${criticalCheck}`,
  );
}
assert.deepEqual(
  [...installerCriticalBrowser.matchAll(/await (assert\w+)\(page, origin\);/g)].map((match) => match[1]),
  expectedCriticalChecks,
  'installer-critical runner must execute exactly the approved critical checks in order',
);
assert.doesNotMatch(installerCriticalBrowser, /browser_(?:chat_runtime|files_project|context_settings|layout_dialogs|local_user_entry)\.test\.mjs/);
const downloadIsolationLive = readRequired('tests/browser_download_isolation_live.test.mjs');
assert.match(downloadIsolationLive, /if \(process\.env\.REQUIRE_BROWSER === '1'\)[\s\S]*throw new Error/);

const releaseNote = readRequired('docs/releases/0.24.0.md');
for (const required of ['контекстного окна', 'Настройки подключения', 'opt-in', 'не собраны']) {
  requireText(releaseNote, required, `release note: ${required}`);
}
assert.match(releaseNote, /Windows-пакеты[\s\S]*не собраны/);
for (const required of [
  'windows-latest',
  'contents: read',
  'contents: write',
  '6.7.3',
  '9c73c3bae7ed48d44112a0f48e66742c00090bdb5bef71d9d3c056c66e97b732',
  'run: npm run test:browser:installer-critical',
  'npm.cmd run test:nonbrowser',
  'npm.cmd run package:windows:installer',
  'tools/test-windows-installer-lifecycle.ps1',
  'SHA256SUMS.txt',
  'actions/checkout@11d5960a326750d5838078e36cf38b85af677262',
  'actions/setup-node@49933ea5288caeca8642d1e84afbd3f7d6820020',
  'actions/upload-artifact@ea165f8d65b6e75b540449e92b4886f43607fa02',
  'actions/download-artifact@d3f86a106a0bac45b974a628896c90dbdf5c8093',
  'softprops/action-gh-release@3bb12739c298aeb8a4eeaf626c5b8d85266b0e65',
  'body_path: docs/releases/${{ github.ref_name }}.md',
]) {
  requireText(workflow, required);
}
requireText(workflow, "'${{ github.ref }}' -ne \"refs/tags/$version\"", 'exact dynamic SemVer tag comparison');
assert.match(workflow, /WebChatAIUI-\$version-win-x64\.zip/);
assert.match(workflow, /WebChatAIUI-\$version-win-x64-Setup\.exe/);
assert.doesNotMatch(workflow, /uses:\s+[^\s]+@(v\d+|main|master)\b/);
const fullTestJob = workflow.slice(workflow.indexOf('  installer-critical-browser:'), workflow.indexOf('  package:'));
const packageJob = workflow.slice(workflow.indexOf('  package:'), workflow.indexOf('  release:'));
const releaseJob = workflow.slice(workflow.indexOf('  release:'));
assert.match(fullTestJob, /runs-on: ubuntu-latest[\s\S]*command -v[\s\S]*test -x[\s\S]*BROWSER_EXECUTABLE_PATH[\s\S]*run: npm run test:nonbrowser[\s\S]*REQUIRE_BROWSER: '1'[\s\S]*run: npm run test:browser:installer-critical/);
assert.doesNotMatch(fullTestJob, /(?:run: npm test|test:browser:live|test:browser_acceptance|continue-on-error|if:\s*failure\(\))/);
assert.match(packageJob, /needs: installer-critical-browser[\s\S]*runs-on: windows-latest[\s\S]*npm\.cmd run test:nonbrowser[\s\S]*package:windows:installer[\s\S]*test-windows-installer-lifecycle\.ps1/);
assert.doesNotMatch(packageJob, /npm\.cmd test\b/);
assert.match(releaseJob, /needs: \[installer-critical-browser, package\]/);
assert.match(releaseJob, /prerelease: true/);
assert.match(workflow, /on:\s*[\s\S]*workflow_dispatch:/);
assert.doesNotMatch(fullTestJob, /if:\s*startsWith\(github\.ref, 'refs\/tags\/0\.'\)/);
assert.doesNotMatch(packageJob, /if:\s*startsWith\(github\.ref, 'refs\/tags\/0\.'\)/);
assert.match(releaseJob, /if: startsWith\(github\.ref, 'refs\/tags\/0\.'\)/);
assert.doesNotMatch(workflow, /continue-on-error:\s*true/);
const nonBrowserPipeline = packageJson.scripts['test:nonbrowser'].split(' && ');
assert.equal(nonBrowserPipeline.includes('npm run test:browser_download_isolation'), true);
for (const browserTest of packageJson.scripts['test:browser:live'].split(' && ')) {
  assert.equal(nonBrowserPipeline.includes(browserTest), false, `${browserTest} must run only in the live browser gate`);
}

const serverTest = readRequired('tests/server.test.mjs');
assert.match(serverTest, /const expectedEnvRoot = await realpath\(projectRoot\)/);
assert.match(serverTest, /const rootsDiagnostic = [\s\S]*rootsPayload[\s\S]*serverErrorOutput[\s\S]*port[\s\S]*WEB_CHAT_PROJECT_ROOTS root must be exposed/);

const lifecycle = readRequired('tools/test-windows-installer-lifecycle.ps1');
assert.match(lifecycle, /foreign-4173\.cjs/, 'test sentinel must run CommonJS require in .cjs despite package type module');
const launcherStart = lifecycle.slice(lifecycle.indexOf('function Start-DiagnosticLauncher'), lifecycle.indexOf('New-Item -ItemType Directory -Path $InstallRoot'));
assert.match(launcherStart, /\$candidateMetadata\.pid[\s\S]*Get-LocalPortOwnerPid -Port \$metadataPort[\s\S]*Get-ProcessIdentity -ProcessId \$metadataPid[\s\S]*Open-DiagnosticHeartbeat/,
  'launcher must verify that the metadata PID is the live port owner before accepting the heartbeat URL');

assert.doesNotMatch(lifecycle, /foreign-4173\.js'/, 'the sentinel filename must not inherit the ESM package mode');
for (const required of [
  '--diagnostic',
  'X-Web-Chat-Server',
  'web-chat-ai-ui',
  'contentFingerprint',
  'installer-lifecycle.sentinel',
  'Get-CimInstance',
  'Win32_Process',
  'Get-ProcessIdentity',
  'Test-ProcessIdentity',
  'installer-lifecycle-owner',
  'Restore-InstallRootOwnership',
  'Write-LifecyclePhase',
  'Write-InstallerFailureDiagnostic',
  'New-ExternalLogPaths',
  'Write-ExternalProcessDiagnostic',
  'Refusing to use an existing lifecycle InstallRoot',
  'Invoke-InstalledUninstaller',
  'Wait-UninstallerCleanup',
  'Assert-InstallerRegistrationRemoved',
  'Get-LocalPortOwnerPid',
  'Assert-PortSentinelUnchanged',
  'Open-DiagnosticHeartbeat',
  'Refresh-DiagnosticHeartbeat',
  'Close-DiagnosticHeartbeat',
  'Write-LocalLogTails',
  'CreatedByHarness',
  '127.0.0.1:4173',
  'Start Menu',
  'CurrentVersion\\Uninstall',
  'Programs\\Web Chat AI UI\\Web Chat AI UI.lnk',
  'LocalApplicationData',
  'Existing Web Chat AI UI installation traces were found',
  '/VERYSILENT',
  '/NORESTART',
]) {
  requireText(lifecycle, required);
}
assert.match(lifecycle, /firstPid[\s\S]*secondPid[\s\S]*\$firstPid -eq \$secondPid/);
assert.match(lifecycle, /Assert-PortSentinelUnchanged[\s\S]*Test-ProcessIdentity/);
assert.match(lifecycle, /sentinel[\s\S]*same-version upgrade/);
assert.doesNotMatch(lifecycle, /taskkill|Stop-Process\s+-Name|Get-Process\s+node/i);
assert.doesNotMatch(lifecycle, /foreach \(\$ownedAppPid[\s\S]*Stop-Process -Id \$ownedAppPid/);
assert.match(lifecycle, /if \(-not \(Test-ProcessIdentity[\s\S]*PID was reused[\s\S]*return \$true[\s\S]*Stop-Process -Id/);
assert.match(lifecycle, /finally \{[\s\S]*Invoke-InstalledUninstaller[\s\S]*Assert-InstallerRegistrationRemoved[\s\S]*Invoke-ScopedInstalledStop[\s\S]*Remove-OwnedInstallRoot/);
assert.match(lifecycle, /Test-Path -LiteralPath \$InstallRoot[\s\S]*Refusing to use an existing lifecycle InstallRoot/);
assert.match(lifecycle, /Get-LocalPortOwnerPid[\s\S]*if \(\$null -eq \$portOwnerPid\)[\s\S]*Start-Process/);
assert.match(lifecycle, /CreatedByHarness[\s\S]*-not \$PortSentinel\.CreatedByHarness\) \{ return \$true \}[\s\S]*Test-ProcessIdentity/);
assert.match(lifecycle, /function Invoke-Setup[\s\S]*Start-Process[\s\S]*-FilePath \$SetupPath[\s\S]*-ArgumentList \$arguments[\s\S]*-Wait[\s\S]*-PassThru[\s\S]*\.ExitCode/);
assert.match(lifecycle, /\$installerLogPath = Join-Path \$tempRoot[\s\S]*\$testId[\s\S]*"\/LOG=\$installerLogPath"/);
assert.match(lifecycle, /Write-LifecyclePhase[\s\S]*Write-InstallerFailureDiagnostic[\s\S]*Get-Content[\s\S]*-Tail/);
assert.doesNotMatch(lifecycle, /&\s+\$SetupPath\b/);
assert.doesNotMatch(lifecycle, /&\s+\$(?:SetupPath|launcherPath|uninstallerPath|powerShellPath|nodePath)\b/);
assert.doesNotMatch(lifecycle, /\$LASTEXITCODE/);
assert.doesNotMatch(lifecycle, /\/GROUP=|\$groupName/);
assert.match(lifecycle, /\$uninstallKey[\s\S]*\$startMenuShortcut[\s\S]*\$defaultInstallRoot[\s\S]*Existing Web Chat AI UI installation traces were found[\s\S]*New-Item -ItemType Directory -Path \$InstallRoot/);
assert.match(lifecycle, /function Restore-InstallRootOwnership[\s\S]*Set-Content -LiteralPath \$ownerMarkerPath -Value \$testId/);
assert.match(lifecycle, /function Invoke-InstalledUninstaller[\s\S]*Start-Process[\s\S]*-Wait[\s\S]*-PassThru[\s\S]*Wait-UninstallerCleanup/);
assert.match(lifecycle, /function Wait-UninstallerCleanup[\s\S]*AddSeconds[\s\S]*Test-Path -LiteralPath \$UninstallerPath[\s\S]*Test-Path -LiteralPath \$launcherPath[\s\S]*Start-Sleep/);
const diagnosticLauncher = lifecycle.slice(
  lifecycle.indexOf('function Start-DiagnosticLauncher'),
  lifecycle.indexOf('New-Item -ItemType Directory -Path $InstallRoot'),
);
assert.match(diagnosticLauncher, /Start-Process[\s\S]*-FilePath \$launcherPath[\s\S]*-RedirectStandardOutput[\s\S]*-RedirectStandardError[\s\S]*-PassThru/);
assert.doesNotMatch(diagnosticLauncher, /Start-Process[\s\S]*-FilePath \$launcherPath[\s\S]*-Wait/);
assert.match(diagnosticLauncher, /AddSeconds[\s\S]*\.Refresh\(\)[\s\S]*Test-LauncherProcessExitedUnsuccessfully -Process \$launcherProcess[\s\S]*\.ExitCode[\s\S]*ConvertFrom-Json[\s\S]*Open-DiagnosticHeartbeat[\s\S]*Wait-Process[\s\S]*-Timeout[\s\S]*\.Refresh\(\)[\s\S]*\.ExitCode/);
assert.match(diagnosticLauncher, /WEB_CHAT_URL=[\s\S]*Get-Content[\s\S]*launcher stdout/i);
assert.match(diagnosticLauncher, /\.Refresh\(\)[\s\S]*if \(-not \$launcherProcess\.HasExited\)[\s\S]*Wait-Process[\s\S]*\.Refresh\(\)[\s\S]*\[int\]\$launcherExitCode = \[int\]\$launcherProcess\.ExitCode/);
assert.match(diagnosticLauncher, /\$completionFailure[\s\S]*Write-ExternalProcessDiagnostic[\s\S]*throw \$completionFailure/);
assert.match(diagnosticLauncher, /\[int\]\$launcherExitCode = \[int\]\$launcherProcess\.ExitCode[\s\S]*exit code=\$launcherExitCode[\s\S]*throw \$completionFailure/);
assert.match(lifecycle, /activeLauncherIdentities[\s\S]*function Stop-TrackedLauncherProcesses[\s\S]*for \(\$index = 0; \$index -lt \$script:activeLauncherIdentities\.Count; \$index\+\+\)[\s\S]*Test-ProcessIdentity[\s\S]*Stop-Process -Id/);
assert.doesNotMatch(lifecycle, /foreach \(\$identity in @\(\$script:activeLauncherIdentities\)\)/);
assert.match(lifecycle, /finally \{[\s\S]*Invoke-InstalledUninstaller[\s\S]*Assert-InstallerRegistrationRemoved[\s\S]*Stop-TrackedLauncherProcesses[\s\S]*Invoke-ScopedInstalledStop/);
assert.match(lifecycle, /catch \{\s*\$primaryError = \$_[\s\S]*primary failure[\s\S]*\}[\s\S]*finally \{[\s\S]*Invoke-CleanupStep[\s\S]*\$cleanupFailures[\s\S]*if \(\$null -ne \$primaryError\)[\s\S]*throw \$primaryError/);
assert.doesNotMatch(lifecycle, /finally \{[\s\S]*throw 'Lifecycle cleanup/);
assert.match(lifecycle, /function Write-LifecyclePhase[\s\S]*\[Console\]::WriteLine/);
assert.doesNotMatch(lifecycle, /function Write-LifecyclePhase[\s\S]*?(?:Write-Output|Write-Host)/);
assert.match(lifecycle, /\$launcherLogPaths = @\(\)[\s\S]*function Write-LauncherLogTails[\s\S]*StdOut[\s\S]*StdErr/);
assert.match(lifecycle, /catch \{\s*\$primaryError = \$_[\s\S]*primary failure[\s\S]*finally \{[\s\S]*Write-LocalLogTails[\s\S]*Write-LauncherLogTails[\s\S]*Invoke-CleanupStep -Name 'uninstaller'/);
assert.match(lifecycle, /Write-LocalLogTails\s*\} catch \{[\s\S]*local log capture failed[\s\S]*try \{\s*Write-LauncherLogTails\s*\} catch \{[\s\S]*launcher log capture failed/);
assert.match(lifecycle, /\$prerequisiteFailureCount = @\([\s\S]*\)\.Count[\s\S]*\$cleanupFailureCount = @\(\$cleanupFailures\)\.Count/);
assert.doesNotMatch(lifecycle, /^\s*\$prerequisiteFailureCount = \(\$cleanupResults \| Where-Object.*\)\.Count$/m);
assert.match(lifecycle, /function New-ExternalLogPaths[\s\S]*\$tempRoot[\s\S]*\$testId[\s\S]*StdOut[\s\S]*StdErr/);
assert.match(lifecycle, /function Write-ExternalProcessDiagnostic[\s\S]*Get-Content[\s\S]*-Tail/);
assert.match(lifecycle, /function Invoke-ScopedInstalledStop[\s\S]*Start-Process[\s\S]*-FilePath \$powerShellPath[\s\S]*-Wait[\s\S]*-PassThru[\s\S]*\.ExitCode/);
assert.match(lifecycle, /function Start-DiagnosticLauncher[\s\S]*ConvertFrom-Json[\s\S]*Open-DiagnosticHeartbeat[\s\S]*Get-ProcessIdentity[\s\S]*X-Web-Chat-Server/);
assert.match(lifecycle, /function Open-DiagnosticHeartbeat[\s\S]*\/api\/project-roots[\s\S]*heartbeatToken/);
assert.match(lifecycle, /function Invoke-DiagnosticHeartbeat[\s\S]*Origin[\s\S]*X-Web-Chat-Token[\s\S]*\/api\/session-heartbeat/);
assert.match(lifecycle, /function Refresh-DiagnosticHeartbeat[\s\S]*Invoke-DiagnosticHeartbeat/);
assert.match(lifecycle, /function Close-DiagnosticHeartbeat[\s\S]*closing[\s\S]*Invoke-DiagnosticHeartbeat/);
assert.match(lifecycle, /Close-DiagnosticHeartbeat[\s\S]*Wait-Condition[\s\S]*Test-ProcessIdentity/);
assert.match(lifecycle, /finally \{[\s\S]*Write-LocalLogTails[\s\S]*Invoke-InstalledUninstaller/);

const currentReleaseNotes = readRequired('docs/releases/0.24.1.md');
requireText(currentReleaseNotes, '# Web Chat AI UI 0.24.1');
requireText(currentReleaseNotes, 'не собраны');
requireText(currentReleaseNotes, 'не заявляются как проверенные');

const releaseNotes = readRequired('docs/releases/0.24.0.md');
requireText(releaseNotes, '# Web Chat AI UI 0.24.0');
requireText(releaseNotes, 'не собраны');
requireText(releaseNotes, 'не заявляются как проверенные');

const changelog = readRequired('CHANGELOG.md');
assert.match(changelog, /## \[0\.24\.1\] - 2026-12-11[\s\S]*## \[0\.24\.0\] - 2026-12-10/);
assert.match(changelog, /## \[0\.24\.0\] - 2026-12-10[\s\S]*## \[0\.23\.4\] - 2026-12-10[\s\S]*## \[0\.23\.2\] - 2026-10-23[\s\S]*## \[0\.23\.1\] - 2026-10-09[\s\S]*## \[0\.23\.0\] - 2026-10-05[\s\S]*## \[0\.22\.2\] - 2026-09-17[\s\S]*## \[0\.22\.1\] - 2026-09-16[\s\S]*## \[0\.22\.0\] - 2026-09-11[\s\S]*## \[0\.21\.7\] - 2026-09-11[\s\S]*## \[0\.21\.6\] - 2026-09-11[\s\S]*## \[0\.21\.5\] - 2026-09-10[\s\S]*## \[0\.21\.4\] - 2026-08-11[\s\S]*## \[0\.21\.3\] - 2026-08-11[\s\S]*## \[0\.21\.2\] - 2026-08-11[\s\S]*## \[0\.21\.1\] - 2026-08-11/);

for (const path of [
  'package-lock.json',
  'src/constants.js',
  'tools/verify_ui.mjs',
  'tests/ai_builder.test.mjs',
  'tests/file_parsers.test.mjs',
  'tests/smoke.test.mjs',
  'tests/stage10.test.mjs',
  'README.md',
  'README_TECH.md',
  'docs/architecture.md',
  'docs/PROJECT_PLAN.md',
  'local_chat_ui.html',
]) {
  requireText(readRequired(path), '0.24.1', `${path} canonical version`);
}

// Historical release notes are intentionally retained as a compatibility fixture.
requireText(readRequired('docs/releases/0.22.2.md'), '# Web Chat AI UI 0.22.2');
requireText(readRequired('docs/releases/0.21.3.md'), '# Web Chat AI UI 0.21.3');
requireText(readRequired('docs/releases/0.21.2.md'), '# Web Chat AI UI 0.21.2');
requireText(readRequired('docs/releases/0.21.1.md'), '# Web Chat AI UI 0.21.1');
requireText(changelog, '## 0.21.0 - Native Windows launcher and idle shutdown');

console.log('windows installer contract passed');
