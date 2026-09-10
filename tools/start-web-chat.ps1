Set-StrictMode -Version 2.0
$ErrorActionPreference = 'Stop'
$diagnosticLauncher = $args -contains '--diagnostic'

$scriptRoot = $PSScriptRoot
$sourceAppRoot = Split-Path -Parent $scriptRoot
$appRoot = $sourceAppRoot
$runtimeBaseDir = Join-Path ([System.Environment]::GetFolderPath([System.Environment+SpecialFolder]::LocalApplicationData)) 'WebChatAIUI\runtime'
$runtimeAppRoot = $appRoot
$usingRuntimeCopy = $false
$localDir = Join-Path $sourceAppRoot '.local'
$runtimeLocalDir = Join-Path $runtimeAppRoot '.local'
$pidFile = Join-Path $localDir 'web-chat.pid'
$urlFile = Join-Path $localDir 'web-chat.url'
$metaFile = Join-Path $localDir 'web-chat.json'
$stdoutLog = Join-Path $localDir 'web-chat.log'
$stderrLog = Join-Path $localDir 'web-chat.error.log'
$depsStdoutLog = Join-Path $localDir 'web-chat-deps.log'
$depsStderrLog = Join-Path $localDir 'web-chat-deps.error.log'
$depsCheckScriptFile = Join-Path $runtimeLocalDir 'web-chat-deps-check.mjs'
$depsCheckStdoutLog = Join-Path $localDir 'web-chat-deps-check.log'
$depsCheckStderrLog = Join-Path $localDir 'web-chat-deps-check.error.log'
$projectRootsFile = Join-Path $localDir 'web-chat-roots.json'
$originStateFile = Join-Path $localDir 'web-chat-origin.json'
$serverScript = Join-Path $appRoot 'server.js'
$packageJsonFile = Join-Path $appRoot 'package.json'
$packageLockFile = Join-Path $appRoot 'package-lock.json'
$nodeModulesDir = Join-Path $appRoot 'node_modules'
$installedPackageLockFile = Join-Path $appRoot 'node_modules\.package-lock.json'
$hostName = '127.0.0.1'
$startPort = 4173
$requestedPortText = [System.Environment]::GetEnvironmentVariable('PORT', 'Process')
$explicitPortRequested = -not [string]::IsNullOrWhiteSpace($requestedPortText)
$requestedPort = 0
$maxAutoPortAttempts = 5
$idleShutdownMs = 180000
$idleStartupGraceMs = 120000
if ($diagnosticLauncher) {
  $idleShutdownMs = 3000
  $idleStartupGraceMs = 5000
}
$webChatServerHeader = 'X-Web-Chat-Server'
$webChatServerMarker = 'web-chat-ai-ui'

function Normalize-WebChatPath {
  param([string]$Path)

  if ([string]::IsNullOrWhiteSpace($Path)) {
    return ''
  }

  return [System.IO.Path]::GetFullPath($Path).TrimEnd([System.IO.Path]::DirectorySeparatorChar, [System.IO.Path]::AltDirectorySeparatorChar)
}

function Test-WebChatPathEqual {
  param(
    [string]$Left,
    [string]$Right
  )

  $normalizedLeft = Normalize-WebChatPath -Path $Left
  $normalizedRight = Normalize-WebChatPath -Path $Right
  return [string]::Equals($normalizedLeft, $normalizedRight, [System.StringComparison]::OrdinalIgnoreCase)
}

function Get-WebChatMetadataValue {
  param(
    $Metadata,
    [Parameter(Mandatory = $true)][string]$Name
  )

  if ($null -eq $Metadata) {
    return ''
  }

  $property = $Metadata.PSObject.Properties[$Name]
  if ($null -eq $property -or $null -eq $property.Value) {
    return ''
  }

  return [string]$property.Value
}

function Get-WebChatShortHash {
  param([Parameter(Mandatory = $true)][string]$Value)

  $sha256 = [System.Security.Cryptography.SHA256]::Create()
  try {
    $bytes = [System.Text.Encoding]::UTF8.GetBytes($Value)
    $hash = $sha256.ComputeHash($bytes)
    return ([System.BitConverter]::ToString($hash) -replace '-', '').Substring(0, 12).ToLowerInvariant()
  } finally {
    $sha256.Dispose()
  }
}

function Get-WebChatFileHash {
  param([Parameter(Mandatory = $true)][string]$Path)

  if (-not (Test-Path -LiteralPath $Path -PathType Leaf)) {
    return 'nolock'
  }

  $sha256 = [System.Security.Cryptography.SHA256]::Create()
  $stream = $null
  try {
    $stream = [System.IO.File]::OpenRead($Path)
    $hash = $sha256.ComputeHash($stream)
    return ([System.BitConverter]::ToString($hash) -replace '-', '').Substring(0, 12).ToLowerInvariant()
  } finally {
    if ($null -ne $stream) {
      $stream.Dispose()
    }
    $sha256.Dispose()
  }
}

function Get-WebChatRuntimeRoot {
  param([Parameter(Mandatory = $true)][string]$PackageVersion)

  $sourceKey = Get-WebChatShortHash -Value ((Normalize-WebChatPath -Path $sourceAppRoot).ToLowerInvariant())
  $lockKey = Get-WebChatFileHash -Path (Join-Path $sourceAppRoot 'package-lock.json')
  $safeVersion = $PackageVersion -replace '[^0-9A-Za-z._-]', '_'
  return Join-Path $runtimeBaseDir "$safeVersion-$sourceKey-$lockKey"
}

function Test-WebChatRuntimePath {
  param([Parameter(Mandatory = $true)][string]$Path)

  $normalizedBase = Normalize-WebChatPath -Path $runtimeBaseDir
  $normalizedPath = Normalize-WebChatPath -Path $Path
  if ([string]::IsNullOrWhiteSpace($normalizedBase) -or [string]::IsNullOrWhiteSpace($normalizedPath)) {
    return $false
  }

  if ([string]::Equals($normalizedBase, $normalizedPath, [System.StringComparison]::OrdinalIgnoreCase)) {
    return $false
  }

  $baseWithSeparator = $normalizedBase + [System.IO.Path]::DirectorySeparatorChar
  return $normalizedPath.StartsWith($baseWithSeparator, [System.StringComparison]::OrdinalIgnoreCase)
}

function Test-WebChatMetadataRuntimePath {
  param([string]$Path)

  if ([string]::IsNullOrWhiteSpace($Path)) {
    return $false
  }

  if (Test-WebChatPathEqual -Left $Path -Right $sourceAppRoot) {
    return $true
  }

  return Test-WebChatRuntimePath -Path $Path
}

function Set-WebChatAppRoot {
  param([Parameter(Mandatory = $true)][string]$Root)

  $script:appRoot = $Root
  $script:runtimeAppRoot = $Root
  $script:runtimeLocalDir = Join-Path $Root '.local'
  $script:depsCheckScriptFile = Join-Path $script:runtimeLocalDir 'web-chat-deps-check.mjs'
  $script:serverScript = Join-Path $Root 'server.js'
  $script:packageJsonFile = Join-Path $Root 'package.json'
  $script:packageLockFile = Join-Path $Root 'package-lock.json'
  $script:nodeModulesDir = Join-Path $Root 'node_modules'
  $script:installedPackageLockFile = Join-Path $Root 'node_modules\.package-lock.json'
}

function Initialize-WebChatRuntimePath {
  param([Parameter(Mandatory = $true)][string]$PackageVersion)

  if ($sourceAppRoot.StartsWith('\\')) {
    $runtimeRoot = Get-WebChatRuntimeRoot -PackageVersion $PackageVersion
    if (-not (Test-WebChatRuntimePath -Path $runtimeRoot)) {
      throw 'Локальная рабочая папка Web Chat не прошла защитную проверку пути.'
    }
    $script:usingRuntimeCopy = $true
    Set-WebChatAppRoot -Root $runtimeRoot
    return
  }

  $script:usingRuntimeCopy = $false
  Set-WebChatAppRoot -Root $sourceAppRoot
}

function Sync-WebChatRuntimeFiles {
  if (-not $usingRuntimeCopy) {
    return
  }

  if (-not (Test-WebChatRuntimePath -Path $runtimeAppRoot)) {
    throw 'Локальная рабочая папка Web Chat не прошла защитную проверку пути.'
  }

  New-Item -ItemType Directory -Force -Path $runtimeBaseDir | Out-Null
  New-Item -ItemType Directory -Force -Path $runtimeAppRoot | Out-Null

  $robocopyArgs = @(
    $sourceAppRoot,
    $runtimeAppRoot,
    '/MIR',
    '/XD',
    'node_modules',
    '.git',
    '.local',
    '/XF',
    '*.log',
    '/NFL',
    '/NDL',
    '/NJH',
    '/NJS',
    '/NP'
  )

  & robocopy @robocopyArgs | Out-Null
  $robocopyExitCode = $LASTEXITCODE
  if ($robocopyExitCode -gt 7) {
    throw "Не удалось синхронизировать локальную рабочую копию Web Chat. robocopy завершился с кодом $robocopyExitCode."
  }
}

function Read-WebChatPackageJson {
  if (-not (Test-Path -LiteralPath $packageJsonFile)) {
    throw 'Не найден package.json рядом с приложением. Проверьте целостность папки Web Chat.'
  }

  try {
    return Get-Content -LiteralPath $packageJsonFile -Raw | ConvertFrom-Json
  } catch {
    throw 'Не удалось прочитать package.json. Проверьте, что файл содержит корректный JSON.'
  }
}

function Get-WebChatPackageVersion {
  param($PackageJson)

  if ($null -eq $PackageJson) {
    return ''
  }

  $property = $PackageJson.PSObject.Properties['version']
  if ($null -eq $property -or $null -eq $property.Value) {
    return ''
  }

  return [string]$property.Value
}

function Get-WebChatRuntimeDependencyNames {
  param($PackageJson)

  if ($null -eq $PackageJson) {
    return @()
  }

  $dependenciesProperty = $PackageJson.PSObject.Properties['dependencies']
  if ($null -eq $dependenciesProperty -or $null -eq $dependenciesProperty.Value) {
    return @()
  }

  $dependencyNames = @()
  foreach ($dependencyProperty in $dependenciesProperty.Value.PSObject.Properties) {
    if ($null -ne $dependencyProperty -and -not [string]::IsNullOrWhiteSpace([string]$dependencyProperty.Name)) {
      $dependencyNames += [string]$dependencyProperty.Name
    }
  }

  return $dependencyNames
}

function Resolve-WebChatNpmCliPath {
  param($NpmCommand)

  if ($null -eq $NpmCommand -or [string]::IsNullOrWhiteSpace([string]$NpmCommand.Source)) {
    return ''
  }

  $npmHome = Split-Path -Parent ([string]$NpmCommand.Source)
  $candidate = Join-Path $npmHome 'node_modules\npm\bin\npm-cli.js'
  if (Test-Path -LiteralPath $candidate -PathType Leaf) {
    return $candidate
  }

  return ''
}

function Resolve-WebChatNodeCommand {
  $bundledNodeCandidates = @(
    (Join-Path $sourceAppRoot 'runtime\node\node.exe'),
    (Join-Path $sourceAppRoot 'node\node.exe')
  )

  foreach ($candidate in $bundledNodeCandidates) {
    if (Test-Path -LiteralPath $candidate -PathType Leaf) {
      return [pscustomobject]@{
        Source = $candidate
        Kind = 'bundled'
      }
    }
  }

  $systemNodeCommand = Get-Command node.exe -ErrorAction SilentlyContinue
  if ($null -eq $systemNodeCommand) {
    return $null
  }

  return $systemNodeCommand
}

function Test-WebChatDependenciesReady {
  param($PackageJson)

  $dependencyNames = @(Get-WebChatRuntimeDependencyNames -PackageJson $PackageJson)
  if (-not $dependencyNames.Length) {
    return $true
  }

  if (-not (Test-Path -LiteralPath $nodeModulesDir -PathType Container)) {
    return $false
  }

  foreach ($dependencyName in $dependencyNames) {
    $dependencyPath = Join-Path $nodeModulesDir $dependencyName
    if (-not (Test-Path -LiteralPath $dependencyPath -PathType Container)) {
      return $false
    }
  }

  if (-not (Test-WebChatRuntimeDependenciesResolvable -PackageJson $PackageJson)) {
    return $false
  }

  if (Test-Path -LiteralPath $packageLockFile -PathType Leaf) {
    if (-not (Test-Path -LiteralPath $installedPackageLockFile -PathType Leaf)) {
      return $false
    }

    $packageLock = Get-Item -LiteralPath $packageLockFile
    $installedPackageLock = Get-Item -LiteralPath $installedPackageLockFile
    if ($packageLock.LastWriteTimeUtc -gt $installedPackageLock.LastWriteTimeUtc) {
      return $false
    }
  }

  return $true
}

function Test-WebChatRuntimeDependenciesResolvable {
  param($PackageJson)

  $dependencyNames = @(Get-WebChatRuntimeDependencyNames -PackageJson $PackageJson)
  if (-not $dependencyNames.Length) {
    return $true
  }

  if ($null -eq $nodeCommand -or [string]::IsNullOrWhiteSpace([string]$nodeCommand.Source)) {
    return $false
  }

  $imports = @()
  foreach ($dependencyName in $dependencyNames) {
    if ($dependencyName -notmatch '^[a-zA-Z0-9@._/-]+$') {
      return $false
    }
    $imports += "await import('$dependencyName');"
  }

  try {
    New-Item -ItemType Directory -Force -Path $runtimeLocalDir | Out-Null
    Set-Content -LiteralPath $depsCheckScriptFile -Value ($imports -join "`n") -Encoding UTF8
    $checkProcess = Start-Process `
      -FilePath $nodeCommand.Source `
      -ArgumentList @("`"$depsCheckScriptFile`"") `
      -WorkingDirectory $runtimeAppRoot `
      -WindowStyle Hidden `
      -RedirectStandardOutput $depsCheckStdoutLog `
      -RedirectStandardError $depsCheckStderrLog `
      -Wait `
      -PassThru

    return $checkProcess.ExitCode -eq 0
  } catch {
    return $false
  }
}

function Test-WebChatNodeModulesRetryTarget {
  $expectedNodeModules = Normalize-WebChatPath -Path (Join-Path $appRoot 'node_modules')
  $actualNodeModules = Normalize-WebChatPath -Path $nodeModulesDir
  if (-not (Test-WebChatPathEqual -Left $expectedNodeModules -Right $actualNodeModules)) {
    return $false
  }

  return [string]::Equals(
    [System.IO.Path]::GetFileName($actualNodeModules),
    'node_modules',
    [System.StringComparison]::OrdinalIgnoreCase
  )
}

function Clear-WebChatNodeModulesForRetry {
  if (-not (Test-WebChatNodeModulesRetryTarget)) {
    throw 'Каталог node_modules не прошёл защитную проверку пути.'
  }

  if (Test-Path -LiteralPath $nodeModulesDir -PathType Container) {
    Remove-Item -LiteralPath $nodeModulesDir -Recurse -Force -ErrorAction Stop
  }
}

function Clear-WebChatRuntimeNodeModulesForFreshInstall {
  if (-not $usingRuntimeCopy) {
    return
  }

  if (-not (Test-WebChatRuntimePath -Path $runtimeAppRoot)) {
    throw 'Локальная рабочая папка Web Chat не прошла защитную проверку пути.'
  }

  if (-not (Test-WebChatNodeModulesRetryTarget)) {
    throw 'Каталог node_modules не прошёл защитную проверку пути.'
  }

  if (Test-Path -LiteralPath $nodeModulesDir -PathType Container) {
    Remove-Item -LiteralPath $nodeModulesDir -Recurse -Force -ErrorAction Stop
  }
}

function Test-WebChatDependencyInstallRetryable {
  param([int]$ExitCode)

  if ($ExitCode -eq 0 -or -not (Test-Path -LiteralPath $depsStderrLog -PathType Leaf)) {
    return $false
  }

  $stderr = Get-Content -LiteralPath $depsStderrLog -Raw -ErrorAction SilentlyContinue
  return [regex]::IsMatch([string]$stderr, 'ENOTEMPTY|directory not empty|syscall rename', [System.Text.RegularExpressions.RegexOptions]::IgnoreCase)
}

function Invoke-WebChatDependencyInstall {
  param(
    [Parameter(Mandatory = $true)][string]$InstallFile,
    [Parameter(Mandatory = $true)][string[]]$InstallArguments
  )

  $installProcess = Start-Process `
    -FilePath $InstallFile `
    -ArgumentList $InstallArguments `
    -WorkingDirectory $runtimeAppRoot `
    -WindowStyle Hidden `
    -RedirectStandardOutput $depsStdoutLog `
    -RedirectStandardError $depsStderrLog `
    -Wait `
    -PassThru

  return [int]$installProcess.ExitCode
}

function Install-WebChatDependencies {
  $npmCommand = Get-Command npm.cmd -ErrorAction SilentlyContinue
  if ($null -eq $npmCommand) {
    $npmCommand = Get-Command npm -ErrorAction SilentlyContinue
  }

  if ($null -eq $npmCommand) {
    Show-WebChatPopup -Message 'npm не найден. Установите Node.js LTS вместе с npm с сайта nodejs.org и запустите Web Chat снова.' -Seconds 0 -Icon 16
    return $false
  }

  $npmCliPath = Resolve-WebChatNpmCliPath -NpmCommand $npmCommand
  $installFile = $npmCommand.Source
  $installArguments = @('install', '--no-audit', '--no-fund')

  if (-not [string]::IsNullOrWhiteSpace($npmCliPath)) {
    $installFile = $nodeCommand.Source
    $installArguments = @("`"$npmCliPath`"", 'install', '--no-audit', '--no-fund')
  } elseif ($sourceAppRoot.StartsWith('\\')) {
    Show-WebChatPopup -Message 'npm найден, но не найден npm-cli.js. Для запуска с сетевого UNC-пути нужен обычный Node.js LTS с npm. Подробности смотрите в .local\web-chat-deps.error.log.' -Seconds 0 -Icon 16
    return $false
  }

  $oldNodeNoWarnings = [System.Environment]::GetEnvironmentVariable('NODE_NO_WARNINGS', 'Process')
  try {
    [System.Environment]::SetEnvironmentVariable('NODE_NO_WARNINGS', '1', 'Process')
    $installExitCode = Invoke-WebChatDependencyInstall -InstallFile $installFile -InstallArguments $installArguments
    if (Test-WebChatDependencyInstallRetryable -ExitCode $installExitCode) {
      Clear-WebChatNodeModulesForRetry
      $installExitCode = Invoke-WebChatDependencyInstall -InstallFile $installFile -InstallArguments $installArguments
    }
  } catch {
    Show-WebChatPopup -Message 'Не удалось запустить npm install --no-audit --no-fund. Подробности смотрите в .local\web-chat-deps.error.log.' -Seconds 0 -Icon 16
    return $false
  } finally {
    [System.Environment]::SetEnvironmentVariable('NODE_NO_WARNINGS', $oldNodeNoWarnings, 'Process')
  }

  if ($installExitCode -ne 0) {
    Show-WebChatPopup -Message 'npm install --no-audit --no-fund завершился с ошибкой. Подробности смотрите в .local\web-chat-deps.error.log.' -Seconds 0 -Icon 16
    return $false
  }

  return $true
}

function Show-WebChatPopup {
  param(
    [Parameter(Mandatory = $true)][string]$Message,
    [string]$Title = 'Web Chat',
    [int]$Seconds = 0,
    [int]$Icon = 64
  )

  if ($diagnosticLauncher) {
    Write-Error -Message $Message -ErrorAction Continue
    return
  }

  try {
    $shell = New-Object -ComObject WScript.Shell
    [void]$shell.Popup($Message, $Seconds, $Title, $Icon)
    return
  } catch {
    try {
      Add-Type -AssemblyName System.Windows.Forms -ErrorAction Stop
      $messageIcon = [System.Windows.Forms.MessageBoxIcon]::Information
      if ($Icon -eq 16) {
        $messageIcon = [System.Windows.Forms.MessageBoxIcon]::Error
      } elseif ($Icon -eq 48) {
        $messageIcon = [System.Windows.Forms.MessageBoxIcon]::Warning
      }
      [void][System.Windows.Forms.MessageBox]::Show(
        $Message,
        $Title,
        [System.Windows.Forms.MessageBoxButtons]::OK,
        $messageIcon
      )
    } catch {
      # No UI channel is available; the launcher is intentionally silent here.
    }
  }
}

function Read-WebChatPid {
  if (-not (Test-Path -LiteralPath $pidFile)) {
    return $null
  }

  $rawPid = (Get-Content -LiteralPath $pidFile -Raw -ErrorAction SilentlyContinue).Trim()
  $parsedPid = 0
  if ([int]::TryParse($rawPid, [ref]$parsedPid) -and $parsedPid -gt 0) {
    return $parsedPid
  }

  Remove-Item -LiteralPath $pidFile -Force -ErrorAction SilentlyContinue
  return $null
}

function Read-WebChatMetadata {
  if (-not (Test-Path -LiteralPath $metaFile)) {
    return $null
  }

  try {
    return Get-Content -LiteralPath $metaFile -Raw | ConvertFrom-Json
  } catch {
    return $null
  }
}

function Test-WebChatMetadata {
  param($Metadata)

  if ($null -eq $Metadata) {
    return $false
  }

  $metadataAppRoot = Get-WebChatMetadataValue -Metadata $Metadata -Name 'appRoot'
  $metadataServerScript = Get-WebChatMetadataValue -Metadata $Metadata -Name 'serverScript'
  $metadataNodePath = Get-WebChatMetadataValue -Metadata $Metadata -Name 'nodePath'
  $metadataProcessStartedAt = Get-WebChatMetadataValue -Metadata $Metadata -Name 'processStartedAt'
  $metadataPackageVersion = Get-WebChatMetadataValue -Metadata $Metadata -Name 'packageVersion'

  if (
    [string]::IsNullOrWhiteSpace($metadataAppRoot) `
    -or [string]::IsNullOrWhiteSpace($metadataServerScript) `
    -or [string]::IsNullOrWhiteSpace($metadataNodePath) `
    -or [string]::IsNullOrWhiteSpace($metadataProcessStartedAt) `
    -or [string]::IsNullOrWhiteSpace($metadataPackageVersion)
  ) {
    return $false
  }

  if ($metadataPackageVersion -ne $currentPackageVersion) {
    return $false
  }

  $metadataSourceAppRoot = Get-WebChatMetadataValue -Metadata $Metadata -Name 'sourceAppRoot'
  if (-not [string]::IsNullOrWhiteSpace($metadataSourceAppRoot)) {
    if (-not (Test-WebChatPathEqual -Left $metadataSourceAppRoot -Right $sourceAppRoot)) {
      return $false
    }
  } elseif (-not (Test-WebChatPathEqual -Left $metadataAppRoot -Right $appRoot)) {
    return $false
  }

  if (-not (Test-WebChatMetadataRuntimePath -Path $metadataAppRoot)) {
    return $false
  }

  return $true
}

function Test-WebChatLegacyMetadata {
  param($Metadata)

  if ($null -eq $Metadata) {
    return $false
  }

  $metadataAppRoot = Get-WebChatMetadataValue -Metadata $Metadata -Name 'appRoot'
  $metadataSourceAppRoot = Get-WebChatMetadataValue -Metadata $Metadata -Name 'sourceAppRoot'
  $metadataServerScript = Get-WebChatMetadataValue -Metadata $Metadata -Name 'serverScript'

  if (-not [string]::IsNullOrWhiteSpace($metadataSourceAppRoot)) {
    if (-not (Test-WebChatPathEqual -Left $metadataSourceAppRoot -Right $sourceAppRoot)) {
      return $false
    }
  } elseif (-not (Test-WebChatPathEqual -Left $metadataAppRoot -Right $appRoot)) {
    return $false
  }

  if ([string]::IsNullOrWhiteSpace($metadataServerScript)) {
    return $false
  }

  return Test-WebChatPathEqual -Left $metadataServerScript -Right $serverScript
}

function Test-WebChatProcessStart {
  param(
    [Parameter(Mandatory = $true)]$Process,
    $Metadata
  )

  try {
    $metadataProcessStartedAt = Get-WebChatMetadataValue -Metadata $Metadata -Name 'processStartedAt'
    if ([string]::IsNullOrWhiteSpace($metadataProcessStartedAt)) {
      return $false
    }

    $expectedStart = [datetime]::Parse(
      $metadataProcessStartedAt,
      [System.Globalization.CultureInfo]::InvariantCulture,
      [System.Globalization.DateTimeStyles]::RoundtripKind
    )
    $actualStart = $Process.StartTime
    return ([Math]::Abs(($actualStart - $expectedStart).TotalSeconds) -le 2)
  } catch {
    return $false
  }
}

function Test-WebChatCommandLineServerScript {
  param(
    [Parameter(Mandatory = $true)][string]$CommandLine,
    [Parameter(Mandatory = $true)][string]$ServerScript,
    [switch]$AllowRelativeServerScript
  )

  if ([string]::IsNullOrWhiteSpace($CommandLine) -or [string]::IsNullOrWhiteSpace($ServerScript)) {
    return $false
  }

  $normalizedCommandLine = $CommandLine.Replace('/', '\')
  $normalizedServerScript = (Normalize-WebChatPath -Path $ServerScript).Replace('/', '\')
  $escapedServerScript = [regex]::Escape($normalizedServerScript)
  $fullPathPattern = "(^|\s)`"?$escapedServerScript`"?(\s|$)"
  if ([regex]::IsMatch($normalizedCommandLine, $fullPathPattern, [System.Text.RegularExpressions.RegexOptions]::IgnoreCase)) {
    return $true
  }

  if (-not $AllowRelativeServerScript) {
    return $false
  }

  return [regex]::IsMatch($CommandLine, '(^|\s)"?server\.js"?(\s|$)', [System.Text.RegularExpressions.RegexOptions]::IgnoreCase)
}

function Test-WebChatCommandLine {
  param(
    [Parameter(Mandatory = $true)][string]$CommandLine,
    [Parameter(Mandatory = $true)]$CimProcess,
    $Metadata
  )

  if ([string]::IsNullOrWhiteSpace($CommandLine)) {
    return $false
  }

  $metadataNodePath = Get-WebChatMetadataValue -Metadata $Metadata -Name 'nodePath'
  if ([string]::IsNullOrWhiteSpace($metadataNodePath)) {
    return $false
  }

  if (-not (Test-WebChatPathEqual -Left ([string]$CimProcess.ExecutablePath) -Right $metadataNodePath)) {
    return $false
  }

  $metadataServerScript = Get-WebChatMetadataValue -Metadata $Metadata -Name 'serverScript'
  if ([string]::IsNullOrWhiteSpace($metadataServerScript)) {
    return $false
  }

  return Test-WebChatCommandLineServerScript -CommandLine $CommandLine -ServerScript $metadataServerScript -AllowRelativeServerScript
}

function Test-WebChatProcess {
  param(
    [Parameter(Mandatory = $true)][int]$ProcessId,
    $Metadata
  )

  if (-not (Test-WebChatMetadata -Metadata $Metadata)) {
    return $false
  }

  try {
    $process = Get-Process -Id $ProcessId -ErrorAction Stop
  } catch {
    return $false
  }

  if ($process.ProcessName -notmatch '^node') {
    return $false
  }

  if (-not (Test-WebChatProcessStart -Process $process -Metadata $Metadata)) {
    return $false
  }

  try {
    $cimProcess = Get-CimInstance -ClassName Win32_Process -Filter "ProcessId = $ProcessId" -ErrorAction Stop
    if ($null -eq $cimProcess) {
      return $false
    }

    return Test-WebChatCommandLine -CommandLine ([string]$cimProcess.CommandLine) -CimProcess $cimProcess -Metadata $Metadata
  } catch {
    return $false
  }
}

function Test-WebChatProcessIdentity {
  param(
    [Parameter(Mandatory = $true)][int]$ProcessId,
    $Metadata
  )

  if (-not (Test-WebChatMetadata -Metadata $Metadata)) {
    return $false
  }
  try {
    $process = Get-Process -Id $ProcessId -ErrorAction Stop
    $metadataNodePath = Get-WebChatMetadataValue -Metadata $Metadata -Name 'nodePath'
    return $process.ProcessName -match '^node' `
      -and (Test-WebChatProcessStart -Process $process -Metadata $Metadata) `
      -and (Test-WebChatPathEqual -Left ([string]$process.Path) -Right $metadataNodePath)
  } catch {
    return $false
  }
}

function Clear-WebChatRunState {
  Remove-Item -LiteralPath $pidFile -Force -ErrorAction SilentlyContinue
  Remove-Item -LiteralPath $urlFile -Force -ErrorAction SilentlyContinue
  Remove-Item -LiteralPath $metaFile -Force -ErrorAction SilentlyContinue
}

function Get-WebChatOccupiedPortMessage {
  param(
    [bool]$ExistingWebChatStatePreserved,
    [int]$SuggestedPort = 0
  )

  $prefix = 'Порт 127.0.0.1:4173 занят.'
  if ($ExistingWebChatStatePreserved) {
    $prefix = 'Порт 127.0.0.1:4173 занят ранее запущенным Web Chat.'
  }

  if ($SuggestedPort -gt 0 -and $SuggestedPort -ne $startPort) {
    return "$prefix`n`nБудет использован свободный порт $SuggestedPort.`nЧаты IndexedDB привязаны к адресу — на другом порту история будет пустой.`n`nЕсли это ваш старый Web Chat, закройте его вкладки: сервер остановится сам примерно через 3 минуты."
  }

  return "$prefix`n`nЗакройте вкладки старого Web Chat и подождите около 3 минут — он остановится сам, затем запустите Web Chat.exe снова.`n`nЕсли порт занят чужой программой, launcher её не остановит."
}

function Get-WebChatContentFingerprint {
  param([Parameter(Mandatory = $true)][string]$PackageVersion)

  $stampFiles = @(
    (Join-Path $sourceAppRoot 'local_chat_ui.html'),
    (Join-Path $sourceAppRoot 'server.js'),
    (Join-Path $sourceAppRoot 'src\styles.css'),
    (Join-Path $sourceAppRoot 'src\constants.js'),
    (Join-Path $sourceAppRoot 'src\app_views.js'),
    (Join-Path $sourceAppRoot 'src\app.js')
  )
  $parts = @($PackageVersion)
  foreach ($stampFile in $stampFiles) {
    if (Test-Path -LiteralPath $stampFile -PathType Leaf) {
      $item = Get-Item -LiteralPath $stampFile
      $parts += [string][int64]([DateTimeOffset]$item.LastWriteTimeUtc).ToUnixTimeMilliseconds()
    } else {
      $parts += '0'
    }
  }
  return ($parts -join '-')
}

function Get-WebChatExpectedAssetStamp {
  param(
    [Parameter(Mandatory = $true)][string]$PackageVersion,
    [Parameter(Mandatory = $true)][string]$Root
  )

  $stampFiles = @(
    (Join-Path $Root 'local_chat_ui.html'),
    (Join-Path $Root 'src\styles.css'),
    (Join-Path $Root 'src\constants.js'),
    (Join-Path $Root 'src\app_views.js'),
    (Join-Path $Root 'src\app.js')
  )
  $parts = @($PackageVersion)
  foreach ($stampFile in $stampFiles) {
    if (Test-Path -LiteralPath $stampFile -PathType Leaf) {
      $item = Get-Item -LiteralPath $stampFile
      $parts += [string][int64]([DateTimeOffset]$item.LastWriteTimeUtc).ToUnixTimeMilliseconds()
    } else {
      $parts += '0'
    }
  }
  return ($parts -join '-')
}

function Build-WebChatLaunchUrl {
  param(
    [Parameter(Mandatory = $true)][string]$BaseUrl,
    [Parameter(Mandatory = $true)][string]$PackageVersion
  )

  $trimmed = [string]$BaseUrl
  if ([string]::IsNullOrWhiteSpace($trimmed)) {
    $trimmed = "http://$hostName`:$startPort/"
  }
  $trimmed = $trimmed.Trim()
  $versionQuery = 'v=' + [uri]::EscapeDataString($PackageVersion)
  $hashIndex = $trimmed.IndexOf('#')
  $hash = ''
  if ($hashIndex -ge 0) {
    $hash = $trimmed.Substring($hashIndex)
    $trimmed = $trimmed.Substring(0, $hashIndex)
  }
  $queryIndex = $trimmed.IndexOf('?')
  if ($queryIndex -lt 0) {
    return ($trimmed.TrimEnd('/') + '/?' + $versionQuery + $hash)
  }

  $pathPart = $trimmed.Substring(0, $queryIndex)
  $queryPart = $trimmed.Substring($queryIndex + 1)
  $pairs = @()
  if (-not [string]::IsNullOrWhiteSpace($queryPart)) {
    foreach ($pair in $queryPart.Split('&')) {
      if ([string]::IsNullOrWhiteSpace($pair)) {
        continue
      }
      if ($pair -match '^[Vv]=') {
        continue
      }
      $pairs += $pair
    }
  }
  $pairs += $versionQuery
  return ($pathPart + '?' + ($pairs -join '&') + $hash)
}

function Stop-WebChatOwnedProcess {
  param(
    [Parameter(Mandatory = $true)][int]$ProcessId,
    $Metadata
  )

  try {
    Stop-Process -Id $ProcessId -ErrorAction Stop
    try {
      Wait-Process -Id $ProcessId -Timeout 5 -ErrorAction SilentlyContinue
    } catch {
      # Process may already be gone after Stop-Process.
    }
  } catch {
    # Best-effort restart path; caller clears run state either way.
  }
  Clear-WebChatRunState
}

function Open-WebChatUrl {
  param([Parameter(Mandatory = $true)][string]$Url)

  if ($diagnosticLauncher) {
    Write-Output ("WEB_CHAT_URL=" + $Url)
    return
  }

  try {
    Start-Process -FilePath $Url
  } catch {
    Show-WebChatPopup -Message $Url -Seconds 0 -Icon 48
  }
}

function Test-LocalPortFree {
  param([Parameter(Mandatory = $true)][int]$Port)

  $listener = $null
  try {
    $address = [System.Net.IPAddress]::Parse($hostName)
    $listener = [System.Net.Sockets.TcpListener]::new($address, $Port)
    $listener.Start()
    return $true
  } catch [System.Net.Sockets.SocketException] {
    return $false
  } finally {
    if ($null -ne $listener) {
      $listener.Stop()
    }
  }
}

function Test-WebChatCanonicalPortAvailable {
  return Test-LocalPortFree -Port $startPort
}

function Get-FreeLocalPort {
  param([int]$FromPort = $startPort)

  for ($candidatePort = $FromPort; $candidatePort -le 65535; $candidatePort += 1) {
    if (Test-LocalPortFree -Port $candidatePort) {
      return $candidatePort
    }
  }

  throw "Не найден свободный локальный порт начиная с $FromPort."
}

function Test-WebChatCanonicalAppServer {
  param([Parameter(Mandatory = $true)][string]$Url)

  try {
    $response = Invoke-WebRequest -Uri $Url -Method Head -UseBasicParsing -TimeoutSec 1
    if ($response.StatusCode -lt 200 -or $response.StatusCode -ge 500) {
      return $false
    }

    $marker = [string]$response.Headers[$webChatServerHeader]
    return $marker -eq $webChatServerMarker
  } catch {
    return $false
  }
}

function Get-WebChatAssetStampFromUrl {
  param([Parameter(Mandatory = $true)][string]$Url)

  try {
    $response = Invoke-WebRequest -Uri $Url -Method Head -UseBasicParsing -TimeoutSec 2
    if ($response.StatusCode -lt 200 -or $response.StatusCode -ge 500) {
      return ''
    }
    $marker = [string]$response.Headers[$webChatServerHeader]
    if ($marker -ne $webChatServerMarker) {
      return ''
    }
    return [string]$response.Headers['X-Web-Chat-Asset-Stamp']
  } catch {
    return ''
  }
}

function Test-WebChatRunningServerIsFresh {
  param(
    [Parameter(Mandatory = $true)][string]$Url,
    [Parameter(Mandatory = $true)][string]$PackageVersion
  )

  $stamp = Get-WebChatAssetStampFromUrl -Url $Url
  if ([string]::IsNullOrWhiteSpace($stamp)) {
    return $false
  }

  $expectedStamp = Get-WebChatExpectedAssetStamp -PackageVersion $PackageVersion -Root $runtimeAppRoot
  return [string]::Equals($stamp, $expectedStamp, [System.StringComparison]::Ordinal)
}

function Get-WebChatCanonicalPortOwnerPid {
  try {
    $connection = Get-NetTCPConnection `
      -LocalAddress $hostName `
      -LocalPort $startPort `
      -State Listen `
      -ErrorAction Stop |
      Select-Object -First 1

    if ($null -ne $connection -and $null -ne $connection.OwningProcess -and [int]$connection.OwningProcess -gt 0) {
      return [int]$connection.OwningProcess
    }
  } catch {
    # Older Windows/PowerShell hosts may not expose Get-NetTCPConnection.
  }

  $endpoint = "$hostName`:$startPort"
  $escapedEndpoint = [regex]::Escape($endpoint)
  try {
    $netstatLines = & netstat -ano -p tcp 2>$null
    foreach ($line in $netstatLines) {
      $lineText = [string]$line
      $match = [regex]::Match(
        $lineText,
        "^\s*TCP\s+$escapedEndpoint\s+\S+\s+LISTENING\s+(\d+)\s*$",
        [System.Text.RegularExpressions.RegexOptions]::IgnoreCase
      )
      if ($match.Success) {
        return [int]$match.Groups[1].Value
      }
    }
  } catch {
    # If owner detection fails, fallback remains disabled.
  }

  return $null
}

function Test-WebChatPortOwnerProcess {
  param($ProcessId)

  if ($null -eq $ProcessId) {
    return $false
  }

  $portOwnerPid = 0
  if (-not [int]::TryParse([string]$ProcessId, [ref]$portOwnerPid) -or $portOwnerPid -le 0) {
    return $false
  }

  try {
    $process = Get-Process -Id $portOwnerPid -ErrorAction Stop
  } catch {
    return $false
  }

  if ($process.ProcessName -notmatch '^node') {
    return $false
  }

  try {
    $cimProcess = Get-CimInstance -ClassName Win32_Process -Filter "ProcessId = $portOwnerPid" -ErrorAction Stop
    if ($null -eq $cimProcess -or [string]::IsNullOrWhiteSpace([string]$cimProcess.CommandLine)) {
      return $false
    }

    $commandLine = [string]$cimProcess.CommandLine
    if (Test-WebChatCommandLineServerScript -CommandLine $commandLine -ServerScript $serverScript) {
      return $true
    }
    return $false
  } catch {
    return $false
  }
}

function Wait-WebChatPortFree {
  param([int]$TimeoutSeconds = 8)

  $deadline = (Get-Date).AddSeconds($TimeoutSeconds)
  while ((Get-Date) -lt $deadline) {
    if (Test-WebChatCanonicalPortAvailable) {
      return $true
    }
    Start-Sleep -Milliseconds 150
  }
  return Test-WebChatCanonicalPortAvailable
}

function Stop-WebChatCanonicalPortOwnerIfOwned {
  $portOwnerPid = Get-WebChatCanonicalPortOwnerPid
  if (-not (Test-WebChatPortOwnerProcess -ProcessId $portOwnerPid)) {
    return $false
  }

  Stop-WebChatOwnedProcess -ProcessId ([int]$portOwnerPid) -Metadata $null
  return Wait-WebChatPortFree
}

function Test-WebChatMetadataIsCurrentRelease {
  param($Metadata)

  if ($null -eq $Metadata) {
    return $false
  }

  $metadataPackageVersion = Get-WebChatMetadataValue -Metadata $Metadata -Name 'packageVersion'
  if ([string]::IsNullOrWhiteSpace($metadataPackageVersion) -or $metadataPackageVersion -ne $currentPackageVersion) {
    return $false
  }

  $metadataFingerprint = Get-WebChatMetadataValue -Metadata $Metadata -Name 'contentFingerprint'
  if ([string]::IsNullOrWhiteSpace($metadataFingerprint) -or $metadataFingerprint -ne $currentContentFingerprint) {
    return $false
  }

  return $true
}

function Test-WebChatLegacyProcess {
  param(
    [Parameter(Mandatory = $true)][int]$ProcessId,
    $Metadata
  )

  if (-not (Test-WebChatLegacyMetadata -Metadata $Metadata)) {
    return $false
  }

  try {
    $process = Get-Process -Id $ProcessId -ErrorAction Stop
  } catch {
    return $false
  }

  if ($process.ProcessName -notmatch '^node') {
    return $false
  }

  try {
    $cimProcess = Get-CimInstance -ClassName Win32_Process -Filter "ProcessId = $ProcessId" -ErrorAction Stop
    if ($null -eq $cimProcess -or [string]::IsNullOrWhiteSpace([string]$cimProcess.CommandLine)) {
      return $false
    }

    if (-not (Test-WebChatCommandLineServerScript -CommandLine ([string]$cimProcess.CommandLine) -ServerScript $serverScript -AllowRelativeServerScript)) {
      return $false
    }

    return $true
  } catch {
    return $false
  }
}

function Wait-WebChatServer {
  param(
    [Parameter(Mandatory = $true)][string]$Url,
    [Parameter(Mandatory = $true)]$ServerProcess,
    [Parameter(Mandatory = $true)][string]$ExpectedAssetStamp
  )

  $deadline = (Get-Date).AddSeconds(10)
  while ((Get-Date) -lt $deadline) {
    try {
      $ServerProcess.Refresh()
      if ($ServerProcess.HasExited) {
        return $false
      }
    } catch {
      return $false
    }

    try {
      $response = Invoke-WebRequest -Uri $Url -Method Head -UseBasicParsing -TimeoutSec 1
      $marker = [string]$response.Headers[$webChatServerHeader]
      $assetStamp = [string]$response.Headers['X-Web-Chat-Asset-Stamp']
      if (
        $response.StatusCode -eq 200 `
        -and $marker -eq $webChatServerMarker `
        -and [string]::Equals($assetStamp, $ExpectedAssetStamp, [System.StringComparison]::Ordinal)
      ) {
        $ServerProcess.Refresh()
        return -not $ServerProcess.HasExited
      }
    } catch {
      # The child can need a few iterations before accepting requests.
    }
    Start-Sleep -Milliseconds 150
  }

  return $false
}

function Test-WebChatBindRace {
  param([Parameter(Mandatory = $true)]$ServerProcess)

  try {
    $ServerProcess.Refresh()
    if (-not $ServerProcess.HasExited) {
      return $false
    }
  } catch {
    return $false
  }

  if (-not (Test-Path -LiteralPath $stderrLog -PathType Leaf)) {
    return $false
  }

  try {
    $stderrText = Get-Content -LiteralPath $stderrLog -Raw -ErrorAction Stop
    return $stderrText -match 'EADDRINUSE'
  } catch {
    return $false
  }
}

function Stop-WebChatStartedProcess {
  param($ServerProcess)

  if ($null -eq $ServerProcess) {
    return
  }

  try {
    $ServerProcess.Refresh()
    if (-not $ServerProcess.HasExited) {
      Stop-Process -Id $ServerProcess.Id -ErrorAction Stop
      Wait-Process -Id $ServerProcess.Id -Timeout 5 -ErrorAction SilentlyContinue
    }
  } catch {
    # The exact child may already have exited between readiness checks.
  }
}

function Start-WebChatServerAttempt {
  param([Parameter(Mandatory = $true)][int]$Port)

  $url = "http://$hostName`:$Port/"
  $oldPort = [System.Environment]::GetEnvironmentVariable('PORT', 'Process')
  $oldProjectRootsFile = [System.Environment]::GetEnvironmentVariable('WEB_CHAT_PROJECT_ROOTS_FILE', 'Process')
  $oldRuntimeOrigin = [System.Environment]::GetEnvironmentVariable('WEB_CHAT_RUNTIME_ORIGIN', 'Process')
  $oldRuntimeOriginFile = [System.Environment]::GetEnvironmentVariable('WEB_CHAT_RUNTIME_ORIGIN_FILE', 'Process')
  $oldIdleShutdown = [System.Environment]::GetEnvironmentVariable('WEB_CHAT_IDLE_SHUTDOWN_MS', 'Process')
  $oldIdleStartupGrace = [System.Environment]::GetEnvironmentVariable('WEB_CHAT_IDLE_STARTUP_GRACE_MS', 'Process')

  try {
    Set-Content -LiteralPath $stdoutLog -Value '' -Encoding UTF8
    Set-Content -LiteralPath $stderrLog -Value '' -Encoding UTF8
    [System.Environment]::SetEnvironmentVariable('PORT', [string]$Port, 'Process')
    [System.Environment]::SetEnvironmentVariable('WEB_CHAT_PROJECT_ROOTS_FILE', $projectRootsFile, 'Process')
    [System.Environment]::SetEnvironmentVariable('WEB_CHAT_RUNTIME_ORIGIN', $url, 'Process')
    [System.Environment]::SetEnvironmentVariable('WEB_CHAT_RUNTIME_ORIGIN_FILE', $originStateFile, 'Process')
    [System.Environment]::SetEnvironmentVariable('WEB_CHAT_IDLE_SHUTDOWN_MS', [string]$idleShutdownMs, 'Process')
    [System.Environment]::SetEnvironmentVariable('WEB_CHAT_IDLE_STARTUP_GRACE_MS', [string]$idleStartupGraceMs, 'Process')
    $startedProcess = Start-Process `
      -FilePath $nodeCommand.Source `
      -ArgumentList @('server.js') `
      -WorkingDirectory $runtimeAppRoot `
      -WindowStyle Hidden `
      -RedirectStandardOutput $stdoutLog `
      -RedirectStandardError $stderrLog `
      -PassThru
    return $startedProcess
  } finally {
    [System.Environment]::SetEnvironmentVariable('PORT', $oldPort, 'Process')
    [System.Environment]::SetEnvironmentVariable('WEB_CHAT_PROJECT_ROOTS_FILE', $oldProjectRootsFile, 'Process')
    [System.Environment]::SetEnvironmentVariable('WEB_CHAT_RUNTIME_ORIGIN', $oldRuntimeOrigin, 'Process')
    [System.Environment]::SetEnvironmentVariable('WEB_CHAT_RUNTIME_ORIGIN_FILE', $oldRuntimeOriginFile, 'Process')
    [System.Environment]::SetEnvironmentVariable('WEB_CHAT_IDLE_SHUTDOWN_MS', $oldIdleShutdown, 'Process')
    [System.Environment]::SetEnvironmentVariable('WEB_CHAT_IDLE_STARTUP_GRACE_MS', $oldIdleStartupGrace, 'Process')
  }
}

function Enter-WebChatLaunchLock {
  param([int]$TimeoutSeconds = 60)

  $userSid = [System.Security.Principal.WindowsIdentity]::GetCurrent().User.Value
  $lockPath = Join-Path $localDir ("web-chat-launch-" + $userSid + '.lock')
  $wait = [System.Diagnostics.Stopwatch]::StartNew()
  while ($true) {
    try {
      # File sharing is enforced on the canonical file, including directory aliases.
      # Keep the file after release: deleting it would let waiters lock different files.
      return [System.IO.File]::Open(
        $lockPath,
        [System.IO.FileMode]::OpenOrCreate,
        [System.IO.FileAccess]::ReadWrite,
        [System.IO.FileShare]::None
      )
    } catch [System.IO.IOException] {
      $nativeError = $_.Exception.HResult -band 0xFFFF
      if ($nativeError -ne 32 -and $nativeError -ne 33) {
        throw
      }
      if ($wait.Elapsed.TotalSeconds -ge $TimeoutSeconds) {
        throw "Другой запуск Web Chat ещё выполняется. Подождите его завершения и повторите запуск (ожидание $TimeoutSeconds с)."
      }
      Start-Sleep -Milliseconds 100
    }
  }
}

$launchLock = $null
try {
New-Item -ItemType Directory -Force -Path $localDir | Out-Null
$launchLock = Enter-WebChatLaunchLock

if ($explicitPortRequested) {
  if (-not [int]::TryParse($requestedPortText, [ref]$requestedPort) -or $requestedPort -lt 1 -or $requestedPort -gt 65535) {
    Show-WebChatPopup -Message "PORT должен быть целым числом от 1 до 65535. Получено: $requestedPortText" -Seconds 0 -Icon 16
    exit 1
  }
}

try {
  $packageJson = Read-WebChatPackageJson
  $currentPackageVersion = Get-WebChatPackageVersion -PackageJson $packageJson
  if ([string]::IsNullOrWhiteSpace($currentPackageVersion)) {
    throw 'В package.json не указана версия приложения.'
  }
  Initialize-WebChatRuntimePath -PackageVersion $currentPackageVersion
} catch {
  Show-WebChatPopup -Message ([string]$_) -Seconds 0 -Icon 16
  exit 1
}

$existingWebChatStatePreserved = $false
$currentContentFingerprint = Get-WebChatContentFingerprint -PackageVersion $currentPackageVersion
$existingPid = Read-WebChatPid
if ($null -ne $existingPid) {
  $existingMetadata = Read-WebChatMetadata
  $existingProcessVerified = Test-WebChatProcess -ProcessId $existingPid -Metadata $existingMetadata
  if (-not $existingProcessVerified) {
    $existingProcessVerified = Test-WebChatProcessIdentity -ProcessId $existingPid -Metadata $existingMetadata
  }
  if (-not $existingProcessVerified) {
    $existingProcessVerified = Test-WebChatLegacyProcess -ProcessId $existingPid -Metadata $existingMetadata
  }

  if ($existingProcessVerified) {
    $savedUrl = $null
    if (Test-Path -LiteralPath $urlFile) {
      $savedUrl = (Get-Content -LiteralPath $urlFile -Raw -ErrorAction SilentlyContinue).Trim()
    }
    if (-not $savedUrl) {
      $savedUrl = "http://$hostName`:$startPort/"
    }

    $savedUri = $null
    try {
      $savedUri = [uri]$savedUrl
    } catch {
      $savedUri = $null
    }
    $requestedPortMatches = -not $explicitPortRequested -or ($null -ne $savedUri -and $savedUri.Port -eq $requestedPort)
    $savedUriIsLocal = $null -ne $savedUri -and $savedUri.Host -eq $hostName
    $canReuse =
      $requestedPortMatches `
      -and $savedUriIsLocal `
      -and (Test-WebChatMetadataIsCurrentRelease -Metadata $existingMetadata) `
      -and (Test-WebChatCanonicalAppServer -Url $savedUrl) `
      -and (Test-WebChatRunningServerIsFresh -Url $savedUrl -PackageVersion $currentPackageVersion)

    if ($canReuse) {
      $existingWebChatStatePreserved = $true
      Open-WebChatUrl -Url (Build-WebChatLaunchUrl -BaseUrl $savedUrl -PackageVersion $currentPackageVersion)
      exit 0
    }

    Stop-WebChatOwnedProcess -ProcessId $existingPid -Metadata $existingMetadata
    [void](Wait-WebChatPortFree)
  } else {
    Clear-WebChatRunState
    if (-not $explicitPortRequested) {
      [void](Stop-WebChatCanonicalPortOwnerIfOwned)
    }
  }
}

$nodeCommand = Resolve-WebChatNodeCommand
if ($null -eq $nodeCommand) {
  Show-WebChatPopup -Message 'Node.js не найден. Для обычного запуска используйте переносимую сборку Web Chat с папкой runtime\node рядом с Web Chat.exe. Если вы запускаете исходники для разработки, установите Node.js LTS.' -Seconds 0 -Icon 16
  exit 1
}

try {
  Sync-WebChatRuntimeFiles
} catch {
  Show-WebChatPopup -Message ([string]$_) -Seconds 0 -Icon 16
  exit 1
}

if (-not (Test-Path -LiteralPath $serverScript)) {
  Show-WebChatPopup -Message 'Не найден server.js рядом с приложением. Проверьте, что запускатель лежит в корне Web Chat.' -Seconds 0 -Icon 16
  exit 1
}

if (-not (Test-WebChatDependenciesReady -PackageJson $packageJson)) {
  try {
    Clear-WebChatRuntimeNodeModulesForFreshInstall
  } catch {
    Set-Content -LiteralPath $depsStderrLog -Value ([string]$_) -Encoding UTF8 -ErrorAction SilentlyContinue
    Show-WebChatPopup -Message 'Не удалось очистить повреждённые зависимости в локальной рабочей копии Web Chat. Подробности смотрите в .local\web-chat-deps.error.log.' -Seconds 0 -Icon 16
    exit 1
  }

  if (-not (Install-WebChatDependencies)) {
    exit 1
  }
}

$port = $startPort
$usedAlternatePort = $false

if ($explicitPortRequested) {
  $port = $requestedPort
  if (-not (Test-LocalPortFree -Port $port)) {
    Show-WebChatPopup -Message "Порт $hostName`:$port занят. Освободите его или уберите переменную PORT для автоматического выбора." -Seconds 0 -Icon 16
    exit 1
  }
} elseif (-not (Test-WebChatCanonicalPortAvailable)) {
  $canonicalUrl = "http://$hostName`:$startPort/"
  if (Test-WebChatCanonicalAppServer -Url $canonicalUrl) {
    if (Stop-WebChatCanonicalPortOwnerIfOwned) {
      # Own stale Web Chat on the canonical port was stopped; continue with a fresh start.
    }
  } else {
    [void](Stop-WebChatCanonicalPortOwnerIfOwned)
  }

  if (-not (Test-WebChatCanonicalPortAvailable)) {
    try {
      $port = Get-FreeLocalPort -FromPort ($startPort + 1)
      $usedAlternatePort = $true
      Show-WebChatPopup -Message (Get-WebChatOccupiedPortMessage -ExistingWebChatStatePreserved $existingWebChatStatePreserved -SuggestedPort $port) -Seconds 0 -Icon 48
    } catch {
      Show-WebChatPopup -Message (Get-WebChatOccupiedPortMessage -ExistingWebChatStatePreserved $existingWebChatStatePreserved) -Seconds 0 -Icon 16
      exit 1
    }
  }
}

if ($existingWebChatStatePreserved) {
  Clear-WebChatRunState
}

$serverProcess = $null
$ready = $false
$expectedAssetStamp = Get-WebChatExpectedAssetStamp -PackageVersion $currentPackageVersion -Root $runtimeAppRoot
for ($launchAttempt = 1; $launchAttempt -le $maxAutoPortAttempts; $launchAttempt += 1) {
  $url = "http://$hostName`:$port/"
  try {
    $serverProcess = Start-WebChatServerAttempt -Port $port
  } catch {
    Show-WebChatPopup -Message 'Не удалось запустить Web Chat. Подробности смотрите в .local\web-chat.error.log.' -Seconds 0 -Icon 16
    exit 1
  }

  $ready = Wait-WebChatServer -Url $url -ServerProcess $serverProcess -ExpectedAssetStamp $expectedAssetStamp
  if ($ready) {
    break
  }

  $bindRace = Test-WebChatBindRace -ServerProcess $serverProcess
  Stop-WebChatStartedProcess -ServerProcess $serverProcess
  Clear-WebChatRunState
  $serverProcess = $null
  if ($explicitPortRequested -or -not $bindRace) {
    Show-WebChatPopup -Message 'Web Chat не прошёл проверку готовности. Новый процесс безопасно остановлен; подробности смотрите в .local\web-chat.error.log.' -Seconds 0 -Icon 16
    exit 1
  }

  if ($launchAttempt -lt $maxAutoPortAttempts) {
    try {
      $port = Get-FreeLocalPort -FromPort ($port + 1)
      $usedAlternatePort = $true
    } catch {
      break
    }
  }
}

if (-not $ready -or $null -eq $serverProcess) {
  Show-WebChatPopup -Message "Не удалось занять свободный локальный порт за $maxAutoPortAttempts попыток." -Seconds 0 -Icon 16
  exit 1
}

$url = "http://$hostName`:$port/"
$launchUrl = Build-WebChatLaunchUrl -BaseUrl $url -PackageVersion $currentPackageVersion

$metadata = [ordered]@{
  pid = $serverProcess.Id
  url = $url
  port = $port
  usedAlternatePort = $usedAlternatePort
  packageVersion = $currentPackageVersion
  contentFingerprint = $currentContentFingerprint
  appRoot = $appRoot
  sourceAppRoot = $sourceAppRoot
  runtimeAppRoot = $runtimeAppRoot
  usingRuntimeCopy = $usingRuntimeCopy
  nodePath = $nodeCommand.Source
  serverScript = $serverScript
  stdoutLog = $stdoutLog
  stderrLog = $stderrLog
  depsStdoutLog = $depsStdoutLog
  depsStderrLog = $depsStderrLog
  projectRootsFile = $projectRootsFile
  processStartedAt = $serverProcess.StartTime.ToString('o')
  startedAt = (Get-Date).ToString('o')
}
try {
  Set-Content -LiteralPath $pidFile -Value ([string]$serverProcess.Id) -Encoding ASCII
  Set-Content -LiteralPath $urlFile -Value $url -Encoding ASCII
  $metadata | ConvertTo-Json -Depth 4 | Set-Content -LiteralPath $metaFile -Encoding UTF8
} catch {
  Stop-WebChatStartedProcess -ServerProcess $serverProcess
  Clear-WebChatRunState
  Show-WebChatPopup -Message 'Сервер запущен, но не удалось сохранить состояние запуска. Процесс безопасно остановлен.' -Seconds 0 -Icon 16
  exit 1
}

Open-WebChatUrl -Url $launchUrl
} catch {
  Show-WebChatPopup -Message ([string]$_) -Seconds 0 -Icon 16
  exit 1
} finally {
  if ($null -ne $launchLock) {
    $launchLock.Dispose()
  }
}
