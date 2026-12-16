import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const harnessSource = await readFile(new URL('./browser_harness.mjs', import.meta.url), 'utf8');
const acceptanceSource = await readFile(new URL('./browser_acceptance_checks.mjs', import.meta.url), 'utf8');
const liveIsolationSource = await readFile(new URL('./browser_download_isolation_live.test.mjs', import.meta.url), 'utf8');
const packageJson = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8'));
for (const marker of ['raceBrowserExit', 'DevTools version endpoint timed out', 'DevTools WebSocket connection timed out', 'createSessionMonitor']) {
  assert.ok(harnessSource.includes(marker), `browser harness must include bounded lifecycle marker: ${marker}`);
}
assert.match(
  harnessSource,
  /const BROWSER_DEVTOOLS_STARTUP_TIMEOUT_MS = 30_000;/,
  'hosted runners must have a bounded 30 second DevTools startup window',
);
const devToolsPortSource = harnessSource.slice(
  harnessSource.indexOf('async function readDevToolsPort'),
  harnessSource.indexOf('function raceBrowserExit'),
);
assert.match(
  devToolsPortSource,
  /browserProcess\.exitCode !== null \|\| browserProcess\.signalCode !== null/,
  'DevTools startup must fail immediately for exit codes and signals',
);
assert.equal(
  devToolsPortSource.indexOf("readFile(activePortPath, 'utf8')") < devToolsPortSource.indexOf('elapsedMs >= timeoutMs'),
  true,
  'the boundary iteration must read DevToolsActivePort before declaring timeout',
);
for (const diagnostic of ['elapsedMs', 'activePortPath', 'stderrTail']) {
  assert.ok(devToolsPortSource.includes(diagnostic), `DevTools startup failure must include ${diagnostic}`);
}
assert.doesNotMatch(devToolsPortSource, /spawn\(/, 'DevTools polling must not retry browser launch');
assert.equal((devToolsPortSource.match(/readDevToolsPort\(/g) || []).length, 1, 'DevTools polling must not recurse');
assert.match(
  harnessSource,
  /if \(!executablePath\)[\s\S]*REQUIRE_BROWSER[\s\S]*throw new Error[\s\S]*skipped: true/,
  'REQUIRE_BROWSER=1 must fail closed when no executable browser is available',
);
assert.match(
  harnessSource,
  /function waitForAppReady[\s\S]*#appDot[\s\S]*classList\.contains\(["']ready["']\)/,
  'app readiness must wait for the ready marker written after bindEvents',
);

assert.match(
  harnessSource,
  /mkdtemp\(join\(tmpdir\(\), 'web-chat-ai-downloads-'\)\)/,
  'browser suites must create a dedicated temporary download directory',
);
assert.match(
  harnessSource,
  /Browser\.setDownloadBehavior[\s\S]*behavior:\s*'allow'[\s\S]*downloadPath:\s*downloadDir/,
  'CDP must route every browser download to the dedicated directory',
);
assert.equal(
  harnessSource.indexOf("connection.send('Browser.setDownloadBehavior'") <
    harnessSource.indexOf("this.connection.send('Target.createTarget'"),
  true,
  'download isolation must be installed before the first browser target is created',
);
assert.match(
  harnessSource,
  /removeBrowserTemporaryDirectories\(this\.ownsUserDataDir \? this\.userDataDir : null, this\.downloadDir\)/,
  'browser close must remove its download directory and only a profile it owns',
);
assert.doesNotMatch(
  harnessSource,
  /(?:process\.env\.(?:userprofile|home)|homedir\s*\(|knownfolders|[\\/]+downloads(?:[\\/]|['"`]))/i,
  'browser test infrastructure must never target a user download directory',
);
const launchSource = harnessSource.slice(
  harnessSource.indexOf('static async launch(executablePath,'),
  harnessSource.indexOf('async newPage()'),
);
assert.match(
  harnessSource,
  /const BROWSER_STDERR_TAIL_MAX_CHARS = 8_000;/,
  'browser stderr retention must have an explicit bounded size',
);
assert.match(
  launchSource,
  /stderrTail\s*=\s*`\$\{stderrTail\}\$\{chunk\}`\.slice\(-BROWSER_STDERR_TAIL_MAX_CHARS\)/,
  'every stderr chunk must immediately truncate the retained tail',
);
assert.doesNotMatch(launchSource, /stderr\s*\+=\s*chunk|let\s+stderr\s*=|const\s+stderr\s*=/, 'browser launch must not retain unbounded stderr');
assert.doesNotMatch(launchSource, /Browser stderr:\\n\$\{stderr\}/, 'browser launch errors must use only the bounded stderr tail');
assert.match(
  launchSource,
  /try\s*\{[\s\S]*mkdtemp\(join\(tmpdir\(\), 'web-chat-ai-browser-'\)\)[\s\S]*mkdtemp\(join\(tmpdir\(\), 'web-chat-ai-downloads-'\)\)[\s\S]*browserProcess\s*=\s*spawn\(/,
  'profile creation, download directory creation, and spawn must share one guarded try block',
);
assert.match(
  launchSource,
  /catch \(error\)\s*\{[\s\S]*terminateBrowserProcess\(browserProcess\)[\s\S]*removeBrowserTemporaryDirectories\(suppliedUserDataDir \? null : userDataDir, downloadDir\)/,
  'launch failures must terminate the browser, remove downloads and preserve a supplied profile',
);
assert.match(
  harnessSource,
  /if \(!exited\) await terminateBrowserProcess\(this\.browserProcess\);[\s\S]*removeBrowserTemporaryDirectories\(this\.ownsUserDataDir \? this\.userDataDir : null, this\.downloadDir\)/,
  'normal shutdown must wait for termination before temporary directory cleanup',
);
assert.match(
  harnessSource,
  /let browser = null;[\s\S]*try\s*\{[\s\S]*browser = await BrowserController\.launch\(executablePath\);[\s\S]*\}\s*finally\s*\{[\s\S]*try\s*\{[\s\S]*if \(browser\) await browser\.close\(\);[\s\S]*\}\s*catch[\s\S]*\}\s*finally\s*\{[\s\S]*await closeServer\(server\);/,
  'the static server must close even when browser launch fails',
);
assert.match(
  harnessSource,
  /if \(lastError\) throw new Error\(`\$\{label\} cleanup failed after retries:/,
  'temporary directory cleanup exhaustion must fail the suite',
);
assert.doesNotMatch(
  acceptanceSource,
  /originalAnchorClick|return\s+originalClick\.call\(this\)/i,
  'browser fixtures must record synthetic downloads without invoking the native anchor click',
);
assert.match(
  acceptanceSource,
  /async function resetSidebarDataMenuState[\s\S]*dispatchEscape\(page\)[\s\S]*#closeSidebarBtn/,
  'sidebar data-menu checks must reset transient UI through user actions',
);
assert.match(
  acceptanceSource,
  /async function openSidebarForDataMenu[\s\S]*resetSidebarDataMenuState[\s\S]*#openSidebarBtn[\s\S]*aria-expanded[\s\S]*sidebar data-menu open failed/,
  'sidebar opening must assert its complete UI contract and report bounded diagnostics',
);
assert.match(
  acceptanceSource,
  /viewport[\s\S]*buttonVisible[\s\S]*buttonExpanded[\s\S]*sidebarClasses[\s\S]*dialogState/,
  'sidebar timeout diagnostics must expose viewport, trigger, sidebar, and dialog state',
);
const sidebarResetSource = acceptanceSource.slice(
  acceptanceSource.indexOf('async function resetSidebarDataMenuState'),
  acceptanceSource.indexOf('export async function assertSidebarDataMenuContract'),
);
assert.doesNotMatch(
  sidebarResetSource,
  /classList\.(?:add|remove|toggle)|setAttribute\(|removeAttribute\(/,
  'sidebar scenario reset must not mutate DOM state directly',
);
assert.match(
  liveIsolationSource,
  /isolatedDownloadDir\s*=\s*downloadDir[\s\S]*assert\.rejects\(\s*access\(isolatedDownloadDir\)/,
  'live cleanup must verify only the exact directory allocated to its own browser run',
);
assert.doesNotMatch(
  liveIsolationSource,
  /listDownloadDirs|beforeDirs|tmpdir\s*\(/,
  'live cleanup must not compare shared temporary directory sets from concurrent suites',
);
const expectedBrowserPipeline = [
  'npm run test:browser_download_isolation',
  'npm run test:browser_download_isolation_live',
  'npm run test:browser_settings_view_mode',
  'npm run test:browser_acceptance',
];
assert.deepEqual(packageJson.scripts['test:browser'].split(' && '), expectedBrowserPipeline, 'test:browser must run the complete isolated browser pipeline');
assert.equal(packageJson.scripts.test, 'npm run test:nonbrowser && npm run test:browser:live');
assert.equal(packageJson.scripts['test:nonbrowser'].split(' && ').includes('npm run test:browser_download_isolation'), true);
assert.equal(
  packageJson.scripts.verify.split(' && ').includes('npm run test:browser_download_isolation'),
  true,
  'download isolation must guard npm run verify',
);

console.log('browser download isolation: PASS');
