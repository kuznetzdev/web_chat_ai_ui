param(
  [switch]$NoPopup
)

Set-StrictMode -Version 2.0
$ErrorActionPreference = 'Stop'

if ($NoPopup) {
  [Console]::OutputEncoding = [System.Text.Encoding]::Default
}

$scriptRoot = $PSScriptRoot
$sourceAppRoot = Split-Path -Parent $scriptRoot
$appRoot = $sourceAppRoot
$localDir = Join-Path $sourceAppRoot '.local'
$pidFile = Join-Path $localDir 'web-chat.pid'
$urlFile = Join-Path $localDir 'web-chat.url'
$metaFile = Join-Path $localDir 'web-chat.json'
$serverScript = Join-Path $appRoot 'server.js'
$hostName = '127.0.0.1'
$startPort = 4173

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

function Test-WebChatRuntimePath {
  param([string]$Path)

  if ([string]::IsNullOrWhiteSpace($Path)) {
    return $false
  }

  $runtimeBaseDir = Join-Path ([System.Environment]::GetFolderPath([System.Environment+SpecialFolder]::LocalApplicationData)) 'WebChatAIUI\runtime'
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

function Show-WebChatPopup {
  param(
    [Parameter(Mandatory = $true)][string]$Message,
    [string]$Title = 'Web Chat',
    [int]$Seconds = 0,
    [int]$Icon = 64
  )

  if ($NoPopup) {
    Write-Output $Message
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
  $metadataSourceAppRoot = Get-WebChatMetadataValue -Metadata $Metadata -Name 'sourceAppRoot'
  $metadataServerScript = Get-WebChatMetadataValue -Metadata $Metadata -Name 'serverScript'
  $metadataRuntimeAppRoot = Get-WebChatMetadataValue -Metadata $Metadata -Name 'runtimeAppRoot'
  $metadataNodePath = Get-WebChatMetadataValue -Metadata $Metadata -Name 'nodePath'
  $metadataProcessStartedAt = Get-WebChatMetadataValue -Metadata $Metadata -Name 'processStartedAt'
  $metadataUrl = Get-WebChatMetadataValue -Metadata $Metadata -Name 'url'
  $metadataPort = Get-WebChatMetadataValue -Metadata $Metadata -Name 'port'
  $metadataPackageVersion = Get-WebChatMetadataValue -Metadata $Metadata -Name 'packageVersion'
  $metadataFingerprint = Get-WebChatMetadataValue -Metadata $Metadata -Name 'contentFingerprint'
  $metadataUsingRuntimeCopy = Get-WebChatMetadataValue -Metadata $Metadata -Name 'usingRuntimeCopy'

  if (
    [string]::IsNullOrWhiteSpace($metadataAppRoot) `
    -or [string]::IsNullOrWhiteSpace($metadataServerScript) `
    -or [string]::IsNullOrWhiteSpace($metadataNodePath) `
    -or [string]::IsNullOrWhiteSpace($metadataProcessStartedAt) `
    -or [string]::IsNullOrWhiteSpace($metadataUrl) `
    -or [string]::IsNullOrWhiteSpace($metadataPort) `
    -or [string]::IsNullOrWhiteSpace($metadataPackageVersion) `
    -or [string]::IsNullOrWhiteSpace($metadataFingerprint)
  ) {
    return $false
  }

  if (-not [string]::IsNullOrWhiteSpace($metadataSourceAppRoot)) {
    if (-not (Test-WebChatPathEqual -Left $metadataSourceAppRoot -Right $sourceAppRoot)) {
      return $false
    }
  } elseif (-not (Test-WebChatPathEqual -Left $metadataAppRoot -Right $appRoot)) {
    return $false
  }

  if ($metadataUsingRuntimeCopy -eq 'True' -and -not [string]::IsNullOrWhiteSpace($metadataRuntimeAppRoot)) {
    if (-not (Test-WebChatRuntimePath -Path $metadataRuntimeAppRoot)) {
      return $false
    }
    $expectedServerScript = Join-Path $metadataRuntimeAppRoot 'server.js'
    if (-not (Test-WebChatPathEqual -Left $metadataServerScript -Right $expectedServerScript)) {
      return $false
    }
  } elseif (-not (Test-WebChatPathEqual -Left $metadataServerScript -Right $serverScript)) {
    return $false
  }

  $parsedPort = 0
  $parsedUri = $null
  if (
    -not [int]::TryParse($metadataPort, [ref]$parsedPort) `
    -or $parsedPort -lt 1 `
    -or $parsedPort -gt 65535 `
    -or -not [uri]::TryCreate($metadataUrl, [System.UriKind]::Absolute, [ref]$parsedUri) `
    -or $parsedUri.Scheme -ne 'http' `
    -or $parsedUri.Host -ne $hostName `
    -or $parsedUri.Port -ne $parsedPort
  ) {
    return $false
  }

  return $true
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

function Test-WebChatMetadataServer {
  param($Metadata)

  $metadataUrl = Get-WebChatMetadataValue -Metadata $Metadata -Name 'url'
  $metadataPackageVersion = Get-WebChatMetadataValue -Metadata $Metadata -Name 'packageVersion'
  $metadataRuntimeAppRoot = Get-WebChatMetadataValue -Metadata $Metadata -Name 'runtimeAppRoot'
  if ([string]::IsNullOrWhiteSpace($metadataUrl) -or [string]::IsNullOrWhiteSpace($metadataPackageVersion) -or [string]::IsNullOrWhiteSpace($metadataRuntimeAppRoot)) {
    return $false
  }

  try {
    $response = Invoke-WebRequest -Uri $metadataUrl -Method Head -UseBasicParsing -TimeoutSec 2
    $marker = [string]$response.Headers['X-Web-Chat-Server']
    $assetStamp = [string]$response.Headers['X-Web-Chat-Asset-Stamp']
    $expectedStamp = Get-WebChatExpectedAssetStamp -PackageVersion $metadataPackageVersion -Root $metadataRuntimeAppRoot
    return $response.StatusCode -eq 200 `
      -and $marker -eq 'web-chat-ai-ui' `
      -and [string]::Equals($assetStamp, $expectedStamp, [System.StringComparison]::Ordinal)
  } catch {
    return $false
  }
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

function Test-WebChatLegacyProcess {
  param([Parameter(Mandatory = $true)][int]$ProcessId)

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

    if (-not (Test-WebChatCommandLineServerScript -CommandLine ([string]$cimProcess.CommandLine) -ServerScript $serverScript)) {
      return $false
    }

    return $true
  } catch {
    return $false
  }
}

function Get-WebChatCanonicalPortOwnerPid {
  # Canonical compatibility path: Get-NetTCPConnection -LocalAddress $hostName -LocalPort $startPort -State Listen -Property OwningProcess; $endpoint = "$hostName`:$startPort"; netstat -ano -p tcp; LISTENING.
  return Get-WebChatPortOwnerPid -Port $startPort
}

function Get-WebChatPortOwnerPid {
  param([Parameter(Mandatory = $true)][int]$Port)

  try {
    $connection = Get-NetTCPConnection `
      -LocalAddress $hostName `
      -LocalPort $Port `
      -State Listen `
      -ErrorAction Stop |
      Select-Object -First 1

    if ($null -ne $connection -and $null -ne $connection.OwningProcess -and [int]$connection.OwningProcess -gt 0) {
      return [int]$connection.OwningProcess
    }
  } catch {
    # Older Windows/PowerShell hosts may not expose Get-NetTCPConnection.
  }

  $endpoint = "$hostName`:$Port"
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
  param($ProcessId, $Metadata = $null)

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
    $expectedServerScript = $serverScript
    if ($null -ne $Metadata) {
      $expectedServerScript = Get-WebChatMetadataValue -Metadata $Metadata -Name 'serverScript'
      if (-not (Test-WebChatProcessStart -Process $process -Metadata $Metadata)) {
        return $false
      }
      if (-not (Test-WebChatCommandLine -CommandLine $commandLine -CimProcess $cimProcess -Metadata $Metadata)) {
        return $false
      }
      return Test-WebChatMetadataServer -Metadata $Metadata
    }

    if (Test-WebChatCommandLineServerScript -CommandLine $commandLine -ServerScript $expectedServerScript) {
      return $true
    }

    # Launcher starts "node server.js" with a relative path; confirm via canonical server marker.
    if (-not (Test-WebChatCommandLineServerScript -CommandLine $commandLine -ServerScript $expectedServerScript -AllowRelativeServerScript)) {
      return $false
    }

    $canonicalUrl = "http://$hostName`:$startPort/"
    try {
      $response = Invoke-WebRequest -Uri $canonicalUrl -Method Head -UseBasicParsing -TimeoutSec 1
      $marker = [string]$response.Headers['X-Web-Chat-Server']
      return $marker -eq 'web-chat-ai-ui'
    } catch {
      return $false
    }
  } catch {
    return $false
  }
}

function Clear-WebChatRunState {
  Remove-Item -LiteralPath $pidFile -Force -ErrorAction SilentlyContinue
  Remove-Item -LiteralPath $urlFile -Force -ErrorAction SilentlyContinue
  Remove-Item -LiteralPath $metaFile -Force -ErrorAction SilentlyContinue
}

$verifiedStopPid = $null
$savedPidIsStaleOrMissing = $false
$webChatPid = Read-WebChatPid
$metadata = Read-WebChatMetadata
if ($null -eq $webChatPid) {
  $savedPidIsStaleOrMissing = $true
} else {
  try {
    [void](Get-Process -Id $webChatPid -ErrorAction Stop)
  } catch {
    Remove-Item -LiteralPath $pidFile -Force -ErrorAction SilentlyContinue
    $savedPidIsStaleOrMissing = $true
  }

  if (-not $savedPidIsStaleOrMissing) {
    if ($null -eq $metadata) {
      $savedPidIsStaleOrMissing = $true
    } elseif (Test-WebChatMetadata -Metadata $metadata) {
      $processVerified = Test-WebChatProcess -ProcessId $webChatPid -Metadata $metadata
      if ($processVerified) {
        $verifiedStopPid = $webChatPid
      } else {
        $savedPidIsStaleOrMissing = $true
      }
    } elseif (Test-WebChatLegacyMetadata -Metadata $metadata) {
      $processVerified = Test-WebChatLegacyProcess -ProcessId $webChatPid
      if ($processVerified) {
        $verifiedStopPid = $webChatPid
      } else {
        $savedPidIsStaleOrMissing = $true
      }
    } else {
      Show-WebChatPopup -Message 'Метаданные запуска Web Chat не совпадают с этой папкой приложения. Остановка отменена, чужие процессы не затронуты.' -Seconds 0 -Icon 48
      exit 1
    }
  }
}

if ($null -eq $verifiedStopPid -and $null -ne $metadata -and (Test-WebChatMetadata -Metadata $metadata)) {
  $metadataPort = Get-WebChatMetadataValue -Metadata $metadata -Name 'port'
  $metadataPid = 0
  $metadataPidValue = Get-WebChatMetadataValue -Metadata $metadata -Name 'pid'
  if ([int]::TryParse($metadataPidValue, [ref]$metadataPid) -and $metadataPid -gt 0 -and (Test-WebChatProcess -ProcessId $metadataPid -Metadata $metadata)) {
    $verifiedStopPid = $metadataPid
  }
  $metadataPortValue = 0
  if ($null -eq $verifiedStopPid -and [int]::TryParse($metadataPort, [ref]$metadataPortValue) -and $metadataPortValue -gt 0) {
    $portOwnerPid = Get-WebChatPortOwnerPid -Port $metadataPortValue
    if (Test-WebChatPortOwnerProcess -ProcessId $portOwnerPid -Metadata $metadata) {
      $verifiedStopPid = $portOwnerPid
    }
  }
}

if ($null -eq $verifiedStopPid) {
  Clear-WebChatRunState
  Show-WebChatPopup -Message 'Web Chat сейчас не запущен или metadata запуска не прошла проверку. Чужие процессы не затронуты.' -Seconds 5 -Icon 64
  exit 0
}

try {
  Stop-Process -Id $verifiedStopPid -ErrorAction Stop
  try {
    Wait-Process -Id $verifiedStopPid -Timeout 5 -ErrorAction SilentlyContinue
  } catch {
    # Process may already be gone after Stop-Process.
  }
  Clear-WebChatRunState
  Show-WebChatPopup -Message 'Web Chat остановлен.' -Seconds 5 -Icon 64
} catch {
  Show-WebChatPopup -Message 'Не удалось остановить Web Chat. Возможно, процесс уже завершился.' -Seconds 0 -Icon 16
  exit 1
}
