param(
  [string]$SetupPath = '',
  [string]$InstallRoot = ''
)

Set-StrictMode -Version 2.0
$ErrorActionPreference = 'Stop'

$sourceRoot = Split-Path -Parent $PSScriptRoot
$packageJson = Get-Content -LiteralPath (Join-Path $sourceRoot 'package.json') -Raw | ConvertFrom-Json
$appVersion = [string]$packageJson.version
if ([string]::IsNullOrWhiteSpace($SetupPath)) {
  $SetupPath = Join-Path $sourceRoot "dist\WebChatAIUI-$appVersion-win-x64-Setup.exe"
}
$SetupPath = [System.IO.Path]::GetFullPath($SetupPath)
if (-not (Test-Path -LiteralPath $SetupPath -PathType Leaf)) {
  throw "Setup was not found: $SetupPath"
}

$testId = [guid]::NewGuid().ToString('N')
$tempRoot = [System.IO.Path]::GetFullPath([System.IO.Path]::GetTempPath()).TrimEnd('\')
if ([string]::IsNullOrWhiteSpace($InstallRoot)) {
  $InstallRoot = Join-Path $tempRoot "WebChatAIUI-installer-test-$testId"
}
$InstallRoot = [System.IO.Path]::GetFullPath($InstallRoot).TrimEnd('\')
if (-not $InstallRoot.StartsWith($tempRoot + '\', [System.StringComparison]::OrdinalIgnoreCase)) {
  throw "Lifecycle InstallRoot must stay inside the temporary directory: $InstallRoot"
}
if (Test-Path -LiteralPath $InstallRoot) {
  throw "Refusing to use an existing lifecycle InstallRoot: $InstallRoot"
}

$uninstallKey = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\{A6201D46-23DE-4D67-91AA-5465A30E1A98}_is1'
$startMenuShortcut = Join-Path $env:APPDATA 'Microsoft\Windows\Start Menu\Programs\Web Chat AI UI\Web Chat AI UI.lnk'
$localApplicationData = [System.Environment]::GetFolderPath([System.Environment+SpecialFolder]::LocalApplicationData)
$defaultInstallRoot = Join-Path $localApplicationData 'Programs\Web Chat AI UI'
if (
  (Test-Path -LiteralPath $uninstallKey) -or
  (Test-Path -LiteralPath $startMenuShortcut) -or
  (Test-Path -LiteralPath $defaultInstallRoot)
) {
  throw 'Existing Web Chat AI UI installation traces were found; lifecycle test aborted before creating any objects.'
}

$ownerMarkerPath = Join-Path $InstallRoot '.installer-lifecycle-owner'
$launcherPath = Join-Path $InstallRoot 'Web Chat.exe'
$nodePath = Join-Path $InstallRoot 'runtime\node\node.exe'
$metadataPath = Join-Path $InstallRoot '.local\web-chat.json'
$sentinelPath = Join-Path $InstallRoot '.local\installer-lifecycle.sentinel'
$foreignScriptPath = Join-Path $InstallRoot '.local\foreign-4173.cjs'
$portSentinel = $null
$setupInvocation = 0
$externalInvocation = 0
$heartbeatSessionId = "installer-lifecycle-$testId"
$heartbeatUrl = ''
$heartbeatToken = ''
$activeLauncherIdentities = New-Object 'System.Collections.Generic.List[object]'
$launcherLogPaths = @()
$lifecycleCompleted = $false
$primaryError = $null
$cleanupError = $null

function Assert-Condition {
  param([bool]$Condition, [string]$Message)
  if (-not $Condition) { throw $Message }
}

function New-ExternalLogPaths {
  param([Parameter(Mandatory = $true)][string]$Phase)

  $script:externalInvocation += 1
  $safePhase = [regex]::Replace($Phase, '[^A-Za-z0-9.-]', '-')
  $baseName = "WebChatAIUI-external-$testId-$($script:externalInvocation)-$safePhase"
  return [pscustomobject]@{
    StdOut = Join-Path $tempRoot "$baseName.stdout.log"
    StdErr = Join-Path $tempRoot "$baseName.stderr.log"
  }
}

function Write-ExternalProcessDiagnostic {
  param(
    [Parameter(Mandatory = $true)][string]$Phase,
    [Parameter(Mandatory = $true)]$LogPaths
  )

  Write-Warning "External process phase failed: $Phase"
  foreach ($path in @([string]$LogPaths.StdOut, [string]$LogPaths.StdErr)) {
    if (Test-Path -LiteralPath $path -PathType Leaf) {
      Write-Warning "Log tail: $path"
      Get-Content -LiteralPath $path -Tail 20 | ForEach-Object { Write-Warning ([string]$_) }
    }
  }
}

function Invoke-DiagnosticHeartbeat {
  param([bool]$Closing = $false)

  if ([string]::IsNullOrWhiteSpace($script:heartbeatUrl) -or [string]::IsNullOrWhiteSpace($script:heartbeatToken)) {
    throw 'Diagnostic heartbeat state is incomplete.'
  }
  $headers = @{
    Origin = $script:heartbeatUrl.TrimEnd('/')
    'X-Web-Chat-Token' = $script:heartbeatToken
  }
  $body = @{
    sessionId = $heartbeatSessionId
    token = $script:heartbeatToken
    closing = $Closing
  } | ConvertTo-Json -Compress
  $response = Invoke-WebRequest `
    -Uri ($script:heartbeatUrl.TrimEnd('/') + '/api/session-heartbeat') `
    -Method Post `
    -Headers $headers `
    -ContentType 'application/json' `
    -Body $body `
    -UseBasicParsing `
    -TimeoutSec 3
  Assert-Condition ($response.StatusCode -eq 200) 'Diagnostic heartbeat request failed.'
}

function Open-DiagnosticHeartbeat {
  param([Parameter(Mandatory = $true)][string]$Url)

  $script:heartbeatUrl = $Url
  $roots = Invoke-WebRequest -Uri ($Url.TrimEnd('/') + '/api/project-roots') -UseBasicParsing -TimeoutSec 3
  $rootsPayload = $roots.Content | ConvertFrom-Json
  $script:heartbeatToken = [string]$rootsPayload.token
  Assert-Condition (-not [string]::IsNullOrWhiteSpace($script:heartbeatToken)) 'Diagnostic heartbeat token is missing.'
  Write-LifecyclePhase -Message 'heartbeat opened'
  Invoke-DiagnosticHeartbeat
}

function Refresh-DiagnosticHeartbeat {
  Invoke-DiagnosticHeartbeat
}

function Close-DiagnosticHeartbeat {
  if ([string]::IsNullOrWhiteSpace($script:heartbeatUrl)) { return }
  Write-LifecyclePhase -Message 'heartbeat closing'
  Invoke-DiagnosticHeartbeat -Closing $true
  $script:heartbeatUrl = ''
  $script:heartbeatToken = ''
}

function Write-LocalLogTails {
  Write-LifecyclePhase -Message 'capturing local failure logs'
  $paths = @(
    (Join-Path $InstallRoot '.local\web-chat.log'),
    (Join-Path $InstallRoot '.local\web-chat.error.log')
  )
  if (Test-Path -LiteralPath $metadataPath -PathType Leaf) {
    try {
      $failureMetadata = Get-Content -LiteralPath $metadataPath -Raw | ConvertFrom-Json
      foreach ($property in @('stdoutLog', 'stderrLog', 'depsStdoutLog', 'depsStderrLog')) {
        $value = [string]$failureMetadata.$property
        if (-not [string]::IsNullOrWhiteSpace($value) -and $paths -notcontains $value) { $paths += $value }
      }
    } catch {
      Write-Warning "Unable to read lifecycle metadata before cleanup: $($_.Exception.Message)"
    }
  }
  foreach ($path in $paths) {
    if (Test-Path -LiteralPath $path -PathType Leaf) {
      Write-Warning "Local log tail: $path"
      Get-Content -LiteralPath $path -Tail 30 | ForEach-Object { Write-Warning ([string]$_) }
    }
  }
}

function Write-LauncherLogTails {
  Write-LifecyclePhase -Message 'capturing diagnostic-launcher failure logs'
  foreach ($launcherLogs in $script:launcherLogPaths) {
    Write-ExternalProcessDiagnostic -Phase 'diagnostic-launcher retained' -LogPaths $launcherLogs
  }
}

function Wait-Condition {
  param(
    [Parameter(Mandatory = $true)][scriptblock]$Condition,
    [Parameter(Mandatory = $true)][string]$FailureMessage,
    [int]$TimeoutSeconds = 30
  )

  $deadline = [datetime]::UtcNow.AddSeconds($TimeoutSeconds)
  do {
    if (& $Condition) { return }
    Start-Sleep -Milliseconds 200
  } while ([datetime]::UtcNow -lt $deadline)
  throw $FailureMessage
}

function Get-ProcessIdentity {
  param([Parameter(Mandatory = $true)][int]$ProcessId)

  try {
    $process = Get-Process -Id $ProcessId -ErrorAction Stop
    $cim = Get-CimInstance -ClassName Win32_Process -Filter "ProcessId = $ProcessId" -ErrorAction Stop
    if ($null -eq $cim -or [string]::IsNullOrWhiteSpace([string]$cim.ExecutablePath)) { return $null }
    return [pscustomobject]@{
      ProcessId = $ProcessId
      ExecutablePath = [System.IO.Path]::GetFullPath([string]$cim.ExecutablePath)
      StartTimeUtcTicks = $process.StartTime.ToUniversalTime().Ticks
    }
  } catch {
    return $null
  }
}

function Test-ProcessIdentity {
  param($Identity)

  if ($null -eq $Identity) { return $false }
  $current = Get-ProcessIdentity -ProcessId ([int]$Identity.ProcessId)
  if ($null -eq $current) { return $false }
  return (
    [string]::Equals([string]$current.ExecutablePath, [string]$Identity.ExecutablePath, [System.StringComparison]::OrdinalIgnoreCase) -and
    [long]$current.StartTimeUtcTicks -eq [long]$Identity.StartTimeUtcTicks
  )
}

function Get-StringSha256 {
  param([string]$Value)

  $algorithm = [System.Security.Cryptography.SHA256]::Create()
  try {
    $bytes = [System.Text.Encoding]::UTF8.GetBytes($Value)
    return ([System.BitConverter]::ToString($algorithm.ComputeHash($bytes))).Replace('-', '').ToLowerInvariant()
  } finally {
    $algorithm.Dispose()
  }
}

function Get-LocalPortOwnerPid {
  param([int]$Port)

  try {
    $connection = Get-NetTCPConnection -LocalAddress '127.0.0.1' -LocalPort $Port -State Listen -ErrorAction Stop | Select-Object -First 1
    if ($null -ne $connection -and [int]$connection.OwningProcess -gt 0) { return [int]$connection.OwningProcess }
  } catch {
    return $null
  }
  return $null
}

function Get-PortResponseIdentity {
  param([int]$Port)

  $response = Invoke-WebRequest -Uri "http://127.0.0.1:$Port/" -UseBasicParsing -TimeoutSec 3
  return [pscustomobject]@{
    StatusCode = [int]$response.StatusCode
    WebChatMarker = [string]$response.Headers['X-Web-Chat-Server']
    ForeignMarker = [string]$response.Headers['X-Foreign-Sentinel']
    BodySha256 = Get-StringSha256 -Value ([string]$response.Content)
  }
}

function Assert-PortSentinelUnchanged {
  param($PortSentinel)

  Assert-Condition (Test-ProcessIdentity -Identity $PortSentinel.Identity) 'The 127.0.0.1:4173 sentinel process identity changed.'
  $currentResponse = Get-PortResponseIdentity -Port 4173
  Assert-Condition ($currentResponse.StatusCode -eq $PortSentinel.Response.StatusCode) 'The 4173 response status changed.'
  Assert-Condition ($currentResponse.WebChatMarker -eq $PortSentinel.Response.WebChatMarker) 'The 4173 Web Chat marker changed.'
  Assert-Condition ($currentResponse.ForeignMarker -eq $PortSentinel.Response.ForeignMarker) 'The 4173 foreign marker changed.'
  Assert-Condition ($currentResponse.BodySha256 -eq $PortSentinel.Response.BodySha256) 'The 4173 response body changed.'
}

function Initialize-PortSentinel {
  $portOwnerPid = Get-LocalPortOwnerPid -Port 4173
  if ($null -eq $portOwnerPid) {
    $nodeCommand = Get-Command node.exe -ErrorAction Stop
    $foreignSource = "const http=require('http');http.createServer((q,s)=>{s.writeHead(200,{'X-Foreign-Sentinel':'$testId'});s.end('foreign-$testId');}).listen(4173,'127.0.0.1');"
    Set-Content -LiteralPath $foreignScriptPath -Value $foreignSource -Encoding ASCII
    $foreignLogs = New-ExternalLogPaths -Phase 'foreign-4173'
    Write-LifecyclePhase -Message 'foreign-4173 started'
    $foreignProcess = Start-Process `
      -FilePath $nodeCommand.Source `
      -ArgumentList @($foreignScriptPath) `
      -RedirectStandardOutput $foreignLogs.StdOut `
      -RedirectStandardError $foreignLogs.StdErr `
      -PassThru `
      -WindowStyle Hidden
    Start-Sleep -Milliseconds 100
    if ($foreignProcess.HasExited) {
      Write-ExternalProcessDiagnostic -Phase 'foreign-4173' -LogPaths $foreignLogs
      throw "Harness-owned foreign process exited with code $($foreignProcess.ExitCode)."
    }
    Wait-Condition -Condition { $null -ne (Get-LocalPortOwnerPid -Port 4173) } -FailureMessage 'Harness-owned 127.0.0.1:4173 sentinel did not start.'
    $identity = Get-ProcessIdentity -ProcessId $foreignProcess.Id
    Assert-Condition ($null -ne $identity) 'Harness-owned foreign process identity is unavailable.'
    $response = Get-PortResponseIdentity -Port 4173
    Assert-Condition ($response.ForeignMarker -eq $testId) 'Harness-owned foreign response marker mismatch.'
    return [pscustomobject]@{ CreatedByHarness = $true; Identity = $identity; Response = $response }
  }

  $identity = Get-ProcessIdentity -ProcessId $portOwnerPid
  Assert-Condition ($null -ne $identity) 'Existing 127.0.0.1:4173 owner identity is unavailable.'
  $response = Get-PortResponseIdentity -Port 4173
  Assert-Condition ($response.WebChatMarker -ne 'web-chat-ai-ui') 'An existing Web Chat instance owns 127.0.0.1:4173; lifecycle test aborted to protect it.'
  return [pscustomobject]@{ CreatedByHarness = $false; Identity = $identity; Response = $response }
}

function Stop-OwnedPortSentinel {
  param($PortSentinel)

  if ($null -eq $PortSentinel -or -not $PortSentinel.CreatedByHarness) { return $true }
  if (-not (Test-ProcessIdentity -Identity $PortSentinel.Identity)) {
    # The recorded process has exited or its PID was reused; never stop the new owner.
    return $true
  }
  Stop-Process -Id ([int]$PortSentinel.Identity.ProcessId) -Force -ErrorAction Stop
  return $true
}

function Restore-InstallRootOwnership {
  if (-not (Test-Path -LiteralPath $InstallRoot -PathType Container)) {
    throw "Installer did not create the expected lifecycle root: $InstallRoot"
  }
  Set-Content -LiteralPath $ownerMarkerPath -Value $testId -Encoding ASCII
}

function Write-LifecyclePhase {
  param([Parameter(Mandatory = $true)][string]$Message)
  [Console]::WriteLine("[installer-lifecycle] $Message")
}

function Write-InstallerFailureDiagnostic {
  param([Parameter(Mandatory = $true)][string]$LogPath)

  if (-not (Test-Path -LiteralPath $LogPath -PathType Leaf)) {
    Write-Warning "Installer log was not created: $LogPath"
    return
  }
  Write-Warning "Installer failure log tail: $LogPath"
  Get-Content -LiteralPath $LogPath -Tail 30 | ForEach-Object { Write-Warning ([string]$_) }
}

function Invoke-Setup {
  param([Parameter(Mandatory = $true)][string]$Phase)

  $script:setupInvocation += 1
  $installerLogPath = Join-Path $tempRoot "WebChatAIUI-installer-$testId-$($script:setupInvocation)-$Phase.log"
  $arguments = @(
    '/VERYSILENT',
    '/SUPPRESSMSGBOXES',
    '/NORESTART',
    "/DIR=$InstallRoot",
    "/LOG=$installerLogPath"
  )
  Write-LifecyclePhase -Message "$Phase started"
  try {
    $setupProcess = Start-Process `
      -FilePath $SetupPath `
      -ArgumentList $arguments `
      -Wait `
      -PassThru
  } catch {
    Write-InstallerFailureDiagnostic -LogPath $installerLogPath
    throw
  }
  if ($setupProcess.ExitCode -ne 0) {
    Write-InstallerFailureDiagnostic -LogPath $installerLogPath
    throw "Installer phase '$Phase' failed with exit code $($setupProcess.ExitCode)"
  }
  Restore-InstallRootOwnership
  Write-LifecyclePhase -Message "$Phase completed"
}

function Wait-UninstallerCleanup {
  param(
    [Parameter(Mandatory = $true)][string]$UninstallerPath,
    [int]$TimeoutSeconds = 30
  )

  $deadline = [datetime]::UtcNow.AddSeconds($TimeoutSeconds)
  do {
    $uninstallerExists = Test-Path -LiteralPath $UninstallerPath
    $launcherExists = Test-Path -LiteralPath $launcherPath
    if (-not $uninstallerExists -and -not $launcherExists) { return $true }
    Start-Sleep -Milliseconds 200
  } while ([datetime]::UtcNow -lt $deadline)
  return $false
}

function Invoke-InstalledUninstaller {
  $uninstaller = Get-ChildItem -LiteralPath $InstallRoot -Filter 'unins*.exe' -File -ErrorAction SilentlyContinue | Select-Object -First 1
  if ($null -eq $uninstaller) { return $true }
  Write-LifecyclePhase -Message 'uninstall started'
  $uninstallerPath = $uninstaller.FullName
  $uninstallLogs = New-ExternalLogPaths -Phase 'uninstall'
  $uninstallProcess = Start-Process `
    -FilePath $uninstallerPath `
    -ArgumentList @('/VERYSILENT', '/SUPPRESSMSGBOXES', '/NORESTART') `
    -RedirectStandardOutput $uninstallLogs.StdOut `
    -RedirectStandardError $uninstallLogs.StdErr `
    -Wait `
    -PassThru
  if ($uninstallProcess.ExitCode -ne 0) {
    Write-ExternalProcessDiagnostic -Phase 'uninstall' -LogPaths $uninstallLogs
    return $false
  }
  $clean = Wait-UninstallerCleanup -UninstallerPath $uninstallerPath
  if ($clean) { Write-LifecyclePhase -Message 'uninstall completed' }
  return $clean
}

function Assert-InstallerRegistrationRemoved {
  return (-not (Test-Path -LiteralPath $uninstallKey)) -and (-not (Test-Path -LiteralPath $startMenuShortcut))
}

function Invoke-ScopedInstalledStop {
  $stopScript = Join-Path $InstallRoot 'tools\stop-web-chat.ps1'
  if (-not (Test-Path -LiteralPath $stopScript -PathType Leaf)) { return $true }
  $powerShellPath = Join-Path $PSHOME 'powershell.exe'
  $stopLogs = New-ExternalLogPaths -Phase 'scoped-stop'
  Write-LifecyclePhase -Message 'scoped-stop started'
  $stopProcess = Start-Process `
    -FilePath $powerShellPath `
    -ArgumentList @('-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', $stopScript, '-NoPopup') `
    -RedirectStandardOutput $stopLogs.StdOut `
    -RedirectStandardError $stopLogs.StdErr `
    -Wait `
    -PassThru
  if ($stopProcess.ExitCode -ne 0) {
    Write-ExternalProcessDiagnostic -Phase 'scoped-stop' -LogPaths $stopLogs
    return $false
  }
  Write-LifecyclePhase -Message 'scoped-stop completed'
  return $true
}

function Stop-TrackedLauncherProcesses {
  $clean = $true
  for ($index = 0; $index -lt $script:activeLauncherIdentities.Count; $index++) {
    $identity = $script:activeLauncherIdentities[$index]
    if (-not (Test-ProcessIdentity -Identity $identity)) { continue }
    try {
      Stop-Process -Id ([int]$identity.ProcessId) -Force -ErrorAction Stop
    } catch {
      Write-Warning "Unable to stop tracked diagnostic launcher PID $($identity.ProcessId): $($_.Exception.Message)"
      $clean = $false
    }
  }
  $script:activeLauncherIdentities.Clear()
  return $clean
}

function Invoke-CleanupStep {
  param(
    [Parameter(Mandatory = $true)][string]$Name,
    [Parameter(Mandatory = $true)][scriptblock]$Action
  )

  try {
    $clean = [bool](& $Action)
    if ($clean) { return [pscustomobject]@{ Name = $Name; Clean = $true; Message = '' } }
    return [pscustomobject]@{ Name = $Name; Clean = $false; Message = "$Name returned an unclean result." }
  } catch {
    return [pscustomobject]@{ Name = $Name; Clean = $false; Message = "$Name failed: $($_.Exception.Message)" }
  }
}

function Remove-OwnedInstallRoot {
  if (-not (Test-Path -LiteralPath $InstallRoot)) { return $true }
  if (-not (Test-Path -LiteralPath $ownerMarkerPath -PathType Leaf)) { return $false }
  $owner = (Get-Content -LiteralPath $ownerMarkerPath -Raw).Trim()
  if ($owner -ne $testId) { return $false }
  Remove-Item -LiteralPath $InstallRoot -Recurse -Force
  return -not (Test-Path -LiteralPath $InstallRoot)
}

function Test-LauncherProcessExitedUnsuccessfully {
  param(
    [Parameter(Mandatory = $true)]$Process
  )

  if (-not $Process.HasExited) { return $false }
  $exitCode = $Process.ExitCode
  if ($null -eq $exitCode) { return $false }
  return ([int]$exitCode -ne 0)
}

function Start-DiagnosticLauncher {
  $launcherLogs = New-ExternalLogPaths -Phase 'diagnostic-launcher'
  $script:launcherLogPaths += $launcherLogs
  Write-LifecyclePhase -Message 'diagnostic-launcher started'
  $launcherProcess = Start-Process `
    -FilePath $launcherPath `
    -ArgumentList @('--diagnostic') `
    -RedirectStandardOutput $launcherLogs.StdOut `
    -RedirectStandardError $launcherLogs.StdErr `
    -PassThru

  $launcherIdentity = Get-ProcessIdentity -ProcessId $launcherProcess.Id
  if ($null -ne $launcherIdentity) {
    $script:activeLauncherIdentities.Add($launcherIdentity)
  }

  $metadata = $null
  $heartbeatError = ''
  $heartbeatDeadline = [datetime]::UtcNow.AddSeconds(20)
  do {
    $launcherProcess.Refresh()
    if (Test-LauncherProcessExitedUnsuccessfully -Process $launcherProcess) {
      [int]$earlyExitCode = [int]$launcherProcess.ExitCode
      $earlyExitFailure = "Installed launcher diagnostic exited early with code $earlyExitCode"
      Write-LifecyclePhase -Message "diagnostic-launcher exit code=$earlyExitCode"
      try {
        Write-ExternalProcessDiagnostic -Phase 'diagnostic-launcher early exit' -LogPaths $launcherLogs
      } catch {
        Write-Warning "Unable to render diagnostic-launcher early-exit logs: $($_.Exception.Message)"
      }
      throw $earlyExitFailure
    }

    if (Test-Path -LiteralPath $metadataPath -PathType Leaf) {
      try {
        $candidateMetadata = Get-Content -LiteralPath $metadataPath -Raw | ConvertFrom-Json
        if (-not [string]::IsNullOrWhiteSpace([string]$candidateMetadata.url)) {
          # The old metadata file may still point at a server that exited.
          # An HTTP response alone cannot prove that the recorded PID owns this port.
          $metadataPid = [int]$candidateMetadata.pid
          $metadataPort = ([uri]([string]$candidateMetadata.url)).Port
          $actualPid = Get-LocalPortOwnerPid -Port $metadataPort
          if ($metadataPid -gt 0 -and $actualPid -eq $metadataPid -and $null -ne (Get-ProcessIdentity -ProcessId $metadataPid)) {
            Open-DiagnosticHeartbeat -Url ([string]$candidateMetadata.url)
            $metadata = $candidateMetadata
            break
          }
          $heartbeatError = "Stale diagnostic metadata: recorded PID $metadataPid; port $metadataPort owner PID $actualPid."
        }
      } catch {
        $heartbeatError = $_.Exception.Message
        $script:heartbeatUrl = ''
        $script:heartbeatToken = ''
      }
    }
    Start-Sleep -Milliseconds 100
  } while ([datetime]::UtcNow -lt $heartbeatDeadline)

  if ($null -eq $metadata) {
    $heartbeatFailure = "Installed launcher did not expose reachable diagnostic metadata before timeout. Last error: $heartbeatError"
    try {
      Write-ExternalProcessDiagnostic -Phase 'diagnostic-launcher heartbeat timeout' -LogPaths $launcherLogs
    } catch {
      Write-Warning "Unable to render diagnostic-launcher heartbeat logs: $($_.Exception.Message)"
    }
    throw $heartbeatFailure
  }
  Write-LifecyclePhase -Message 'diagnostic heartbeat acquired'

  $launcherWaitExceptionMessage = ''
  $launcherProcess.Refresh()
  if (-not $launcherProcess.HasExited) {
    try {
      Wait-Process -Id $launcherProcess.Id -Timeout 15 -ErrorAction Stop
    } catch {
      $launcherWaitExceptionMessage = $_.Exception.Message
    }
  }
  $launcherProcess.Refresh()
  if (-not $launcherProcess.HasExited) {
    $completionFailure = "Installed launcher did not exit after opening the heartbeat: $launcherWaitExceptionMessage"
    try {
        Write-ExternalProcessDiagnostic -Phase 'diagnostic-launcher completion timeout' -LogPaths $launcherLogs
    } catch {
      Write-Warning "Unable to render diagnostic-launcher completion logs: $($_.Exception.Message)"
    }
    throw $completionFailure
  }
  [int]$launcherExitCode = [int]$launcherProcess.ExitCode
  if ($launcherExitCode -ne 0) {
    $completionFailure = "Installed launcher diagnostic failed with exit code $launcherExitCode"
    Write-LifecyclePhase -Message "diagnostic-launcher exit code=$launcherExitCode"
    try {
      Write-ExternalProcessDiagnostic -Phase 'diagnostic-launcher completion' -LogPaths $launcherLogs
    } catch {
      Write-Warning "Unable to render diagnostic-launcher completion logs: $($_.Exception.Message)"
    }
    throw $completionFailure
  }
  if ($null -ne $launcherIdentity) {
    [void]$script:activeLauncherIdentities.Remove($launcherIdentity)
  }

  $expectedLauncherOutput = "WEB_CHAT_URL=$([string]$metadata.url)"
  $launcherStdout = Get-Content -LiteralPath $launcherLogs.StdOut -Raw
  Assert-Condition ($launcherStdout -match [regex]::Escape($expectedLauncherOutput)) 'Installed launcher stdout is missing the exact WEB_CHAT_URL marker.'
  Write-LifecyclePhase -Message 'diagnostic-launcher completed'
  $appPid = [int]$metadata.pid
  Assert-Condition ($metadata.packageVersion -eq $appVersion) 'Installed metadata version mismatch.'
  Assert-Condition (-not [string]::IsNullOrWhiteSpace([string]$metadata.contentFingerprint)) 'Installed metadata contentFingerprint is missing.'
  Assert-Condition ($metadata.url -notmatch '^http://127\.0\.0\.1:4173/') 'Foreign 127.0.0.1:4173 listener was not isolated.'
  $processIdentity = Get-ProcessIdentity -ProcessId $appPid
  Assert-Condition ($null -ne $processIdentity) 'Installed server process identity is missing.'
  Assert-Condition ([string]::Equals([string]$processIdentity.ExecutablePath, $nodePath, [System.StringComparison]::OrdinalIgnoreCase)) 'Installed server uses an unexpected executable.'
  Refresh-DiagnosticHeartbeat
  $head = Invoke-WebRequest -Uri ([string]$metadata.url) -Method Head -UseBasicParsing -TimeoutSec 5
  Assert-Condition ([string]$head.Headers['X-Web-Chat-Server'] -eq 'web-chat-ai-ui') 'Installed HTTP marker is missing.'
  Refresh-DiagnosticHeartbeat
  $constants = Invoke-WebRequest -Uri (([string]$metadata.url).TrimEnd('/') + '/src/constants.js') -UseBasicParsing -TimeoutSec 5
  Assert-Condition ($constants.Content -match "APP_VERSION='$([regex]::Escape($appVersion))'") 'Installed HTTP version marker mismatch.'
  return [pscustomobject]@{ Metadata = $metadata; Identity = $processIdentity }
}

New-Item -ItemType Directory -Path $InstallRoot | Out-Null
Set-Content -LiteralPath $ownerMarkerPath -Value $testId -Encoding ASCII

try {
  Invoke-Setup -Phase 'install'
  foreach ($required in @($launcherPath, $nodePath, (Join-Path $InstallRoot 'server.js'), (Join-Path $InstallRoot 'LICENSE'))) {
    Assert-Condition (Test-Path -LiteralPath $required -PathType Leaf) "Installed portable asset is missing: $required"
  }
  Assert-Condition (Test-Path -LiteralPath $startMenuShortcut -PathType Leaf) 'Start Menu shortcut is missing.'
  $shortcut = (New-Object -ComObject WScript.Shell).CreateShortcut($startMenuShortcut)
  Assert-Condition ([string]::Equals($shortcut.TargetPath, $launcherPath, [System.StringComparison]::OrdinalIgnoreCase)) 'Start Menu shortcut target mismatch.'
  Assert-Condition (Test-Path -LiteralPath $uninstallKey) 'CurrentVersion\Uninstall registration is missing.'

  New-Item -ItemType Directory -Force -Path (Split-Path -Parent $sentinelPath) | Out-Null
  Set-Content -LiteralPath $sentinelPath -Value 'preserve-on-upgrade-and-uninstall' -Encoding ASCII
  $portSentinel = Initialize-PortSentinel
  Assert-PortSentinelUnchanged -PortSentinel $portSentinel

  $firstLaunch = Start-DiagnosticLauncher
  $firstPid = [int]$firstLaunch.Metadata.pid
  $secondLaunch = Start-DiagnosticLauncher
  $secondPid = [int]$secondLaunch.Metadata.pid
  Assert-Condition ($firstPid -eq $secondPid) 'Repeated diagnostic launch did not reuse the same PID.'
  Assert-Condition (Test-ProcessIdentity -Identity $firstLaunch.Identity) 'Repeated diagnostic launch changed the installed process identity.'
  Assert-PortSentinelUnchanged -PortSentinel $portSentinel

  Close-DiagnosticHeartbeat
  Write-LifecyclePhase -Message 'waiting for diagnostic idle shutdown'
  Wait-Condition -Condition { -not (Test-ProcessIdentity -Identity $firstLaunch.Identity) } -FailureMessage 'Diagnostic server did not shut down after close heartbeat.' -TimeoutSeconds 15
  Write-LifecyclePhase -Message 'diagnostic idle shutdown completed'

  # The same-version upgrade must stop only the verified installed process and preserve .local.
  $upgradeLaunch = Start-DiagnosticLauncher
  Invoke-Setup -Phase 'same-version-upgrade'
  Wait-Condition -Condition { -not (Test-ProcessIdentity -Identity $upgradeLaunch.Identity) } -FailureMessage 'same-version upgrade did not stop the installed server.'
  $script:heartbeatUrl = ''
  $script:heartbeatToken = ''
  Assert-Condition (Test-Path -LiteralPath $sentinelPath -PathType Leaf) 'same-version upgrade removed the .local sentinel.'
  Assert-PortSentinelUnchanged -PortSentinel $portSentinel

  $uninstallLaunch = Start-DiagnosticLauncher
  Assert-Condition (Invoke-InstalledUninstaller) 'Uninstaller returned a failure exit code.'
  Wait-Condition -Condition { -not (Test-ProcessIdentity -Identity $uninstallLaunch.Identity) } -FailureMessage 'Uninstall did not stop the installed server.'
  Assert-Condition (Assert-InstallerRegistrationRemoved) 'Uninstall left its registration or Start Menu shortcut.'
  Assert-Condition (-not (Test-Path -LiteralPath $launcherPath)) 'Uninstall left the installed launcher.'
  Assert-Condition (Test-Path -LiteralPath $sentinelPath -PathType Leaf) 'Uninstall removed the preserved .local sentinel.'
  Assert-PortSentinelUnchanged -PortSentinel $portSentinel

  $lifecycleCompleted = $true
  [pscustomobject]@{
    ok = $true
    version = $appVersion
    installRoot = $InstallRoot
    firstPid = $firstPid
    reusedPid = $secondPid
    portSentinelPid = $portSentinel.Identity.ProcessId
    portSentinelCreatedByHarness = $portSentinel.CreatedByHarness
    localDataPreserved = $true
  }
} catch {
  $primaryError = $_
  Write-LifecyclePhase -Message "primary failure: $($primaryError.Exception.Message)"
} finally {
  $cleanupFailures = @()
  if (-not $lifecycleCompleted) {
    try {
      Write-LocalLogTails
    } catch {
      $cleanupFailures += "local log capture failed: $($_.Exception.Message)"
    }
    try {
      Write-LauncherLogTails
    } catch {
      $cleanupFailures += "launcher log capture failed: $($_.Exception.Message)"
    }
  }

  $uninstallResult = Invoke-CleanupStep -Name 'uninstaller' -Action { Invoke-InstalledUninstaller }
  $registrationResult = Invoke-CleanupStep -Name 'registration cleanup' -Action { Assert-InstallerRegistrationRemoved }
  $launcherResult = Invoke-CleanupStep -Name 'tracked launcher cleanup' -Action { Stop-TrackedLauncherProcesses }
  $scopedStopResult = Invoke-CleanupStep -Name 'installed process cleanup' -Action { Invoke-ScopedInstalledStop }
  $portSentinelResult = Invoke-CleanupStep -Name 'port sentinel cleanup' -Action { Stop-OwnedPortSentinel -PortSentinel $portSentinel }
  $cleanupResults = @($uninstallResult, $registrationResult, $launcherResult, $scopedStopResult, $portSentinelResult)
  foreach ($cleanupResult in $cleanupResults) {
    if (-not $cleanupResult.Clean) { $cleanupFailures += $cleanupResult.Message }
  }

  $prerequisiteFailureCount = @($cleanupResults | Where-Object { -not $_.Clean }).Count
  $prerequisitesClean = $prerequisiteFailureCount -eq 0
  if ($prerequisitesClean) {
    $installRootResult = Invoke-CleanupStep -Name 'install root cleanup' -Action { Remove-OwnedInstallRoot }
    if (-not $installRootResult.Clean) { $cleanupFailures += $installRootResult.Message }
  } else {
    $cleanupFailures += 'install root cleanup skipped because an ownership prerequisite failed.'
  }

  $cleanupFailureCount = @($cleanupFailures).Count
  if ($cleanupFailureCount -gt 0) {
    $cleanupMessage = 'Lifecycle cleanup failures: ' + ($cleanupFailures -join ' | ')
    if ($null -ne $primaryError) {
      Write-Warning $cleanupMessage
    } else {
      $cleanupError = $cleanupMessage
    }
  }
}

if ($null -ne $primaryError) { throw $primaryError }
if ($null -ne $cleanupError) { throw $cleanupError }
