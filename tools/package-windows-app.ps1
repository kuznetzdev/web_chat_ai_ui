param(
  [string]$NodeVersion = 'v22.21.1',
  [string]$Architecture = 'x64',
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

foreach ($directory in @('src', 'tools')) {
  Copy-WebChatItem -RelativePath $directory -Directory
}

foreach ($file in @(
  'Web Chat.vbs',
  'Start Web Chat.vbs',
  'Stop Web Chat.vbs',
  'server.js',
  'local_chat_ui.html',
  'package.json',
  'package-lock.json',
  'README.md',
  'README_TECH.md',
  'LICENSE',
  'CHANGELOG.md'
)) {
  Copy-WebChatItem -RelativePath $file
}

New-Item -ItemType Directory -Force -Path $cacheRoot | Out-Null
if (-not (Test-Path -LiteralPath $nodeZipPath -PathType Leaf)) {
  Invoke-WebRequest -Uri $nodeDownloadUrl -OutFile $nodeZipPath -UseBasicParsing
}

$extractRoot = Join-Path $cacheRoot 'extract'
if (Test-Path -LiteralPath $extractRoot) {
  Remove-Item -LiteralPath $extractRoot -Recurse -Force
}
New-Item -ItemType Directory -Force -Path $extractRoot | Out-Null
Expand-Archive -LiteralPath $nodeZipPath -DestinationPath $extractRoot -Force

$extractedNodeRoot = Join-Path $extractRoot $nodeFolderName
if (-not (Test-Path -LiteralPath (Join-Path $extractedNodeRoot 'node.exe') -PathType Leaf)) {
  throw "node.exe was not found in Node.js archive: $nodeZipPath"
}

New-Item -ItemType Directory -Force -Path (Split-Path -Parent $runtimeNodeRoot) | Out-Null
Copy-Item -LiteralPath $extractedNodeRoot -Destination $runtimeNodeRoot -Recurse -Force

if (Test-Path -LiteralPath $archivePath) {
  Remove-Item -LiteralPath $archivePath -Force
}
Compress-Archive -Path (Join-Path $distRoot '*') -DestinationPath $archivePath -Force

[pscustomobject]@{
  ok = $true
  appVersion = $appVersion
  appFolder = $distRoot
  archive = $archivePath
  node = Join-Path $runtimeNodeRoot 'node.exe'
}
