param(
  [string]$NodeVersion = 'v22.21.1',
  [string]$Architecture = 'x64',
  [string]$NodeSha256 = '3C624E9FBE07E3217552EC52A0F84E2BDC2E6FFA7348F3FDFB9FBF8F42E23FCF',
  [string]$OutputRoot = ''
)

Set-StrictMode -Version 2.0
$ErrorActionPreference = 'Stop'

$scriptRoot = $PSScriptRoot
$sourceRoot = Split-Path -Parent $scriptRoot
$packageJsonPath = Join-Path $sourceRoot 'package.json'

if (-not (Test-Path -LiteralPath $packageJsonPath -PathType Leaf)) {
  throw 'package.json was not found. Run packaging from the Web Chat repository.'
}

$packageJson = Get-Content -LiteralPath $packageJsonPath -Raw | ConvertFrom-Json
$appVersion = [string]$packageJson.version
if ([string]::IsNullOrWhiteSpace($appVersion)) {
  throw 'package.json does not contain a version.'
}

if ([string]::IsNullOrWhiteSpace($OutputRoot)) {
  $OutputRoot = Join-Path $sourceRoot 'dist'
}

$distRoot = Join-Path $OutputRoot 'Web Chat AI UI'
$runtimeNodeRoot = Join-Path $distRoot 'runtime\node'
$cacheRoot = Join-Path $sourceRoot '.local\package-cache'
$nodeFolderName = "node-$NodeVersion-win-$Architecture"
$nodeZipName = "$nodeFolderName.zip"
$nodeZipPath = Join-Path $cacheRoot $nodeZipName
$nodeDownloadUrl = "https://nodejs.org/dist/$NodeVersion/$nodeZipName"
$archivePath = Join-Path $OutputRoot "WebChatAIUI-$appVersion-win-$Architecture.zip"
$archiveTempPath = "$archivePath.tmp-$PID"
$archiveBackupPath = "$archivePath.bak-$PID"

if ($NodeVersion -ne 'v22.21.1' -or $Architecture -ne 'x64') {
  throw 'A custom NodeVersion or Architecture requires a reviewed pinned checksum and packaging script update.'
}

function Get-FileSha256 {
  param([Parameter(Mandatory = $true)][string]$Path)
  $algorithm = [System.Security.Cryptography.SHA256]::Create()
  $stream = $null
  try {
    $stream = [System.IO.File]::OpenRead($Path)
    $bytes = $algorithm.ComputeHash($stream)
    return [System.BitConverter]::ToString($bytes).Replace('-', '')
  } finally {
    if ($null -ne $stream) { $stream.Dispose() }
    if ($null -ne $algorithm) { $algorithm.Dispose() }
  }
}

function Assert-NodeZipChecksum {
  param([Parameter(Mandatory = $true)][string]$Path)
  $actual = (Get-FileSha256 -Path $Path).ToUpperInvariant()
  if ($actual -ne $NodeSha256.ToUpperInvariant()) {
    throw "Node.js ZIP checksum mismatch: $Path"
  }
}

function Assert-PathInside {
  param(
    [Parameter(Mandatory = $true)][string]$Parent,
    [Parameter(Mandatory = $true)][string]$Child
  )

  $parentFull = [System.IO.Path]::GetFullPath($Parent).TrimEnd('\', '/')
  $childFull = [System.IO.Path]::GetFullPath($Child).TrimEnd('\', '/')
  $prefix = $parentFull + [System.IO.Path]::DirectorySeparatorChar
  if (-not $childFull.StartsWith($prefix, [System.StringComparison]::OrdinalIgnoreCase)) {
    throw "Unsafe package path: $Child"
  }
}

function Copy-WebChatItem {
  param(
    [Parameter(Mandatory = $true)][string]$RelativePath,
    [switch]$Directory
  )

  $source = Join-Path $sourceRoot $RelativePath
  $target = Join-Path $distRoot $RelativePath
  if (-not (Test-Path -LiteralPath $source)) {
    return
  }

  New-Item -ItemType Directory -Force -Path (Split-Path -Parent $target) | Out-Null
  if ($Directory) {
    Copy-Item -LiteralPath $source -Destination $target -Recurse -Force
    return
  }

  Copy-Item -LiteralPath $source -Destination $target -Force
}

New-Item -ItemType Directory -Force -Path $OutputRoot | Out-Null
Assert-PathInside -Parent $sourceRoot -Child $OutputRoot

if (Test-Path -LiteralPath $distRoot) {
  Remove-Item -LiteralPath $distRoot -Recurse -Force
}
New-Item -ItemType Directory -Force -Path $distRoot | Out-Null

$iconScript = Join-Path $scriptRoot 'build-app-icon.mjs'
$iconPath = Join-Path $sourceRoot 'assets\web-chat.ico'
$fallbackLauncherFile = ([char]0x0417) + ([char]0x0430) + ([char]0x043F) + ([char]0x0443) + ([char]0x0441) + ([char]0x0442) + ([char]0x0438) + ([char]0x0442) + ([char]0x044C) + ' Web Chat.cmd'
$nodeCommand = Get-Command node.exe -ErrorAction SilentlyContinue
if ($null -eq $nodeCommand) {
  throw 'Node.js was not found. Packaging needs Node.js to build the application icon.'
}
& $nodeCommand.Source $iconScript '--out' $iconPath
if ($LASTEXITCODE -ne 0) {
  throw 'Failed to build the application icon.'
}

foreach ($directory in @('src', 'tools', 'assets')) {
  Copy-WebChatItem -RelativePath $directory -Directory
}

foreach ($file in @(
  'server.js',
  'local_chat_ui.html',
  'package.json',
  'package-lock.json',
  'README.md',
  'README_TECH.md',
  'LICENSE',
  'CHANGELOG.md',
  $fallbackLauncherFile
)) {
  Copy-WebChatItem -RelativePath $file
}

$launcherScript = Join-Path $scriptRoot 'build-launcher.ps1'
& $launcherScript -OutputPath (Join-Path $distRoot 'Web Chat.exe') -IconPath $iconPath | Out-Null

$firstRunNotes = @(
  'Web Chat AI UI',
  '',
  'How to start:',
  '1. Extract the complete folder to a local directory.',
  '2. Double-click Web Chat.exe.',
  "3. If security software removes the EXE, double-click $fallbackLauncherFile.",
  '4. The chat opens at the first available 127.0.0.1 port, starting with 4173.',
  '',
  'How to stop:',
  'Close every Web Chat browser tab. The local server stops after about 3 minutes.',
  '',
  'Important:',
  '- Run Web Chat.exe from the extracted folder, never from inside the ZIP archive.',
  '- Chat history stays in the browser and is bound to the exact 127.0.0.1 port.',
  '- The API key is sent only to the provider selected in the application settings.'
) -join "`r`n"
Set-Content -LiteralPath (Join-Path $distRoot 'GETTING_STARTED.txt') -Value $firstRunNotes -Encoding UTF8

New-Item -ItemType Directory -Force -Path $cacheRoot | Out-Null
if (-not (Test-Path -LiteralPath $nodeZipPath -PathType Leaf)) {
  $downloadTempPath = "$nodeZipPath.download-$PID"
  try {
    Invoke-WebRequest -Uri $nodeDownloadUrl -OutFile $downloadTempPath -UseBasicParsing -TimeoutSec 120
    Assert-NodeZipChecksum -Path $downloadTempPath
    [System.IO.File]::Move($downloadTempPath, $nodeZipPath)
  } catch {
    throw "Node.js ZIP download failed: $nodeDownloadUrl. $($_.Exception.Message)"
  } finally {
    if (Test-Path -LiteralPath $downloadTempPath) { Remove-Item -LiteralPath $downloadTempPath -Force }
  }
}
Assert-NodeZipChecksum -Path $nodeZipPath

$extractRoot = Join-Path $cacheRoot 'extract'
Add-Type -AssemblyName System.IO.Compression.FileSystem
if (Test-Path -LiteralPath $extractRoot) {
  Remove-Item -LiteralPath $extractRoot -Recurse -Force
}
try {
  New-Item -ItemType Directory -Force -Path $extractRoot | Out-Null
  [System.IO.Compression.ZipFile]::ExtractToDirectory($nodeZipPath, $extractRoot)
  $extractedNodeRoot = Join-Path $extractRoot $nodeFolderName
  if (-not (Test-Path -LiteralPath (Join-Path $extractedNodeRoot 'node.exe') -PathType Leaf)) { throw "node.exe was not found in Node.js archive: $nodeZipPath" }
  New-Item -ItemType Directory -Force -Path (Split-Path -Parent $runtimeNodeRoot) | Out-Null
  Copy-Item -LiteralPath $extractedNodeRoot -Destination $runtimeNodeRoot -Recurse -Force
} finally {
  if (Test-Path -LiteralPath $extractRoot) { Remove-Item -LiteralPath $extractRoot -Recurse -Force }
}

try {
  [System.IO.Compression.ZipFile]::CreateFromDirectory($distRoot, $archiveTempPath, [System.IO.Compression.CompressionLevel]::Optimal, $false)
  $archive = [System.IO.Compression.ZipFile]::OpenRead($archiveTempPath)
  try {
    $entries = @($archive.Entries | ForEach-Object { $_.FullName.Replace('/', '\') })
    foreach ($required in @('Web Chat.exe', $fallbackLauncherFile, 'runtime\node\node.exe', 'GETTING_STARTED.txt')) {
      if ($entries -notcontains $required) { throw "Package validation failed; missing entry: $required" }
    }
  } finally { $archive.Dispose() }
  if (Test-Path -LiteralPath $archivePath) { [System.IO.File]::Replace($archiveTempPath, $archivePath, $archiveBackupPath, $true) } else { [System.IO.File]::Move($archiveTempPath, $archivePath) }
} finally {
  if (Test-Path -LiteralPath $archiveTempPath) { Remove-Item -LiteralPath $archiveTempPath -Force }
  if (Test-Path -LiteralPath $archiveBackupPath) { Remove-Item -LiteralPath $archiveBackupPath -Force }
}

[pscustomobject]@{
  ok = $true
  appVersion = $appVersion
  appFolder = $distRoot
  archive = $archivePath
  node = Join-Path $runtimeNodeRoot 'node.exe'
  launcher = Join-Path $distRoot 'Web Chat.exe'
  icon = Join-Path $distRoot 'assets\web-chat.ico'
}
