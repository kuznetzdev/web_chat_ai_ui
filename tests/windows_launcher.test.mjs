import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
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

const packageJson = JSON.parse(readRequired('package.json'));
const startVbs = readRequired('Start Web Chat.vbs');
const stopVbs = readRequired('Stop Web Chat.vbs');
const startPs = readRequired('tools/start-web-chat.ps1');
const stopPs = readRequired('tools/stop-web-chat.ps1');
const gitignore = readRequired('.gitignore');

assert.equal(packageJson.scripts['test:windows_launcher'], 'node tests/windows_launcher.test.mjs');
assert.ok(packageJson.scripts.test.includes('test:windows_launcher'), 'npm test must include Windows launcher checks');
assert.ok(packageJson.scripts['serve:windows'].includes('tools/start-web-chat.ps1'), 'serve:windows must call start script');

for (const launcher of [startVbs, stopVbs]) {
  requireText(launcher, 'WScript.Shell', 'VBS must use WScript.Shell');
  requireText(launcher, 'powershell.exe', 'VBS must launch PowerShell');
  requireText(launcher, '-NoProfile', 'VBS must avoid profile scripts');
  requireText(launcher, '-ExecutionPolicy Bypass', 'VBS must bypass local execution policy for this script');
  requireText(launcher, '-STA', 'VBS must use STA for Windows folder dialogs');
  requirePattern(launcher, /\.Run\s+.*,\s*0\s*,\s*False/is, 'VBS must run without visible terminal window');
}
requireText(startVbs, 'tools\\start-web-chat.ps1');
requireText(stopVbs, 'tools\\stop-web-chat.ps1');

for (const marker of [
  '$PSScriptRoot',
  'Get-Command node.exe',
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
  'package.json',
  'packageVersion',
  'appRoot',
  'serverScript',
  'processStartedAt',
  'Read-WebChatPackageJson',
  'Get-WebChatPackageVersion',
  'Get-WebChatRuntimeDependencyNames',
  'Test-WebChatRuntimeDependenciesResolvable',
  'Resolve-WebChatNpmCliPath',
  'Test-WebChatDependenciesReady',
  'Test-WebChatNodeModulesRetryTarget',
  'Clear-WebChatNodeModulesForRetry',
  'Test-WebChatDependencyInstallRetryable',
  'Invoke-WebChatDependencyInstall',
  'Install-WebChatDependencies',
  'Get-Command npm.cmd',
  'npm-cli.js',
  'NODE_NO_WARNINGS',
  'ENOTEMPTY',
  'npm install --no-audit --no-fund',
  'Get-WebChatMetadataValue',
  'Read-WebChatMetadata',
  'Test-WebChatMetadata',
  'Test-WebChatProcessStart',
  'Test-WebChatCommandLine',
  'Normalize-WebChatPath',
  'Clear-WebChatRunState',
  'Get-CimInstance',
  'server.js',
  'Start-Process',
  '-WindowStyle Hidden',
  'WScript.Shell',
  'кнопкой "Код"',
  'TcpListener',
]) {
  requireText(startPs, marker, `start script marker ${marker}`);
}
requirePattern(startPs, /SetEnvironmentVariable\('PORT'/, 'start script must set PORT in child environment');
assert.doesNotMatch(startPs, /FolderBrowserDialog|Select-ProjectRoot|ShowDialog\s*\(/, 'start script must not select a project folder at startup');
assert.doesNotMatch(startPs, /WEB_CHAT_PROJECT_ROOTS|SetEnvironmentVariable\('WEB_CHAT_PROJECT_ROOTS'/, 'start script must not mutate project root environment at startup');
requirePattern(startPs, /Start-Process\s+-FilePath\s+\$url/i, 'start script must open saved or new local URL');
requirePattern(startPs, /if \(Test-WebChatProcess -ProcessId \$existingPid -Metadata \$existingMetadata\)[\s\S]*Open-WebChatUrl -Url \$savedUrl/, 'start script must validate metadata and process before opening saved URL');
assert.doesNotMatch(startPs, /Open-WebChatUrl -Url \$savedUrl\s+Show-WebChatPopup -Message 'Web Chat [^']*'/, 'already-running branch must open URL without success popup');
assert.doesNotMatch(startPs, /if \(\$ready\) \{[\s\S]*Show-WebChatPopup -Message 'Web Chat [^']*'/, 'successful fresh start must open URL without success popup');
requirePattern(startPs, /Show-WebChatPopup -Message 'Node\.js/, 'start script must still show popup for Node.js errors');
requirePattern(startPs, /Show-WebChatPopup -Message 'npm/, 'start script must show popup for npm errors');
requirePattern(startPs, /Get-WebChatMetadataValue -Metadata \$Metadata -Name 'packageVersion'/, 'start script must read packageVersion through safe metadata helper');
requirePattern(startPs, /Get-WebChatMetadataValue -Metadata \$Metadata -Name 'appRoot'/, 'start script must read appRoot through safe metadata helper');
requirePattern(startPs, /Get-WebChatMetadataValue -Metadata \$Metadata -Name 'serverScript'/, 'start script must read serverScript through safe metadata helper');
requirePattern(startPs, /Get-WebChatMetadataValue -Metadata \$Metadata -Name 'nodePath'/, 'start script must read nodePath through safe metadata helper');
requirePattern(startPs, /Get-WebChatMetadataValue -Metadata \$Metadata -Name 'processStartedAt'/, 'start script must read processStartedAt through safe metadata helper');
requirePattern(startPs, /\$metadataPackageVersion -ne \$currentPackageVersion/, 'start script must reject existing process from another package version');
requirePattern(startPs, /Test-WebChatPathEqual -Left \$metadataAppRoot -Right \$appRoot/, 'start script must compare metadata appRoot with current appRoot');
requirePattern(startPs, /Test-WebChatPathEqual -Left \$metadataServerScript -Right \$serverScript/, 'start script must compare metadata serverScript with current serverScript');
requirePattern(startPs, /Test-WebChatCommandLine[\s\S]*\$normalizedServerScript[\s\S]*server\\\.js/, 'start script must accept only current server script command lines');
requirePattern(startPs, /Clear-WebChatRunState[\s\S]*Remove-Item -LiteralPath \$pidFile[\s\S]*Remove-Item -LiteralPath \$urlFile[\s\S]*Remove-Item -LiteralPath \$metaFile/, 'start script must clear stale pid/url/meta state');
requirePattern(startPs, /\$packageLockFile = Join-Path \$appRoot 'package-lock\.json'[\s\S]*\$nodeModulesDir = Join-Path \$appRoot 'node_modules'[\s\S]*\$installedPackageLockFile = Join-Path \$appRoot 'node_modules\\\.package-lock\.json'/, 'start script must define dependency and npm metadata paths');
requirePattern(startPs, /Test-WebChatRuntimeDependenciesResolvable[\s\S]*Get-WebChatRuntimeDependencyNames[\s\S]*await import\('\$dependencyName'\);[\s\S]*Start-Process[\s\S]*-FilePath \$nodeCommand\.Source[\s\S]*-ArgumentList @\("`"\$depsCheckScriptFile`""\)/s, 'start script must verify dependencies by resolving actual package entry points with Node');
requirePattern(startPs, /Test-WebChatDependenciesReady[\s\S]*\$nodeModulesDir[\s\S]*Get-WebChatRuntimeDependencyNames[\s\S]*Test-WebChatRuntimeDependenciesResolvable[\s\S]*\$packageLockFile[\s\S]*\$installedPackageLockFile/s, 'start script must validate installed runtime dependencies and npm metadata');
requirePattern(startPs, /Test-WebChatDependenciesReady[\s\S]*Test-WebChatRuntimeDependenciesResolvable[\s\S]*\$appRoot\.StartsWith\('\\\\'\)[\s\S]*return \$true[\s\S]*\$installedPackageLockFile/s, 'start script must avoid repeated npm install on UNC only after dependencies resolve');
requirePattern(startPs, /Test-WebChatNodeModulesRetryTarget[\s\S]*Join-Path \$appRoot 'node_modules'[\s\S]*GetFileName\(\$actualNodeModules\)/s, 'start script must guard node_modules cleanup target');
requirePattern(startPs, /Clear-WebChatNodeModulesForRetry[\s\S]*Test-WebChatNodeModulesRetryTarget[\s\S]*Remove-Item -LiteralPath \$nodeModulesDir -Recurse -Force/s, 'start script must clean only guarded node_modules before retry');
requirePattern(startPs, /Test-WebChatDependencyInstallRetryable[\s\S]*ENOTEMPTY\|directory not empty\|syscall rename/s, 'start script must retry npm install after partial node_modules rename failures');
requirePattern(startPs, /Invoke-WebChatDependencyInstall[\s\S]*Start-Process[\s\S]*-ArgumentList \$InstallArguments[\s\S]*return \[int\]\$installProcess\.ExitCode/s, 'start script must wrap dependency install for retry');
requirePattern(startPs, /Resolve-WebChatNpmCliPath[\s\S]*node_modules\\npm\\bin\\npm-cli\.js/s, 'start script must resolve npm cli without relying on cmd current directory');
requirePattern(startPs, /Install-WebChatDependencies[\s\S]*\$installArguments = @\('install', '--no-audit', '--no-fund'\)[\s\S]*\$installArguments = @\("`"\$npmCliPath`"", 'install', '--no-audit', '--no-fund'\)[\s\S]*Invoke-WebChatDependencyInstall -InstallFile \$installFile -InstallArguments \$installArguments/s, 'start script must run npm install synchronously and quote npm-cli.js paths with spaces');
requirePattern(startPs, /Test-WebChatDependencyInstallRetryable -ExitCode \$installExitCode[\s\S]*Clear-WebChatNodeModulesForRetry[\s\S]*Invoke-WebChatDependencyInstall -InstallFile \$installFile -InstallArguments \$installArguments/s, 'start script must retry install once after cleaning partial node_modules');
requirePattern(startPs, /SetEnvironmentVariable\('NODE_NO_WARNINGS', '1', 'Process'\)[\s\S]*Invoke-WebChatDependencyInstall[\s\S]*SetEnvironmentVariable\('NODE_NO_WARNINGS', \$oldNodeNoWarnings, 'Process'\)/s, 'start script must suppress Node warnings only for dependency bootstrap and restore the process environment');
requirePattern(startPs, /\$appRoot\.StartsWith\('\\\\'\)/, 'start script must guard UNC paths when npm-cli.js is unavailable');
requirePattern(startPs, /if \(-not \(Test-WebChatDependenciesReady -PackageJson \$packageJson\)\)[\s\S]*Install-WebChatDependencies/s, 'start script must install dependencies before server startup when needed');

const startAlreadyRunningIndex = startPs.indexOf('Open-WebChatUrl -Url $savedUrl');
const startMetadataReadIndex = startPs.indexOf('$existingMetadata = Read-WebChatMetadata');
const startProcessGuardIndex = startPs.indexOf('if (Test-WebChatProcess -ProcessId $existingPid -Metadata $existingMetadata)');
assert.ok(startMetadataReadIndex > 0 && startMetadataReadIndex < startAlreadyRunningIndex, 'start script must read metadata before already-running branch');
assert.ok(startProcessGuardIndex > 0 && startProcessGuardIndex < startAlreadyRunningIndex, 'start script must validate process before already-running branch');
assert.doesNotMatch(startPs, /if \(\$null -ne \$existingPid -and \(Test-ProcessIsAlive -ProcessId \$existingPid\)\)/, 'start script must not trust only Get-Process for existing pid');
assert.doesNotMatch(startPs, /\$Metadata\.(?:packageVersion|appRoot|serverScript|nodePath|processStartedAt)\b/, 'start script must not directly access optional metadata properties under Set-StrictMode');

for (const marker of [
  '$PSScriptRoot',
  '.local',
  'web-chat.pid',
  'web-chat.url',
  'web-chat.json',
  'Get-WebChatMetadataValue',
  'Test-WebChatMetadata',
  'Test-WebChatProcessStart',
  'Test-WebChatCommandLine',
  'Normalize-WebChatPath',
  'Stop-Process -Id',
  'Get-CimInstance',
  'server.js',
  'WScript.Shell',
  'Popup',
]) {
  requireText(stopPs, marker, `stop script marker ${marker}`);
}
requirePattern(stopPs, /if \(\$null -eq \$metadata\)[\s\S]*exit 1/, 'stop script must refuse to stop without metadata');
requirePattern(stopPs, /if \(-not \(Test-WebChatMetadata -Metadata \$metadata\)\)[\s\S]*exit 1/, 'stop script must refuse metadata mismatches');
requirePattern(stopPs, /Get-WebChatMetadataValue -Metadata \$Metadata -Name 'appRoot'/, 'stop script must read appRoot through safe metadata helper');
requirePattern(stopPs, /Get-WebChatMetadataValue -Metadata \$Metadata -Name 'serverScript'/, 'stop script must read serverScript through safe metadata helper');
requirePattern(stopPs, /Get-WebChatMetadataValue -Metadata \$Metadata -Name 'nodePath'/, 'stop script must read nodePath through safe metadata helper');
requirePattern(stopPs, /Get-WebChatMetadataValue -Metadata \$Metadata -Name 'processStartedAt'/, 'stop script must read processStartedAt through safe metadata helper');
requirePattern(stopPs, /Test-WebChatPathEqual -Left \$metadataAppRoot -Right \$appRoot/, 'stop script must compare metadata appRoot with current appRoot');
requirePattern(stopPs, /Test-WebChatPathEqual -Left \$metadataServerScript -Right \$serverScript/, 'stop script must compare metadata serverScript with current serverScript');
requirePattern(stopPs, /Test-WebChatCommandLine[\s\S]*\$normalizedServerScript[\s\S]*server\\\.js/, 'stop script must accept only current server script command lines');
assert.doesNotMatch(stopPs, /\$Metadata\.(?:appRoot|serverScript|nodePath|processStartedAt)\b/, 'stop script must not directly access optional metadata properties under Set-StrictMode');

const stopProcessIndex = stopPs.indexOf('Stop-Process -Id');
const missingMetadataGuardIndex = stopPs.indexOf('if ($null -eq $metadata)');
const metadataMismatchGuardIndex = stopPs.indexOf('if (-not (Test-WebChatMetadata -Metadata $metadata))');
assert.ok(missingMetadataGuardIndex > 0 && missingMetadataGuardIndex < stopProcessIndex, 'missing metadata guard must run before Stop-Process');
assert.ok(metadataMismatchGuardIndex > 0 && metadataMismatchGuardIndex < stopProcessIndex, 'metadata mismatch guard must run before Stop-Process');

requirePattern(gitignore, /(^|\n)(\*\.local|\.local\/)(\r?\n|$)/, '.local files must be ignored by git');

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
    'VBS launchers use hidden PowerShell STA',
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
