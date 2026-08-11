param(
  [string]$OutputPath = '',
  [string]$IconPath = ''
)

Set-StrictMode -Version 2.0
$ErrorActionPreference = 'Stop'

$scriptRoot = $PSScriptRoot
$sourceRoot = Split-Path -Parent $scriptRoot
$launcherSource = Join-Path $scriptRoot 'launcher\WebChatLauncher.cs'

if ([string]::IsNullOrWhiteSpace($OutputPath)) {
  $OutputPath = Join-Path $sourceRoot 'Web Chat.exe'
}
if ([string]::IsNullOrWhiteSpace($IconPath)) {
  $IconPath = Join-Path $sourceRoot 'assets\web-chat.ico'
}

if (-not (Test-Path -LiteralPath $launcherSource -PathType Leaf)) {
  throw "Launcher source was not found: $launcherSource"
}

function Resolve-CscPath {
  $candidates = @(
    (Join-Path $env:WINDIR 'Microsoft.NET\Framework64\v4.0.30319\csc.exe'),
    (Join-Path $env:WINDIR 'Microsoft.NET\Framework\v4.0.30319\csc.exe')
  )

  foreach ($candidate in $candidates) {
    if (Test-Path -LiteralPath $candidate -PathType Leaf) {
      return $candidate
    }
  }

  throw 'csc.exe (.NET Framework 4.0) was not found. Install .NET Framework 4 to build the launcher.'
}

if (-not (Test-Path -LiteralPath $IconPath -PathType Leaf)) {
  $iconScript = Join-Path $scriptRoot 'build-app-icon.mjs'
  $nodeCommand = Get-Command node.exe -ErrorAction SilentlyContinue
  if ($null -eq $nodeCommand) {
    throw "Application icon is missing and Node.js was not found to rebuild it: $IconPath"
  }

  & $nodeCommand.Source $iconScript '--out' $IconPath
  if ($LASTEXITCODE -ne 0) {
    throw "Failed to generate application icon: $IconPath"
  }
}

$csc = Resolve-CscPath
$outputDirectory = Split-Path -Parent $OutputPath
if (-not [string]::IsNullOrWhiteSpace($outputDirectory)) {
  New-Item -ItemType Directory -Force -Path $outputDirectory | Out-Null
}

if (Test-Path -LiteralPath $OutputPath) {
  Remove-Item -LiteralPath $OutputPath -Force
}

$cscArguments = @(
  '/nologo',
  '/target:winexe',
  '/platform:anycpu',
  '/optimize+',
  '/reference:System.dll',
  '/reference:System.Windows.Forms.dll',
  '/reference:System.Management.dll',
  "/win32icon:$IconPath",
  "/out:$OutputPath",
  $launcherSource
)

& $csc $cscArguments
if ($LASTEXITCODE -ne 0) {
  throw "Launcher compilation failed with exit code $LASTEXITCODE."
}

if (-not (Test-Path -LiteralPath $OutputPath -PathType Leaf)) {
  throw "Launcher was not produced: $OutputPath"
}

[pscustomobject]@{
  ok = $true
  launcher = $OutputPath
  icon = $IconPath
  compiler = $csc
}
