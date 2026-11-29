#Requires -Version 7.0
<#
.SYNOPSIS
  Measure MyTutorOS desktop startup from launch to the product UI, five warm runs.

.DESCRIPTION
  Launches the installed (or unpacked) build five times, reads the monotonic `startup ... stage=...`
  lines the app writes to <home>\logs\desktop.log, and prints each run plus the median and p95.

  The first launch is a warm-up: it starts the local stack if it is cold and is not counted. Every
  measured launch is a real new Electron process; the previous launch's detached services are
  adopted. The window is never timed from a splash: `shell-painted` is the product shell (nav), and
  `auth-painted` is the signed-out sign-in screen (the product's first screen, no nav).

  Exit code 1 when the median shell exceeds -MaxShellMs, the p95 exceeds -MaxShellP95Ms, or the
  median "ready" (services answer) exceeds -MaxReadyMs.

  The stack is left stopped at the end unless -KeepWarm. Use -HomePath to measure against a different
  data folder, and -App to point at a specific MyTutorOS.exe.

.EXAMPLE
  pwsh desktop/scripts/startup-budget.ps1

.EXAMPLE
  pwsh desktop/scripts/startup-budget.ps1 -App desktop/dist/win-unpacked/MyTutorOS.exe -Runs 5 -KeepWarm

.EXAMPLE
  # Signed-out machine: measure the public nav shell instead of the sign-in screen
  pwsh desktop/scripts/startup-budget.ps1 -StartUrl http://127.0.0.1:47010/discover
#>
[CmdletBinding()]
param(
  [string]$App,
  [string]$HomePath,
  [string]$StartUrl,
  [int]$Runs = 5,
  [int]$MaxShellMs = 5000,
  [int]$MaxShellP95Ms = 6000,
  [int]$MaxReadyMs = 8000,
  [int]$TimeoutSeconds = 120,
  [int]$WarmupTimeoutSeconds = 900,
  [switch]$SkipWarmup,
  [switch]$KeepWarm
)

$ErrorActionPreference = "Stop"
$scriptRoot = Split-Path -Parent $PSCommandPath
$desktopRoot = Split-Path -Parent $scriptRoot

function Resolve-AppPath {
  param([string]$Requested)
  if ($Requested) {
    $full = [System.IO.Path]::GetFullPath($Requested)
    if (Test-Path -LiteralPath $full -PathType Container) { $full = Join-Path $full "MyTutorOS.exe" }
    if (Test-Path -LiteralPath $full -PathType Leaf) { return $full }
    throw "The app was not found at $full."
  }
  $installed = Join-Path $env:LOCALAPPDATA "Programs\MyTutorOS\MyTutorOS.exe"
  if (Test-Path -LiteralPath $installed -PathType Leaf) { return $installed }
  $unpacked = Join-Path $desktopRoot "dist\win-unpacked\MyTutorOS.exe"
  if (Test-Path -LiteralPath $unpacked -PathType Leaf) { return $unpacked }
  throw "No installed or unpacked MyTutorOS.exe was found. Build one (npm run pack) or pass -App."
}

function Resolve-HomePath {
  param([string]$Requested)
  if ($Requested) { return [System.IO.Path]::GetFullPath($Requested) }
  $settingsFile = Join-Path $env:APPDATA "MyTutorOS\settings.json"
  if (Test-Path -LiteralPath $settingsFile -PathType Leaf) {
    try {
      $saved = Get-Content -LiteralPath $settingsFile -Raw | ConvertFrom-Json
      if ($saved.home) { return [System.IO.Path]::GetFullPath([string]$saved.home) }
    } catch {
      # Fall through to the default the app uses.
    }
  }
  return [System.IO.Path]::GetFullPath((Join-Path $env:APPDATA "MyTutorOS\home"))
}

function Read-LogFrom {
  param([string]$Path, [long]$Offset)
  if (-not (Test-Path -LiteralPath $Path -PathType Leaf)) { return "" }
  $stream = [System.IO.File]::Open($Path, [System.IO.FileMode]::Open, [System.IO.FileAccess]::Read, [System.IO.FileShare]::ReadWrite)
  try {
    if ($Offset -gt $stream.Length) { $Offset = 0 }
    $stream.Seek($Offset, [System.IO.SeekOrigin]::Begin) | Out-Null
    $reader = [System.IO.StreamReader]::new($stream, [System.Text.Encoding]::UTF8)
    return $reader.ReadToEnd()
  } finally {
    $stream.Dispose()
  }
}

function Get-StagesForRun {
  param([string]$Text, [string]$RunId)
  $stages = @{}
  foreach ($line in ($Text -split "`r?`n")) {
    if ($line -match "startup run=$([regex]::Escape($RunId)) stage=(\S+) ms=(\d+)") {
      $stages[$Matches[1]] = [int]$Matches[2]
    }
  }
  return $stages
}

function Wait-ForReady {
  param([System.Diagnostics.Process]$Process, [string]$LogPath, [long]$Offset, [string]$RunId, [int]$Timeout)

  $deadline = (Get-Date).AddSeconds($Timeout)
  while ((Get-Date) -lt $deadline) {
    $text = Read-LogFrom -Path $LogPath -Offset $Offset
    $stages = Get-StagesForRun -Text $text -RunId $RunId
    if ($stages.ContainsKey("ready")) { return $stages }
    if ($Process.HasExited) { return $stages }
    Start-Sleep -Milliseconds 100
  }
  return (Get-StagesForRun -Text (Read-LogFrom -Path $LogPath -Offset $Offset) -RunId $RunId)
}

function Stop-MainProcess {
  param([System.Diagnostics.Process]$Process)
  if ($Process -and -not $Process.HasExited) {
    # Only the Electron main process: its renderers exit with it, while the detached local
    # services (including the web server, also named MyTutorOS.exe) stay warm for the next run.
    Stop-Process -Id $Process.Id -Force -ErrorAction SilentlyContinue
    $Process.WaitForExit(10000) | Out-Null
  }
}

function Test-AppWindowOpen {
  $open = Get-Process -ErrorAction SilentlyContinue | Where-Object {
    $_.ProcessName -in @("MyTutorOS", "electron") -and $_.MainWindowTitle -eq "MyTutorOS"
  }
  return [bool]$open
}

function Get-Median {
  param([double[]]$Values)
  $sorted = @($Values | Sort-Object)
  $count = $sorted.Count
  if ($count -eq 0) { return $null }
  if ($count % 2 -eq 1) { return [double]$sorted[[int](($count - 1) / 2)] }
  return ([double]$sorted[$count / 2 - 1] + [double]$sorted[$count / 2]) / 2
}

function Get-Percentile95 {
  param([double[]]$Values)
  $sorted = @($Values | Sort-Object)
  if ($sorted.Count -eq 0) { return $null }
  $rank = [Math]::Max(0, [Math]::Ceiling(0.95 * $sorted.Count) - 1)
  return [double]$sorted[$rank]
}

function Format-Ms {
  param($Value)
  if ($null -eq $Value) { return "-" }
  return ("{0:N0} ms ({1:N1} s)" -f $Value, ($Value / 1000))
}

# --- preflight ---------------------------------------------------------------------------------

$appPath = Resolve-AppPath -Requested $App
$homePath = Resolve-HomePath -Requested $HomePath
$logPath = Join-Path $homePath "logs\desktop.log"
New-Item -ItemType Directory -Force -Path (Split-Path -Parent $logPath) | Out-Null

if (Test-AppWindowOpen) {
  throw "A MyTutorOS window is already open. Close it (the local services may stay warm) and run this again."
}

$os = Get-CimInstance Win32_OperatingSystem
$cpu = Get-CimInstance Win32_Processor | Select-Object -First 1
Write-Host "MyTutorOS desktop startup budget"
Write-Host "  app:   $appPath"
Write-Host "  home:  $homePath"
Write-Host "  log:   $logPath"
if ($StartUrl) { Write-Host "  start: $StartUrl (diagnostic route, not the default product root)" }
Write-Host ("  machine: {0} {1}, {2} logical cores, {3:N0} MB RAM" -f $os.Caption, $os.Version, $cpu.NumberOfLogicalProcessors, ($os.TotalVisibleMemorySize / 1024))
Write-Host ("  budget: shell median <= {0:N0} ms, p95 <= {1:N0} ms; ready median <= {2:N0} ms" -f $MaxShellMs, $MaxShellP95Ms, $MaxReadyMs)
Write-Host ""

function Invoke-Run {
  param([string]$RunId, [int]$Timeout)

  $offset = if (Test-Path -LiteralPath $logPath -PathType Leaf) { (Get-Item -LiteralPath $logPath).Length } else { 0 }
  $env:MYTUTOROS_STARTUP_RUN = $RunId
  if ($StartUrl) { $env:MYTUTOROS_START_URL = $StartUrl }
  try {
    $process = Start-Process -FilePath $appPath -PassThru
  } finally {
    Remove-Item Env:MYTUTOROS_STARTUP_RUN -ErrorAction SilentlyContinue
    Remove-Item Env:MYTUTOROS_START_URL -ErrorAction SilentlyContinue
  }
  $stages = Wait-ForReady -Process $process -LogPath $logPath -Offset $offset -RunId $RunId -Timeout $Timeout
  Stop-MainProcess -Process $process
  # Give the detached services a moment to be sure the next launch sees them.
  Start-Sleep -Milliseconds 400
  return [pscustomobject]@{ RunId = $RunId; Stages = $stages }
}

# --- warm-up -----------------------------------------------------------------------------------

if (-not $SkipWarmup) {
  Write-Host "Warm-up run (not counted; the first start after install may create the database)..."
  $warmup = Invoke-Run -RunId ("warmup-" + (Get-Date -Format "HHmmss")) -Timeout $WarmupTimeoutSeconds
  if (-not $warmup.Stages.ContainsKey("ready")) {
    $tail = (Read-LogFrom -Path $logPath -Offset 0).Split("`r?`n") | Select-Object -Last 15
    Write-Host ($tail -join [Environment]::NewLine)
    throw "The warm-up run did not reach the ready stage within $WarmupTimeoutSeconds seconds."
  }
  Write-Host ("  warm-up ready at {0}; the stack is now warm." -f (Format-Ms $warmup.Stages["ready"]))
  Write-Host ""
}

# --- measured runs -----------------------------------------------------------------------------

$results = @()
for ($index = 1; $index -le $Runs; $index++) {
  $runId = "budget-{0}-{1}" -f (Get-Date -Format "HHmmss"), $index
  Write-Host ("Run {0}/{1} ({2}) ..." -f $index, $Runs, $runId)
  $result = Invoke-Run -RunId $runId -Timeout $TimeoutSeconds
  $stages = $result.Stages
  $shellStage = if ($stages.ContainsKey("shell-painted")) { "shell-painted" } elseif ($stages.ContainsKey("auth-painted")) { "auth-painted" } else { $null }
  $shell = if ($shellStage) { $stages[$shellStage] } else { $null }
  $ready = if ($stages.ContainsKey("ready")) { $stages["ready"] } else { $null }
  $results += [pscustomobject]@{
    Run = $index
    RunId = $runId
    ShellStage = $shellStage
    ShellMs = $shell
    ReadyMs = $ready
    WebMs = if ($stages.ContainsKey("web-ready")) { $stages["web-ready"] } else { $null }
    DbMs = if ($stages.ContainsKey("db-ready")) { $stages["db-ready"] } else { $null }
    ApiMs = if ($stages.ContainsKey("api-ready")) { $stages["api-ready"] } else { $null }
    Stages = $stages
  }
  if ($null -eq $shell) {
    Write-Host "  no product UI stage was written for this run"
  } else {
    Write-Host ("  {0}: {1}; ready: {2}" -f $shellStage, (Format-Ms $shell), (Format-Ms $ready))
  }
}

Write-Host ""
$results | Format-Table -AutoSize @(
  @{ Label = "Run"; Expression = { $_.Run } },
  @{ Label = "Web"; Expression = { if ($null -eq $_.WebMs) { "-" } else { "{0:N0}" -f $_.WebMs } } },
  @{ Label = "DB"; Expression = { if ($null -eq $_.DbMs) { "-" } else { "{0:N0}" -f $_.DbMs } } },
  @{ Label = "API"; Expression = { if ($null -eq $_.ApiMs) { "-" } else { "{0:N0}" -f $_.ApiMs } } },
  @{ Label = "UI stage"; Expression = { if ($_.ShellStage) { $_.ShellStage } else { "missing" } } },
  @{ Label = "UI ms"; Expression = { if ($null -eq $_.ShellMs) { "-" } else { "{0:N0}" -f $_.ShellMs } } },
  @{ Label = "Ready ms"; Expression = { if ($null -eq $_.ReadyMs) { "-" } else { "{0:N0}" -f $_.ReadyMs } } }
) | Out-String | Write-Host

$shellValues = @($results | Where-Object { $null -ne $_.ShellMs } | ForEach-Object { [double]$_.ShellMs })
$readyValues = @($results | Where-Object { $null -ne $_.ReadyMs } | ForEach-Object { [double]$_.ReadyMs })
$shellMedian = Get-Median -Values $shellValues
$shellP95 = Get-Percentile95 -Values $shellValues
$readyMedian = Get-Median -Values $readyValues
$readyP95 = Get-Percentile95 -Values $readyValues

Write-Host ("Product UI: median {0}, p95 {1}" -f (Format-Ms $shellMedian), (Format-Ms $shellP95))
Write-Host ("Ready:      median {0}, p95 {1}" -f (Format-Ms $readyMedian), (Format-Ms $readyP95))
$authOnly = @($results | Where-Object { $_.ShellStage -eq "auth-painted" })
if ($authOnly.Count -gt 0) {
  Write-Host ("Note: {0} of {1} runs measured the signed-out sign-in screen (auth-painted), not the nav shell." -f $authOnly.Count, $results.Count)
}

$failed = @()
if ($shellValues.Count -lt $Runs) { $failed += "only $($shellValues.Count) of $Runs runs reported a product UI stage" }
if ($null -ne $shellMedian -and $shellMedian -gt $MaxShellMs) { $failed += "shell median $([math]::Round($shellMedian)) ms > $MaxShellMs ms" }
if ($null -ne $shellP95 -and $shellP95 -gt $MaxShellP95Ms) { $failed += "shell p95 $([math]::Round($shellP95)) ms > $MaxShellP95Ms ms" }
if ($null -ne $readyMedian -and $readyMedian -gt $MaxReadyMs) { $failed += "ready median $([math]::Round($readyMedian)) ms > $MaxReadyMs ms" }

if (-not $KeepWarm) {
  Write-Host ""
  Write-Host "Stopping the local services (use -KeepWarm to leave them running)..."
  Start-Process -FilePath $appPath -ArgumentList "--stop-services" -Wait | Out-Null
}

if ($failed.Count -gt 0) {
  Write-Host ""
  Write-Host ("FAILED: " + ($failed -join "; "))
  exit 1
}

Write-Host ""
Write-Host "Passed."
exit 0

