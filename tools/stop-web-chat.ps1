Set-StrictMode -Version 2.0
$ErrorActionPreference = 'Stop'

$scriptRoot = $PSScriptRoot
$appRoot = Split-Path -Parent $scriptRoot
$localDir = Join-Path $appRoot '.local'
$pidFile = Join-Path $localDir 'web-chat.pid'
$urlFile = Join-Path $localDir 'web-chat.url'
$metaFile = Join-Path $localDir 'web-chat.json'
$serverScript = Join-Path $appRoot 'server.js'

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

function Show-WebChatPopup {
  param(
    [Parameter(Mandatory = $true)][string]$Message,
    [string]$Title = 'Web Chat',
    [int]$Seconds = 0,
    [int]$Icon = 64
  )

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

  if (
    [string]::IsNullOrWhiteSpace($metadataAppRoot) `
    -or [string]::IsNullOrWhiteSpace($metadataServerScript) `
    -or [string]::IsNullOrWhiteSpace($metadataNodePath) `
    -or [string]::IsNullOrWhiteSpace($metadataProcessStartedAt)
  ) {
    return $false
  }

  if (-not (Test-WebChatPathEqual -Left $metadataAppRoot -Right $appRoot)) {
    return $false
  }

  if (-not (Test-WebChatPathEqual -Left $metadataServerScript -Right $serverScript)) {
    return $false
  }

  return $true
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

  $normalizedCommandLine = $CommandLine.Replace('/', '\')
  $normalizedServerScript = (Normalize-WebChatPath -Path $serverScript).Replace('/', '\')
  if ($normalizedCommandLine.IndexOf($normalizedServerScript, [System.StringComparison]::OrdinalIgnoreCase) -ge 0) {
    return $true
  }

  return [regex]::IsMatch($CommandLine, '(^|\s)"?server\.js"?(\s|$)', [System.Text.RegularExpressions.RegexOptions]::IgnoreCase)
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

$pid = Read-WebChatPid
if ($null -eq $pid) {
  Show-WebChatPopup -Message 'Web Chat сейчас не запущен.' -Seconds 5 -Icon 64
  exit 0
}

try {
  [void](Get-Process -Id $pid -ErrorAction Stop)
} catch {
  Remove-Item -LiteralPath $pidFile -Force -ErrorAction SilentlyContinue
  Show-WebChatPopup -Message 'Сохранённый процесс Web Chat уже не работает. Pid-файл удалён.' -Seconds 5 -Icon 64
  exit 0
}

$metadata = Read-WebChatMetadata
if ($null -eq $metadata) {
  Show-WebChatPopup -Message 'Метаданные запуска Web Chat отсутствуют. Остановка отменена, чужие процессы не затронуты.' -Seconds 0 -Icon 48
  exit 1
}

if (-not (Test-WebChatMetadata -Metadata $metadata)) {
  Show-WebChatPopup -Message 'Метаданные запуска Web Chat не совпадают с этой папкой приложения. Остановка отменена, чужие процессы не затронуты.' -Seconds 0 -Icon 48
  exit 1
}

if (-not (Test-WebChatProcess -ProcessId $pid -Metadata $metadata)) {
  Remove-Item -LiteralPath $pidFile -Force -ErrorAction SilentlyContinue
  Show-WebChatPopup -Message 'Сохранённый pid не похож на процесс Web Chat из этой папки. Остановка отменена, чужие процессы не затронуты.' -Seconds 0 -Icon 48
  exit 1
}

try {
  Stop-Process -Id $pid -ErrorAction Stop
  try {
    Wait-Process -Id $pid -Timeout 5 -ErrorAction SilentlyContinue
  } catch {
    # Process may already be gone after Stop-Process.
  }
  Remove-Item -LiteralPath $pidFile -Force -ErrorAction SilentlyContinue
  Show-WebChatPopup -Message 'Web Chat остановлен.' -Seconds 5 -Icon 64
} catch {
  Show-WebChatPopup -Message 'Не удалось остановить Web Chat. Возможно, процесс уже завершился.' -Seconds 0 -Icon 16
  exit 1
}
