param(
  [string]$IsccPath = '',
  [string]$OutputRoot = ''
)

Set-StrictMode -Version 2.0
$ErrorActionPreference = 'Stop'

$scriptRoot = $PSScriptRoot
$sourceRoot = Split-Path -Parent $scriptRoot
$packageJsonPath = Join-Path $sourceRoot 'package.json'
$portableScript = Join-Path $scriptRoot 'package-windows-app.ps1'
$installerScript = Join-Path $scriptRoot 'installer\WebChatAIUI.iss'

if ([string]::IsNullOrWhiteSpace($OutputRoot)) {
  $OutputRoot = Join-Path $sourceRoot 'dist'
}

$packageJson = Get-Content -LiteralPath $packageJsonPath -Raw | ConvertFrom-Json
$appVersion = [string]$packageJson.version
if ($appVersion -notmatch '^0\.[0-9]+\.[0-9]+$') {
  throw "package.json contains an unsupported version: $appVersion"
}

& $portableScript -OutputRoot $OutputRoot | Out-Null
if ($LASTEXITCODE -ne 0) {
  throw 'Portable Windows package failed.'
}

$portableRoot = Join-Path $OutputRoot 'Web Chat AI UI'
$portableArchive = Join-Path $OutputRoot "WebChatAIUI-$appVersion-win-x64.zip"
foreach ($requiredPath in @($installerScript, (Join-Path $portableRoot 'Web Chat.exe'), $portableArchive)) {
  if (-not (Test-Path -LiteralPath $requiredPath -PathType Leaf)) {
    throw "Required installer input was not created: $requiredPath"
  }
}

function Resolve-IsccPath {
  param([string]$RequestedPath)

  if (-not [string]::IsNullOrWhiteSpace($RequestedPath)) {
    $resolved = [System.IO.Path]::GetFullPath($RequestedPath)
    if (-not (Test-Path -LiteralPath $resolved -PathType Leaf)) {
      throw "ISCC.exe was not found at the requested path: $resolved"
    }
    return $resolved
  }

  $command = Get-Command ISCC.exe -ErrorAction SilentlyContinue
  if ($null -ne $command) {
    return $command.Source
  }

  $candidates = @(
    (Join-Path ${env:ProgramFiles(x86)} 'Inno Setup 6\ISCC.exe'),
    (Join-Path $env:LOCALAPPDATA 'Programs\Inno Setup 6\ISCC.exe')
  )
  foreach ($candidate in $candidates) {
    if (-not [string]::IsNullOrWhiteSpace($candidate) -and (Test-Path -LiteralPath $candidate -PathType Leaf)) {
      return $candidate
    }
  }

  throw 'ISCC.exe was not found. Install the pinned Inno Setup version or pass -IsccPath.'
}

$iscc = Resolve-IsccPath -RequestedPath $IsccPath
$setupPath = Join-Path $OutputRoot "WebChatAIUI-$appVersion-win-x64-Setup.exe"
$setupHashPath = "$setupPath.sha256"
if (Test-Path -LiteralPath $setupPath) {
  Remove-Item -LiteralPath $setupPath -Force
}
if (Test-Path -LiteralPath $setupHashPath) {
  Remove-Item -LiteralPath $setupHashPath -Force
}

$compilerArguments = @(
  "/DAppVersion=$appVersion",
  "/DSourceRoot=$portableRoot",
  "/DOutputRoot=$OutputRoot",
  $installerScript
)
& $iscc @compilerArguments
if ($LASTEXITCODE -ne 0) {
  throw "Inno Setup compiler failed with exit code $LASTEXITCODE."
}
if (-not (Test-Path -LiteralPath $setupPath -PathType Leaf)) {
  throw "Inno Setup did not create the exact expected output: $setupPath"
}

function Get-InstallerSha256 {
  param([Parameter(Mandatory = $true)][string]$Path)

  $algorithm = [System.Security.Cryptography.SHA256]::Create()
  $stream = $null
  try {
    $stream = [System.IO.File]::OpenRead($Path)
    return ([System.BitConverter]::ToString($algorithm.ComputeHash($stream))).Replace('-', '').ToLowerInvariant()
  } finally {
    if ($null -ne $stream) { $stream.Dispose() }
    $algorithm.Dispose()
  }
}

$setupHash = Get-InstallerSha256 -Path $setupPath
Set-Content -LiteralPath $setupHashPath -Value "$setupHash  $([System.IO.Path]::GetFileName($setupPath))" -Encoding ASCII

[pscustomobject]@{
  ok = $true
  appVersion = $appVersion
  portableArchive = $portableArchive
  setup = $setupPath
  setupSha256 = $setupHash
  setupHashFile = $setupHashPath
  iscc = $iscc
}
