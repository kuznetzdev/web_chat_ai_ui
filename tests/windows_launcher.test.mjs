import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { resolve } from 'node:path';

const root = resolve(import.meta.dirname, '..');

function readRequired(relativePath) {
  const filePath = resolve(root, relativePath);
  assert.equal(existsSync(filePath), true, `${relativePath} must exist`);
  return readFileSync(filePath, 'utf8').replace(/^\uFEFF/, '');
}

function requireText(source, text, label = text) {
  assert.ok(source.includes(text), `Missing required fragment: ${label}`);
}

function requirePattern(source, pattern, label) {
  assert.match(source, pattern, `Missing required pattern: ${label}`);
}

function escapeRegex(source) {
  return source.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function assertServerScriptArgumentContract(source, label) {
  requireText(source, 'Test-WebChatCommandLineServerScript', `${label} must centralize server script command-line matching`);
  requireText(source, '[switch]$AllowRelativeServerScript', `${label} must make relative server.js matching an explicit metadata-only mode`);
  requireText(source, '$escapedServerScript = [regex]::Escape($normalizedServerScript)', `${label} must escape the normalized server.js path`);
  requireText(source, '$fullPathPattern = "(^|\\s)`"?$escapedServerScript`"?(\\s|$)"', `${label} must require token boundaries around full server.js paths`);
  requirePattern(source, /if \(-not \$AllowRelativeServerScript\) \{[\s\S]*return \$false[\s\S]*server\\\.js"\?\(\\s\|\$\)/, `${label} must reject relative server.js unless metadata mode is explicit`);
  requirePattern(source, /Test-WebChatCommandLine[\s\S]*Test-WebChatCommandLineServerScript -CommandLine \$CommandLine -ServerScript \$metadataServerScript -AllowRelativeServerScript/, `${label} saved-pid verification may allow bounded relative server.js after metadata binding`);
  requirePattern(source, /Test-WebChatLegacyProcess[\s\S]*Test-WebChatCommandLineServerScript -CommandLine \(\[string\]\$cimProcess\.CommandLine\) -ServerScript \$serverScript(?: -AllowRelativeServerScript)?[\s\S]*return \$false/s, `${label} legacy fallback must use bounded server.js matching`);
  assert.doesNotMatch(source, /\$normalizedCommandLine\.IndexOf\(\$normalized(?:Current)?ServerScript/, `${label} must not trust server.js by raw substring search`);

  const relativePattern = /(^|\s)"?server\.js"?(\s|$)/i;
  assert.equal(relativePattern.test('node server.js'), true, `${label} must accept ordinary node server.js`);
  assert.equal(relativePattern.test('node "server.js"'), true, `${label} must accept quoted relative server.js`);
  assert.equal(relativePattern.test('node server.js.bak'), false, `${label} must reject server.js.bak`);
  assert.equal(relativePattern.test('node random-server.js-token'), false, `${label} must reject random server.js substrings`);

  const escapedFullPath = escapeRegex(String.raw`C:\Users\Kuznetz\Desktop\proga\web_chat_ai_ui\server.js`);
  const fullPathPattern = new RegExp(String.raw`(^|\s)"?${escapedFullPath}"?(\s|$)`, 'i');
  assert.equal(fullPathPattern.test(String.raw`node "C:\Users\Kuznetz\Desktop\proga\web_chat_ai_ui\server.js"`), true, `${label} must accept quoted Windows server.js paths`);
  assert.equal(fullPathPattern.test(String.raw`node C:\Users\Kuznetz\Desktop\proga\web_chat_ai_ui\server.js`), true, `${label} must accept unquoted Windows server.js paths`);
  assert.equal(fullPathPattern.test(String.raw`node "C:\Users\Kuznetz\Desktop\proga\web_chat_ai_ui\server.js.bak"`), false, `${label} must reject quoted Windows server.js.bak paths`);
  assert.equal(fullPathPattern.test('node server.js'), false, `${label} strict full-path pattern must reject relative server.js`);
}

function assertNoWritableReservedPowerShellVariables(source, label) {
  const reservedVariables = ['pid'];
  for (const variableName of reservedVariables) {
    const assignmentPattern = new RegExp(String.raw`^\s*\$${variableName}\s*(?:=|\+=|-=|\*=|/=|%=)`, 'im');
    assert.doesNotMatch(source, assignmentPattern, `${label} must not assign to PowerShell reserved variable $${variableName.toUpperCase()}`);
  }
}

function assertStopNoPopupEncodingContract(source) {
  requirePattern(source, /if \(\$NoPopup\) \{[\s\S]*\[Console\]::OutputEncoding = \[System\.Text\.Encoding\]::Default[\s\S]*\}/, 'stop NoPopup output must use the default ANSI console encoding so captured text stays readable');
  const noPopupEncodingIndex = source.indexOf('[Console]::OutputEncoding = [System.Text.Encoding]::Default');
  const firstWriteOutputIndex = source.indexOf('Write-Output $Message');
  assert.ok(noPopupEncodingIndex > 0 && noPopupEncodingIndex < firstWriteOutputIndex, 'stop NoPopup encoding must be configured before captured output is written');
}

function assertStopPortOwnerFallbackContract(source) {
  for (const marker of [
    'Get-WebChatPortOwnerPid',
    'Get-NetTCPConnection',
    'netstat',
    'OwningProcess',
    'LocalPort',
    'Listen',
    'Test-WebChatPortOwnerProcess',
  ]) {
    requireText(source, marker, `stop fallback marker ${marker}`);
  }

  requirePattern(source, /Get-WebChatPortOwnerPid[\s\S]*Get-NetTCPConnection[\s\S]*-LocalAddress \$hostName[\s\S]*-LocalPort \$Port[\s\S]*OwningProcess/s, 'stop fallback must resolve only the metadata-selected TCP listener owner pid');
  requirePattern(source, /Get-WebChatPortOwnerPid[\s\S]*netstat -ano -p tcp[\s\S]*LISTENING/s, 'stop fallback must keep a netstat owner-pid fallback for older Windows hosts');
  requirePattern(source, /function Test-WebChatPortOwnerProcess[\s\S]*Test-WebChatProcessStart[\s\S]*Test-WebChatCommandLine[\s\S]*Test-WebChatMetadataServer/s, 'stop fallback must require full metadata process identity and live asset markers');
  requirePattern(source, /Test-WebChatMetadata -Metadata \$metadata[\s\S]*Get-WebChatPortOwnerPid -Port \$metadataPortValue[\s\S]*Test-WebChatPortOwnerProcess -ProcessId \$portOwnerPid -Metadata \$metadata/s, 'stop script must use only a fully validated metadata port fallback');
  requirePattern(source, /Stop-Process -Id \$verifiedStopPid/, 'stop script must stop only the verified pid selected by metadata or port-owner fallback');
  assert.doesNotMatch(source, /Stop-Process -Id \$portOwnerPid(?!\w)/, 'stop script must not stop a raw port owner before verification');
  assert.doesNotMatch(source, /Stop-Process\s+-Name\s+node/i, 'stop fallback must not stop node processes by name');
  assert.doesNotMatch(source, /taskkill/i, 'stop fallback must not use taskkill');
}

const packageJson = JSON.parse(readRequired('package.json'));
const launcherSource = readRequired('tools/launcher/WebChatLauncher.cs');
const buildLauncherPs = readRequired('tools/build-launcher.ps1');
const buildIconMjs = readRequired('tools/build-app-icon.mjs');
const startPs = readRequired('tools/start-web-chat.ps1');
const stopPs = readRequired('tools/stop-web-chat.ps1');
const packageWindowsPs = readRequired('tools/package-windows-app.ps1');
const fallbackCmd = readRequired('Запустить Web Chat.cmd');
const projectSources = readRequired('src/app_project_sources.js');
const gitignore = readRequired('.gitignore');
const rootVbsLaunchers = readdirSync(root).filter((name) => name.toLowerCase().endsWith('.vbs')).sort();
assert.deepEqual(rootVbsLaunchers, [], 'VBS launchers are replaced by the native Web Chat.exe entry point');
for (const marker of ['@echo off', '%SystemRoot%\\System32\\WindowsPowerShell\\v1.0\\powershell.exe', '-NoProfile', '-ExecutionPolicy Bypass', '-STA', '%~dp0tools\\start-web-chat.ps1']) {
  requireText(fallbackCmd, marker, `fallback cmd marker ${marker}`);
}
requireText(fallbackCmd, '%*', 'fallback cmd must forward diagnostic and future launcher arguments');
assert.doesNotMatch(projectSources, /Web Chat\.vbs/i, 'project recovery guidance must not point to the removed VBS launcher');
requirePattern(projectSources, /Запустить Web Chat\.cmd[\s\S]*Web Chat\.exe[\s\S]*npm\.cmd run serve/, 'project recovery guidance must list the user fallback, native launcher and developer command');
assertNoWritableReservedPowerShellVariables(startPs, 'start script');
assertNoWritableReservedPowerShellVariables(stopPs, 'stop script');
assert.doesNotMatch(
  packageWindowsPs,
  /[^\x00-\x7F]/,
  'package script must remain ASCII so Windows PowerShell 5 parses it without a UTF-8 BOM',
);

assert.equal(packageJson.scripts['test:windows_launcher'], 'node tests/windows_launcher.test.mjs');
assert.ok(packageJson.scripts['test:nonbrowser'].includes('test:windows_launcher'), 'non-browser tests must include Windows launcher checks');
assert.ok(packageJson.scripts.start.includes('tools/start-web-chat.ps1'), 'npm start must call the Windows start script');
assert.ok(packageJson.scripts['serve:windows'].includes('tools/start-web-chat.ps1'), 'serve:windows must call start script');
assert.ok(packageJson.scripts['stop:windows'].includes('tools/stop-web-chat.ps1'), 'stop:windows must call stop script');
assert.ok(packageJson.scripts['package:windows'].includes('tools/package-windows-app.ps1'), 'package:windows must build a portable Windows app');
assert.deepEqual(packageJson.dependencies ?? {}, {}, 'user startup must not require npm packages');

assert.equal(packageJson.scripts['build:launcher'], 'powershell -NoProfile -ExecutionPolicy Bypass -File tools/build-launcher.ps1');
assert.equal(packageJson.scripts['build:icon'], 'node tools/build-app-icon.mjs');
assert.equal(packageJson.scripts['test:idle_shutdown'], 'node tests/idle_shutdown.test.mjs');
assert.ok(packageJson.scripts['test:nonbrowser'].includes('test:idle_shutdown'), 'non-browser tests must include idle shutdown checks');

for (const marker of [
  'powershell.exe',
  '-NoProfile',
  '-ExecutionPolicy Bypass',
  '-STA',
  'start-web-chat.ps1',
  'UseShellExecute = false',
  'CreateNoWindow = true',
  'RedirectStandardError = true',
  'MessageBox.Show',
  'Mutex',
]) {
  requireText(launcherSource, marker, `native launcher marker ${marker}`);
}
requirePattern(launcherSource, /\[STAThread\]/, 'native launcher must use STA for Windows folder dialogs started downstream');
requirePattern(launcherSource, /BuildMutexName\(Application\.ExecutablePath\)/, 'native launcher mutex must be derived from the executable location');
requirePattern(launcherSource, /WindowsIdentity\.GetCurrent\(\)[\s\S]*SHA256/, 'native launcher mutex must include the current Windows user and a stable path hash');
requirePattern(launcherSource, /new Mutex\(true, mutexName, out createdNew\)[\s\S]*if \(!createdNew\)[\s\S]*return 0;/, 'native launcher must ignore a second double click for the same app copy while the first start is running');
assert.doesNotMatch(launcherSource, /Global\\WebChatAiUiLauncher/, 'launcher mutex must not block unrelated app copies or users');
requirePattern(launcherSource, /NormalizeCurrentProcessEnvironment\(\)[\s\S]*GetEnvironmentVariables\(EnvironmentVariableTarget\.Process\)[\s\S]*new Dictionary<string, string>\(StringComparer\.OrdinalIgnoreCase\)[\s\S]*SetEnvironmentVariable\(key, null, EnvironmentVariableTarget\.Process\)/s, 'launcher must remove case-duplicate Path/PATH keys from its own inherited environment before starting PowerShell');
assert.doesNotMatch(launcherSource, /startInfo\.EnvironmentVariables/, 'launcher must not materialize duplicate Path/PATH keys through ProcessStartInfo');
requirePattern(launcherSource, /Main\(string\[\] args\)[\s\S]*--diagnostic[\s\S]*Launch\(diagnostic\)/, 'launcher must expose a non-interactive diagnostic mode that executes the real startup path');
requirePattern(launcherSource, /diagnostic[\s\S]*--diagnostic/, 'launcher diagnostic mode must disable startup popups and browser opening');
requirePattern(launcherSource, /if \(diagnostic\)[\s\S]*Console\.Error\.WriteLine[\s\S]*else[\s\S]*ShowError/s, 'launcher diagnostic failures must reach stderr without a hidden MessageBox');
for (const marker of ['CreateJobObject', 'SetInformationJobObject', 'AssignProcessToJobObject', 'JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE']) {
  requireText(launcherSource, marker, `launcher process-tree guard marker ${marker}`);
}
requirePattern(launcherSource, /bool jobAssigned = job\.TryAssign\(process\)[\s\S]*jobAssigned[\s\S]*TerminateVerifiedProcessTree/s, 'launcher must fall back to its verified PowerShell descendant tree when nested Job assignment is unavailable');
requireText(buildLauncherPs, '/reference:System.Management.dll', 'launcher build must reference the scoped descendant process query API');
requirePattern(launcherSource, /if \(!process\.WaitForExit\(StartupWaitMs\)\)[\s\S]*job\.Dispose\(\)[\s\S]*process\.WaitForExit/s, 'launcher timeout must terminate its assigned PowerShell tree before releasing the mutex');
requirePattern(launcherSource, /Application\.ExecutablePath/, 'native launcher must resolve the app root from its own location');
assert.doesNotMatch(launcherSource, /taskkill|cmd\.exe/i, 'native launcher must not shell out to cmd or taskkill');
assert.doesNotMatch(launcherSource, /GetProcesses\(|Win32_Process(?! WHERE ParentProcessId)/i, 'launcher fallback must never enumerate or terminate unrelated processes');
requirePattern(launcherSource, /SELECT ProcessId FROM Win32_Process WHERE ParentProcessId = [^\r\n]+[\s\S]*Process\.GetProcessById\(childId\)[\s\S]*process\.Kill\(\)/, 'launcher fallback may terminate only descendants verified by parent PID');

for (const marker of [
  'csc.exe',
  '/target:winexe',
  '/win32icon:',
  'Web Chat.exe',
  'build-app-icon.mjs',
  'launcher\\WebChatLauncher.cs',
]) {
  requireText(buildLauncherPs, marker, `launcher build marker ${marker}`);
}
requirePattern(buildLauncherPs, /Microsoft\.NET\\Framework64\\v4\.0\.30319\\csc\.exe/, 'launcher build must locate the in-box .NET Framework compiler');

for (const marker of ['encodeIco', 'encodePng', 'node:zlib', 'web-chat.ico']) {
  requireText(buildIconMjs, marker, `icon build marker ${marker}`);
}

assertStopNoPopupEncodingContract(stopPs);

for (const marker of [
  '$PSScriptRoot',
  'Get-Command node.exe',
  'Resolve-WebChatNodeCommand',
  'runtime\\node\\node.exe',
  'PORT',
  '127.0.0.1',
  '4173',
  '.local',
  'web-chat.pid',
  'web-chat.url',
  'web-chat.log',
  'web-chat.error.log',
  'web-chat-deps.log',
  'web-chat-deps.error.log',
  'web-chat-deps-check.mjs',
  'web-chat-deps-check.error.log',
  'web-chat.json',
  'web-chat-roots.json',
  'package.json',
  'packageVersion',
  'appRoot',
  'sourceAppRoot',
  'runtimeAppRoot',
  'usingRuntimeCopy',
  'serverScript',
  'processStartedAt',
  'LocalApplicationData',
  'WebChatAIUI\\runtime',
  'Get-WebChatShortHash',
  'Get-WebChatFileHash',
  'Get-WebChatRuntimeRoot',
  'Test-WebChatRuntimePath',
  'Test-WebChatMetadataRuntimePath',
  'Set-WebChatAppRoot',
  'Initialize-WebChatRuntimePath',
  'Sync-WebChatRuntimeFiles',
  'robocopy',
  '/MIR',
  '/XD',
  '.git',
  'Read-WebChatPackageJson',
  'Get-WebChatPackageVersion',
  'Get-WebChatRuntimeDependencyNames',
  'Test-WebChatRuntimeDependenciesResolvable',
  'Resolve-WebChatNpmCliPath',
  'Test-WebChatDependenciesReady',
  'Test-WebChatNodeModulesRetryTarget',
  'Clear-WebChatNodeModulesForRetry',
  'Clear-WebChatRuntimeNodeModulesForFreshInstall',
  'Test-WebChatDependencyInstallRetryable',
  'Invoke-WebChatDependencyInstall',
  'Install-WebChatDependencies',
  'Get-Command npm.cmd',
  'npm-cli.js',
  'NODE_NO_WARNINGS',
  'WEB_CHAT_PROJECT_ROOTS_FILE',
  'WEB_CHAT_RUNTIME_ORIGIN',
  'WEB_CHAT_RUNTIME_ORIGIN_FILE',
  'web-chat-origin.json',
  'ENOTEMPTY',
  'npm install --no-audit --no-fund',
  'Get-WebChatMetadataValue',
  'Read-WebChatMetadata',
  'Test-WebChatMetadata',
  'Test-WebChatLegacyMetadata',
  'Test-WebChatLegacyProcess',
  'Test-WebChatProcessStart',
  'Test-WebChatCommandLine',
  'Test-WebChatCommandLineServerScript',
  'Normalize-WebChatPath',
  'Clear-WebChatRunState',
  'Get-CimInstance',
  'server.js',
  'Start-Process',
  '-WindowStyle Hidden',
  'WScript.Shell',
  'TcpListener',
  'Test-WebChatCanonicalPortAvailable',
  'Test-WebChatCanonicalAppServer',
  'X-Web-Chat-Server',
  'web-chat-ai-ui',
]) {
  requireText(startPs, marker, `start script marker ${marker}`);
}
requirePattern(startPs, /SetEnvironmentVariable\('PORT'/, 'start script must set PORT in child environment');
requirePattern(startPs, /GetEnvironmentVariable\('PORT', 'Process'\)[\s\S]*TryParse[\s\S]*1[\s\S]*65535/s, 'an explicitly supplied PORT must be parsed and validated');
requirePattern(startPs, /\$originStateFile\s*=\s*Join-Path \$localDir 'web-chat-origin\.json'/, 'start script must keep the runtime origin marker beside launcher state in source .local');
requirePattern(startPs, /SetEnvironmentVariable\('WEB_CHAT_RUNTIME_ORIGIN', \$url, 'Process'\)/, 'start script must pass the trusted current origin to the server');
requirePattern(startPs, /SetEnvironmentVariable\('WEB_CHAT_RUNTIME_ORIGIN_FILE', \$originStateFile, 'Process'\)/, 'start script must pass the fixed origin marker path to the server');
requirePattern(startPs, /\$port = \$startPort/, 'automatic startup must begin with the preferred canonical port');
requirePattern(startPs, /Invoke-WebRequest -Uri \$Url -Method Head[\s\S]*\$response\.Headers\[\$webChatServerHeader\][\s\S]*\$webChatServerMarker/s, 'start script must trust only the canonical server header marker');
assert.doesNotMatch(startPs, /function Open-WebChatCanonicalUrlIfAvailable/, 'launcher must not reuse a listener from HTTP headers without validated process state');
requirePattern(startPs, /Stop-WebChatCanonicalPortOwnerIfOwned[\s\S]*Get-WebChatCanonicalPortOwnerPid[\s\S]*Test-WebChatPortOwnerProcess/s, 'start script must safely stop own stale process on the canonical port');
requirePattern(startPs, /function Test-WebChatPortOwnerProcess[\s\S]*Test-WebChatCommandLineServerScript -CommandLine \$commandLine -ServerScript \$serverScript[\s\S]*return \$true/s, 'start port-owner cleanup must require the exact current server.js path');
assert.doesNotMatch(startPs.match(/function Test-WebChatPortOwnerProcess[\s\S]*?\n\}/)?.[0] ?? '', /AllowRelativeServerScript/, 'start port-owner cleanup must not trust a relative server.js from another app copy');
requirePattern(startPs, /Test-WebChatMetadataIsCurrentRelease[\s\S]*contentFingerprint[\s\S]*Test-WebChatRunningServerIsFresh/s, 'start script must require current version, fingerprint and asset stamp before reuse');
requirePattern(startPs, /Get-WebChatOccupiedPortMessage[\s\S]*127\.0\.0\.1:4173[\s\S]*IndexedDB[\s\S]*остановится сам|Get-WebChatOccupiedPortMessage[\s\S]*127\.0\.0\.1:4173[\s\S]*Web Chat\.exe[\s\S]*launcher её не остановит/s, 'start script occupied-port message must explain idle shutdown and the IndexedDB/port fallback');
requirePattern(startPs, /if \(-not \(Test-WebChatCanonicalPortAvailable\)\)[\s\S]*Get-FreeLocalPort|if \(-not \(Test-WebChatCanonicalPortAvailable\)\)[\s\S]*Show-WebChatPopup -Message \(Get-WebChatOccupiedPortMessage/s, 'start script must handle an occupied canonical port with stop-or-free-port fallback');
requirePattern(startPs, /Get-FreeLocalPort[\s\S]*for \(\$candidatePort = \$FromPort; \$candidatePort -le 65535; \$candidatePort \+= 1\)/s, 'start script may choose a free port only after own Web Chat stop attempts fail against a foreign occupant');
requirePattern(startPs, /IndexedDB|пустой|другой порт|свободный порт/i, 'start script must warn that a non-canonical port creates a separate IndexedDB origin');
requirePattern(startPs, /Stop-WebChatCanonicalPortOwnerIfOwned[\s\S]*Get-FreeLocalPort/s, 'start script must try stopping own Web Chat before falling back to another port');
requirePattern(startPs, /\$maxAutoPortAttempts\s*=\s*\d+[\s\S]*for \(\$launchAttempt = 1; \$launchAttempt -le \$maxAutoPortAttempts; \$launchAttempt \+= 1\)/s, 'automatic port bind retries must be explicitly bounded');
requirePattern(startPs, /Test-WebChatBindRace[\s\S]*EADDRINUSE[\s\S]*Get-FreeLocalPort -FromPort \(\$port \+ 1\)/s, 'automatic startup may move to the next free port only after a confirmed bind race');
requirePattern(startPs, /if \(\$explicitPortRequested\)[\s\S]*Test-LocalPortFree[\s\S]*exit 1/s, 'an occupied explicitly requested port must fail instead of silently changing ports');
requirePattern(startPs, /else \{[\s\S]*Clear-WebChatRunState[\s\S]*if \(-not \$explicitPortRequested\) \{[\s\S]*Stop-WebChatCanonicalPortOwnerIfOwned/s, 'strict-port stale saved state must not stop an unrelated canonical-port listener');
requirePattern(startPs, /function Wait-WebChatServer[\s\S]*\$ServerProcess\.HasExited[\s\S]*\$response\.Headers\[\$webChatServerHeader\][\s\S]*X-Web-Chat-Asset-Stamp[\s\S]*\$marker -eq \$webChatServerMarker[\s\S]*\$assetStamp, \$ExpectedAssetStamp/s, 'readiness must require the live child, exact server marker and exact asset stamp');
assert.doesNotMatch(startPs, /function Wait-WebChatServer[\s\S]*StatusCode -ge 200 -and \$response\.StatusCode -lt 500[\s\S]*return \$true/s, 'readiness must not accept an arbitrary HTTP listener');
assert.doesNotMatch(startPs, /Content\)\.Contains\('src\/app\.js'\)/, 'start script must not trust a process by static HTML markers only');
assert.doesNotMatch(startPs, /FolderBrowserDialog|Select-ProjectRoot|ShowDialog\s*\(/, 'start script must not select a project folder at startup');
assert.doesNotMatch(startPs, /WEB_CHAT_PROJECT_ROOTS(?!_FILE)|SetEnvironmentVariable\('WEB_CHAT_PROJECT_ROOTS'(?!_FILE)/, 'start script must not mutate project root environment at startup');
requirePattern(startPs, /Start-Process\s+-FilePath\s+\$url/i, 'start script must open saved or new local URL');
requirePattern(startPs, /\$existingProcessVerified = Test-WebChatProcess -ProcessId \$existingPid -Metadata \$existingMetadata[\s\S]*Test-WebChatLegacyProcess -ProcessId \$existingPid -Metadata \$existingMetadata[\s\S]*if \(\$existingProcessVerified\) \{[\s\S]*Test-WebChatMetadataIsCurrentRelease[\s\S]*Test-WebChatRunningServerIsFresh[\s\S]*Open-WebChatUrl -Url \(Build-WebChatLaunchUrl/, 'start script must validate metadata, process, freshness and saved URL marker before opening saved URL');
requirePattern(startPs, /Test-WebChatProcessIdentity[\s\S]*ProcessName -match '\^node'[\s\S]*Test-WebChatProcessStart[\s\S]*process\.Path[\s\S]*metadataNodePath/s, 'reuse fallback must verify PID start time and node executable path when CIM command-line access is unavailable');
assert.doesNotMatch(startPs, /Open-WebChatUrl -Url \$savedUrl\s+Show-WebChatPopup -Message 'Web Chat [^']*'/, 'already-running branch must open URL without success popup');
assert.doesNotMatch(startPs, /Show-WebChatPopup -Message 'Web Chat запущен/, 'successful fresh start must open URL without success popup');
requirePattern(startPs, /Show-WebChatPopup -Message 'Node\.js/, 'start script must still show popup for Node.js errors');
requirePattern(startPs, /\$args -contains '--diagnostic'[\s\S]*function Show-WebChatPopup[\s\S]*if \(\$diagnosticLauncher\)[\s\S]*Write-Error/s, 'non-interactive startup must report popup text through stderr');
requirePattern(startPs, /function Open-WebChatUrl[\s\S]*if \(\$diagnosticLauncher\)[\s\S]*Write-Output \("WEB_CHAT_URL=/s, 'non-interactive startup must report the URL without opening a browser');
requirePattern(startPs, /Resolve-WebChatNodeCommand[\s\S]*runtime\\node\\node\.exe[\s\S]*Get-Command node\.exe/s, 'start script must prefer bundled portable Node.js and keep system Node.js as a developer fallback');
requirePattern(startPs, /Show-WebChatPopup -Message 'npm/, 'start script must show popup for npm errors');
requirePattern(startPs, /Get-WebChatContentFingerprint[\s\S]*Build-WebChatLaunchUrl[\s\S]*Stop-WebChatOwnedProcess/s, 'start script must fingerprint sources, build versioned launch URL, and restart on stale content');
requirePattern(startPs, /contentFingerprint = \$currentContentFingerprint/, 'start metadata must persist contentFingerprint');
requirePattern(startPs, /Get-WebChatMetadataValue -Metadata \$Metadata -Name 'packageVersion'/, 'start script must read packageVersion through safe metadata helper');
requirePattern(startPs, /Get-WebChatMetadataValue -Metadata \$Metadata -Name 'appRoot'/, 'start script must read appRoot through safe metadata helper');
requirePattern(startPs, /Get-WebChatMetadataValue -Metadata \$Metadata -Name 'sourceAppRoot'/, 'start script must read sourceAppRoot through safe metadata helper');
requirePattern(startPs, /Get-WebChatMetadataValue -Metadata \$Metadata -Name 'serverScript'/, 'start script must read serverScript through safe metadata helper');
requirePattern(startPs, /Get-WebChatMetadataValue -Metadata \$Metadata -Name 'nodePath'/, 'start script must read nodePath through safe metadata helper');
requirePattern(startPs, /Get-WebChatMetadataValue -Metadata \$Metadata -Name 'processStartedAt'/, 'start script must read processStartedAt through safe metadata helper');
requirePattern(startPs, /\$metadataPackageVersion -ne \$currentPackageVersion/, 'start script must reject existing process from another package version');
requirePattern(startPs, /Test-WebChatPathEqual -Left \$metadataSourceAppRoot -Right \$sourceAppRoot/, 'start script must compare metadata sourceAppRoot with current source root');
requirePattern(startPs, /Test-WebChatMetadataRuntimePath -Path \$metadataAppRoot/, 'start script must validate stored runtime root without orphaning older runtime processes');
assertServerScriptArgumentContract(startPs, 'start script');
requirePattern(startPs, /Test-WebChatProcess -ProcessId \$existingPid -Metadata \$existingMetadata[\s\S]*Test-WebChatLegacyProcess -ProcessId \$existingPid -Metadata \$existingMetadata[\s\S]*if \(\$existingProcessVerified\)/s, 'start script must preserve old own Web Chat state through a strict legacy process check');
requirePattern(startPs, /Clear-WebChatRunState[\s\S]*Remove-Item -LiteralPath \$pidFile[\s\S]*Remove-Item -LiteralPath \$urlFile[\s\S]*Remove-Item -LiteralPath \$metaFile/, 'start script must clear stale pid/url/meta state');
requirePattern(startPs, /\$packageLockFile = Join-Path \$appRoot 'package-lock\.json'[\s\S]*\$nodeModulesDir = Join-Path \$appRoot 'node_modules'[\s\S]*\$installedPackageLockFile = Join-Path \$appRoot 'node_modules\\\.package-lock\.json'/, 'start script must define dependency and npm metadata paths');
requirePattern(startPs, /LocalApplicationData[\s\S]*WebChatAIUI\\runtime[\s\S]*Get-WebChatRuntimeRoot[\s\S]*package-lock\.json/s, 'start script must derive a local runtime folder from source path, version, and lockfile');
requirePattern(startPs, /Sync-WebChatRuntimeFiles[\s\S]*robocopy[\s\S]*\/MIR[\s\S]*\/XD[\s\S]*node_modules[\s\S]*\.git[\s\S]*\.local/s, 'start script must mirror source files to the local runtime without copying volatile folders');
requirePattern(startPs, /Initialize-WebChatRuntimePath[\s\S]*\$sourceAppRoot\.StartsWith\('\\\\'\)[\s\S]*Set-WebChatAppRoot -Root \$runtimeRoot/s, 'start script must use the local runtime copy for UNC source folders');
requirePattern(startPs, /Test-WebChatRuntimeDependenciesResolvable[\s\S]*Get-WebChatRuntimeDependencyNames[\s\S]*await import\('\$dependencyName'\);[\s\S]*Start-Process[\s\S]*-FilePath \$nodeCommand\.Source[\s\S]*-ArgumentList @\("`"\$depsCheckScriptFile`""\)[\s\S]*-WorkingDirectory \$runtimeAppRoot/s, 'start script must verify dependencies by resolving actual package entry points with Node from the runtime folder');
requirePattern(startPs, /Test-WebChatDependenciesReady[\s\S]*Get-WebChatRuntimeDependencyNames[\s\S]*if \(-not \$dependencyNames\.Length\)[\s\S]*return \$true[\s\S]*\$nodeModulesDir[\s\S]*Test-WebChatRuntimeDependenciesResolvable[\s\S]*\$packageLockFile[\s\S]*\$installedPackageLockFile/s, 'start script must skip npm checks when the app has no runtime dependencies');
requirePattern(startPs, /Test-WebChatNodeModulesRetryTarget[\s\S]*Join-Path \$appRoot 'node_modules'[\s\S]*GetFileName\(\$actualNodeModules\)/s, 'start script must guard node_modules cleanup target');
requirePattern(startPs, /Clear-WebChatNodeModulesForRetry[\s\S]*Test-WebChatNodeModulesRetryTarget[\s\S]*Remove-Item -LiteralPath \$nodeModulesDir -Recurse -Force/s, 'start script must clean only guarded node_modules before retry');
requirePattern(startPs, /Clear-WebChatRuntimeNodeModulesForFreshInstall[\s\S]*\$usingRuntimeCopy[\s\S]*Test-WebChatRuntimePath -Path \$runtimeAppRoot[\s\S]*Test-WebChatNodeModulesRetryTarget[\s\S]*Remove-Item -LiteralPath \$nodeModulesDir -Recurse -Force/s, 'start script must clean only guarded local runtime node_modules before repairing incomplete dependencies');
requirePattern(startPs, /Test-WebChatDependencyInstallRetryable[\s\S]*ENOTEMPTY\|directory not empty\|syscall rename/s, 'start script must retry npm install after partial node_modules rename failures');
requirePattern(startPs, /Invoke-WebChatDependencyInstall[\s\S]*Start-Process[\s\S]*-ArgumentList \$InstallArguments[\s\S]*-WorkingDirectory \$runtimeAppRoot[\s\S]*return \[int\]\$installProcess\.ExitCode/s, 'start script must wrap dependency install for retry in the runtime folder');
requirePattern(startPs, /Resolve-WebChatNpmCliPath[\s\S]*node_modules\\npm\\bin\\npm-cli\.js/s, 'start script must resolve npm cli without relying on cmd current directory');
requirePattern(startPs, /Install-WebChatDependencies[\s\S]*\$installArguments = @\('install', '--no-audit', '--no-fund'\)[\s\S]*\$installArguments = @\("`"\$npmCliPath`"", 'install', '--no-audit', '--no-fund'\)[\s\S]*Invoke-WebChatDependencyInstall -InstallFile \$installFile -InstallArguments \$installArguments/s, 'start script must run npm install synchronously and quote npm-cli.js paths with spaces');
requirePattern(startPs, /Test-WebChatDependencyInstallRetryable -ExitCode \$installExitCode[\s\S]*Clear-WebChatNodeModulesForRetry[\s\S]*Invoke-WebChatDependencyInstall -InstallFile \$installFile -InstallArguments \$installArguments/s, 'start script must retry install once after cleaning partial node_modules');
requirePattern(startPs, /SetEnvironmentVariable\('NODE_NO_WARNINGS', '1', 'Process'\)[\s\S]*Invoke-WebChatDependencyInstall[\s\S]*SetEnvironmentVariable\('NODE_NO_WARNINGS', \$oldNodeNoWarnings, 'Process'\)/s, 'start script must suppress Node warnings only for dependency bootstrap and restore the process environment');
requirePattern(startPs, /\$sourceAppRoot\.StartsWith\('\\\\'\)/, 'start script must guard UNC source paths when npm-cli.js is unavailable');
requirePattern(startPs, /if \(-not \(Test-WebChatDependenciesReady -PackageJson \$packageJson\)\)[\s\S]*Clear-WebChatRuntimeNodeModulesForFreshInstall[\s\S]*Install-WebChatDependencies/s, 'start script must repair local runtime dependencies before server startup when needed');
requirePattern(startPs, /sourceAppRoot = \$sourceAppRoot[\s\S]*runtimeAppRoot = \$runtimeAppRoot[\s\S]*usingRuntimeCopy = \$usingRuntimeCopy/s, 'start script must persist source and runtime roots in metadata');
requirePattern(startPs, /SetEnvironmentVariable\('WEB_CHAT_PROJECT_ROOTS_FILE', \$projectRootsFile, 'Process'\)[\s\S]*SetEnvironmentVariable\('WEB_CHAT_PROJECT_ROOTS_FILE', \$oldProjectRootsFile, 'Process'\)/s, 'start script must keep server project roots metadata under the source .local folder');
requirePattern(startPs, /SetEnvironmentVariable\('WEB_CHAT_RUNTIME_ORIGIN', \$url, 'Process'\)[\s\S]*SetEnvironmentVariable\('WEB_CHAT_RUNTIME_ORIGIN', \$oldRuntimeOrigin, 'Process'\)/s, 'start script must restore the inherited runtime origin after child startup');
requirePattern(startPs, /SetEnvironmentVariable\('WEB_CHAT_RUNTIME_ORIGIN_FILE', \$originStateFile, 'Process'\)[\s\S]*SetEnvironmentVariable\('WEB_CHAT_RUNTIME_ORIGIN_FILE', \$oldRuntimeOriginFile, 'Process'\)/s, 'start script must restore the inherited origin marker path after child startup');

const startAlreadyRunningIndex = startPs.indexOf('Open-WebChatUrl -Url (Build-WebChatLaunchUrl -BaseUrl $savedUrl -PackageVersion $currentPackageVersion)');
const startMetadataReadIndex = startPs.indexOf('$existingMetadata = Read-WebChatMetadata');
const startProcessGuardIndex = startPs.indexOf('$existingProcessVerified = Test-WebChatProcess -ProcessId $existingPid -Metadata $existingMetadata');
const startFreshnessGuardIndex = startPs.indexOf('Test-WebChatRunningServerIsFresh -Url $savedUrl -PackageVersion $currentPackageVersion');
assert.ok(startAlreadyRunningIndex > 0, 'start script must open already-running URL through Build-WebChatLaunchUrl');
assert.ok(startMetadataReadIndex > 0 && startMetadataReadIndex < startAlreadyRunningIndex, 'start script must read metadata before already-running branch');
assert.ok(startProcessGuardIndex > 0 && startProcessGuardIndex < startAlreadyRunningIndex, 'start script must validate process before already-running branch');
assert.ok(startFreshnessGuardIndex > startProcessGuardIndex && startFreshnessGuardIndex < startAlreadyRunningIndex, 'start script must validate freshness before opening saved URL');
const freshReadyIndex = startPs.lastIndexOf('$ready = Wait-WebChatServer');
const freshPidWriteIndex = startPs.lastIndexOf('Set-Content -LiteralPath $pidFile');
const freshUrlWriteIndex = startPs.lastIndexOf('Set-Content -LiteralPath $urlFile');
const freshMetadataWriteIndex = startPs.lastIndexOf('Set-Content -LiteralPath $metaFile');
const freshOpenIndex = startPs.lastIndexOf('Open-WebChatUrl -Url $launchUrl');
assert.ok(freshReadyIndex > 0, 'fresh start must perform readiness validation');
assert.ok(freshPidWriteIndex > freshReadyIndex, 'fresh pid state must be written only after readiness');
assert.ok(freshUrlWriteIndex > freshReadyIndex, 'fresh URL state must be written only after readiness');
assert.ok(freshMetadataWriteIndex > freshReadyIndex, 'fresh metadata must be written only after readiness');
assert.ok(freshOpenIndex > freshReadyIndex, 'browser must open only after readiness');
assert.doesNotMatch(
  startPs,
  /if \(\$existingProcessVerified\) \{[\s\S]*if \(Test-WebChatCanonicalAppServer -Url \$savedUrl\) \{[\s\S]*\}\s*Clear-WebChatRunState\s*\} else \{/,
  'start script must keep pid/url/meta when an existing own process lacks the new header and the canonical port is occupied',
);
assert.doesNotMatch(startPs, /if \(\$null -ne \$existingPid -and \(Test-ProcessIsAlive -ProcessId \$existingPid\)\)/, 'start script must not trust only Get-Process for existing pid');
assert.doesNotMatch(startPs, /\$Metadata\.(?:packageVersion|appRoot|serverScript|nodePath|processStartedAt)\b/, 'start script must not directly access optional metadata properties under Set-StrictMode');

for (const marker of [
  '$PSScriptRoot',
  '.local',
  'web-chat.pid',
  'web-chat.url',
  'web-chat.json',
  'sourceAppRoot',
  'runtimeAppRoot',
  'Test-WebChatRuntimePath',
  'Get-WebChatMetadataValue',
  'Test-WebChatMetadata',
  'Test-WebChatProcessStart',
  'Test-WebChatCommandLine',
  'Test-WebChatCommandLineServerScript',
  'Normalize-WebChatPath',
  'Stop-Process -Id',
  'Get-CimInstance',
  'server.js',
  'WScript.Shell',
  'Popup',
  'NoPopup',
  'Write-Output $Message',
]) {
  requireText(stopPs, marker, `stop script marker ${marker}`);
}
requirePattern(stopPs, /if \(\$null -eq \$metadata\)[\s\S]*\$savedPidIsStaleOrMissing = \$true/s, 'stop script must not trust missing metadata');
requirePattern(stopPs, /if \(Test-WebChatMetadata -Metadata \$metadata\)[\s\S]*Test-WebChatProcess -ProcessId \$webChatPid -Metadata \$metadata/s, 'stop script must use strict metadata and process verification first');
requirePattern(stopPs, /elseif \(Test-WebChatLegacyMetadata -Metadata \$metadata\)[\s\S]*Test-WebChatLegacyProcess -ProcessId \$webChatPid/s, 'stop script must use legacy metadata fallback only after strict verification fails');
requirePattern(stopPs, /else \{[\s\S]*Метаданные запуска Web Chat не совпадают[\s\S]*exit 1/s, 'stop script must refuse metadata mismatches');
requireText(stopPs, 'Test-WebChatLegacyMetadata', 'stop script must support strict legacy metadata fallback');
requireText(stopPs, 'Test-WebChatLegacyProcess', 'stop script must verify legacy process command line before stopping');
requirePattern(stopPs, /AllowRelativeServerScript[\s\S]*X-Web-Chat-Server|AllowRelativeServerScript[\s\S]*web-chat-ai-ui/s, 'stop port-owner fallback must confirm relative server.js via Web Chat server header');
assertStopPortOwnerFallbackContract(stopPs);
assertServerScriptArgumentContract(stopPs, 'stop script');
requirePattern(stopPs, /function Test-WebChatLegacyProcess[\s\S]*Test-WebChatCommandLineServerScript -CommandLine \(\[string\]\$cimProcess\.CommandLine\) -ServerScript \$serverScript\)[\s\S]*return \$false/s, 'stop legacy fallback must require the exact server.js path');
requirePattern(stopPs, /Get-WebChatMetadataValue -Metadata \$Metadata -Name 'appRoot'/, 'stop script must read appRoot through safe metadata helper');
requirePattern(stopPs, /Get-WebChatMetadataValue -Metadata \$Metadata -Name 'sourceAppRoot'/, 'stop script must read sourceAppRoot through safe metadata helper');
requirePattern(stopPs, /Get-WebChatMetadataValue -Metadata \$Metadata -Name 'runtimeAppRoot'/, 'stop script must read runtimeAppRoot through safe metadata helper');
requirePattern(stopPs, /Get-WebChatMetadataValue -Metadata \$Metadata -Name 'serverScript'/, 'stop script must read serverScript through safe metadata helper');
requirePattern(stopPs, /Get-WebChatMetadataValue -Metadata \$Metadata -Name 'nodePath'/, 'stop script must read nodePath through safe metadata helper');
requirePattern(stopPs, /Get-WebChatMetadataValue -Metadata \$Metadata -Name 'processStartedAt'/, 'stop script must read processStartedAt through safe metadata helper');
requirePattern(stopPs, /Test-WebChatPathEqual -Left \$metadataSourceAppRoot -Right \$sourceAppRoot/, 'stop script must compare metadata sourceAppRoot with current source root');
requirePattern(stopPs, /Test-WebChatRuntimePath -Path \$metadataRuntimeAppRoot/, 'stop script must validate recorded runtime folder before trusting metadata');
requirePattern(stopPs, /Join-Path \$metadataRuntimeAppRoot 'server\.js'[\s\S]*Test-WebChatPathEqual -Left \$metadataServerScript -Right \$expectedServerScript/, 'stop script must accept server script inside the recorded runtime folder');
assert.doesNotMatch(stopPs, /\$Metadata\.(?:appRoot|serverScript|nodePath|processStartedAt)\b/, 'stop script must not directly access optional metadata properties under Set-StrictMode');

const stopProcessIndex = stopPs.indexOf('Stop-Process -Id $verifiedStopPid');
const missingMetadataGuardIndex = stopPs.indexOf('if ($null -eq $metadata)');
const metadataMismatchGuardIndex = stopPs.indexOf('Метаданные запуска Web Chat не совпадают');
assert.ok(missingMetadataGuardIndex > 0 && missingMetadataGuardIndex < stopProcessIndex, 'missing metadata guard must run before Stop-Process');
assert.ok(metadataMismatchGuardIndex > 0 && metadataMismatchGuardIndex < stopProcessIndex, 'metadata mismatch guard must run before Stop-Process');

requirePattern(gitignore, /(^|\n)(\*\.local|\.local\/)(\r?\n|$)/, '.local files must be ignored by git');

for (const marker of [
  'NodeVersion',
  'nodejs.org/dist',
  'runtime\\node',
  'Web Chat.exe',
  'build-launcher.ps1',
  'build-app-icon.mjs',
  'GETTING_STARTED.txt',
  'ExtractToDirectory',
  'System.IO.Compression.ZipFile',
  'WebChatAIUI-',
  'Assert-PathInside',
]) {
  requireText(packageWindowsPs, marker, `windows package marker ${marker}`);
}
requirePattern(packageWindowsPs, /Copy-WebChatItem[\s\S]*'src'[\s\S]*'tools'[\s\S]*'assets'[\s\S]*'server\.js'[\s\S]*'local_chat_ui\.html'/s, 'package script must copy the app entry point and runtime files');
requirePattern(packageWindowsPs, /foreach \(\$file in @\([\s\S]*\$fallbackLauncherFile[\s\S]*\)\) \{[\s\S]*Copy-WebChatItem -RelativePath \$file/s, 'portable package must include the fallback cmd launcher');
requirePattern(packageWindowsPs, /build-launcher\.ps1[\s\S]*-OutputPath \(Join-Path \$distRoot 'Web Chat\.exe'\)/s, 'package script must build the native launcher into the distribution');
requirePattern(packageWindowsPs, /nodejs\.org\/dist[\s\S]*Invoke-WebRequest[\s\S]*ZipFile\]::ExtractToDirectory\(\$nodeZipPath,\s*\$extractRoot\)[\s\S]*node\.exe[\s\S]*runtimeNodeRoot/s, 'package script must download and embed portable Node.js with the .NET Framework-compatible ZIP overload');
assert.doesNotMatch(packageWindowsPs, /Expand-Archive/i, 'package script must not use the PowerShell Archive module extraction overload');
assert.doesNotMatch(packageWindowsPs, /Compress-Archive/, 'package script must avoid the slow PowerShell archive pipeline for the embedded Node.js tree');
requireText(packageWindowsPs, '3C624E9FBE07E3217552EC52A0F84E2BDC2E6FFA7348F3FDFB9FBF8F42E23FCF', 'package script must pin the official Node.js ZIP SHA-256');
requirePattern(packageWindowsPs, /function Get-FileSha256[\s\S]*SHA256\]::Create[\s\S]*File\]::OpenRead[\s\S]*ComputeHash[\s\S]*Assert-NodeZipChecksum/s, 'package script must verify cached and downloaded Node.js bytes with a PowerShell 5.1-compatible .NET implementation');
assert.doesNotMatch(packageWindowsPs, /Get-FileHash/i, 'package script must not depend on the optional Get-FileHash cmdlet');
requirePattern(packageWindowsPs, /Invoke-WebRequest[\s\S]*-TimeoutSec\s+\d+[\s\S]*catch[\s\S]*Node\.js ZIP download failed/s, 'package script must bound and report Node.js archive downloads');
requirePattern(packageWindowsPs, /archiveTempPath[\s\S]*CreateFromDirectory[\s\S]*OpenRead[\s\S]*\$fallbackLauncherFile[\s\S]*(?:File\]::Replace|File\]::Move)/s, 'package script must validate the fallback launcher before atomically publishing the ZIP');
requirePattern(packageWindowsPs, /finally[\s\S]*extractRoot[\s\S]*Remove-Item/s, 'package script must clean extraction scratch data in a finally block');
assert.doesNotMatch(packageWindowsPs, /\.vbs'/, 'portable package must not include legacy VBS launchers');

for (const forbiddenPattern of [
  /Stop-Process\s+-Name\s+node/i,
  /Get-Process\s+node\s*\|/i,
  /taskkill\s+\/IM\s+node(?:\.exe)?/i,
  /killall\s+node/i,
]) {
  assert.doesNotMatch(stopPs, forbiddenPattern, 'stop script must not mass-kill node processes');
}

console.log(JSON.stringify({
  ok: true,
  checks: [
    'native Web Chat.exe launcher starts hidden PowerShell with a single instance guard',
    'launcher and icon build scripts produce the branded entry point',
    'start script does not select a project folder or mutate WEB_CHAT_PROJECT_ROOTS',
    'start script chooses local PORT from 4173 and opens 127.0.0.1 URL',
    'start script persists pid/url/log files under .local',
    'metadata properties are read through safe helpers under Set-StrictMode',
    'stop script stops only the recorded pid after metadata and process verification',
    'stop script refuses missing or mismatched metadata before Stop-Process',
    '.local files are ignored by git',
    'npm scripts include Windows launcher test and serve:windows',
  ],
}, null, 2));
