import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const root = resolve(import.meta.dirname, '..');

function readRequired(relativePath) {
  const path = resolve(root, relativePath);
  assert.equal(existsSync(path), true, `${relativePath} must exist`);
  return readFileSync(path, 'utf8').replace(/^\uFEFF/, '');
}

const lifecycle = readRequired('tools/test-windows-installer-lifecycle.ps1');

const helperMatch = lifecycle.match(/function Test-LauncherProcessExitedUnsuccessfully \{[\s\S]*?\r?\n\}/);
assert.ok(
  helperMatch,
  'lifecycle harness must expose a null-safe launcher exit classifier instead of comparing ExitCode inline',
);
const helper = helperMatch[0].replace(/\r\n/g, '\n');
assert.match(helper, /if \(-not \$Process\.HasExited\) \{ return \$false \}/, 'running processes must not count as early exits');
assert.match(
  helper,
  /if \(\$null -eq \$exitCode\) \{ return \$false \}/,
  'an unknown/null ExitCode must not count as a failure; metadata and heartbeat decide',
);
assert.match(helper, /return \(\[int\]\$exitCode -ne 0\)/, 'known non-zero exit codes must still fail fast');
assert.match(
  lifecycle,
  /if \(Test-LauncherProcessExitedUnsuccessfully -Process \$launcherProcess\) \{/,
  'Start-DiagnosticLauncher must use the null-safe classifier',
);
assert.doesNotMatch(
  lifecycle,
  /HasExited -and \$launcherProcess\.ExitCode -ne 0/,
  'inline HasExited/ExitCode comparison is null-unsafe on Windows PowerShell 5.1',
);

const packageJson = JSON.parse(readRequired('package.json'));
assert.equal(
  packageJson.scripts['test:windows_installer_lifecycle_exitcode'],
  'node tests/windows_installer_lifecycle_exitcode.test.mjs',
  'the lifecycle exit classifier must have a dedicated test runner',
);
assert.equal(
  packageJson.scripts['test:nonbrowser'].split(' && ').includes('npm run test:windows_installer_lifecycle_exitcode'),
  true,
  'the lifecycle exit classifier test must run in the deterministic non-browser suite',
);

if (process.platform === 'win32') {
  const scriptPath = join(tmpdir(), `web-chat-exit-classifier-${process.pid}.ps1`);
  const script = [
    helper,
    'function Assert-Case {',
    '  param([string]$Name, $Process, [bool]$Expected)',
    '  $actual = [bool](Test-LauncherProcessExitedUnsuccessfully -Process $Process)',
    '  if ($actual -ne $Expected) { throw "$Name expected $Expected but got $actual" }',
    '  Write-Output "PASS $Name"',
    '}',
    "Assert-Case -Name 'unknown-null-exit' -Process ([pscustomobject]@{ HasExited = $true; ExitCode = $null }) -Expected $false",
    "Assert-Case -Name 'clean-zero-exit' -Process ([pscustomobject]@{ HasExited = $true; ExitCode = 0 }) -Expected $false",
    "Assert-Case -Name 'known-nonzero-exit' -Process ([pscustomobject]@{ HasExited = $true; ExitCode = 3 }) -Expected $true",
    "Assert-Case -Name 'still-running' -Process ([pscustomobject]@{ HasExited = $false; ExitCode = $null }) -Expected $false",
  ].join('\n');

  try {
    writeFileSync(scriptPath, script, 'utf8');
    const output = execFileSync(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', scriptPath],
      { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] },
    );
    for (const name of ['unknown-null-exit', 'clean-zero-exit', 'known-nonzero-exit', 'still-running']) {
      assert.match(output, new RegExp(`PASS ${name}`), `classifier must pass the ${name} case`);
    }
  } finally {
    rmSync(scriptPath, { force: true });
  }
}

console.log('windows installer lifecycle exit classifier contract passed');
