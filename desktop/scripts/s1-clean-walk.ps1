<#
.SYNOPSIS
  Measures the S1 clean-machine walk (docs/operations/install-clean-machine.md) on a Windows
  machine that has never had this repository, and writes a result record with the four times.

.DESCRIPTION
  This script is a measuring instrument, not a test of the product: it starts the real installer
  and the real app, watches what they do, and records what it saw. It never invents a number.
  Anything it cannot observe is written as "not observed", never as a pass.

  The four times, and how each one is taken:

    install       installer process start -> installer process exit. The exit code, the installed
                  program folder and the bundled runtime archive are checked at the exit.
                  In wizard mode the human clicks, so the number includes the clicks;
                  -SilentInstall gives the machine-only floor.
    first paint   app process start -> the app's own desktop.log line
                  "MyTutorOS is running at http://127.0.0.1:47010" (the app writes it immediately
                  before it loads the product page into the window), with /signin answering 200 and
                  a PNG of the window captured at that moment. On a first start this number
                  includes the one-time runtime extraction, initdb and the migrations.
    stop          WM_CLOSE to the main window -> the app process is gone, postgres and mailpit are
                  gone, the five desktop ports are free, postmaster.pid is gone.
    warm start    a later app process start -> the same signal, on the same data home; the record
                  also requires "database schema is current; migrations skipped" in the log.

  The sign-in and course times are human actions; -Phase manual times them with two Enter prompts
  and marks them source=operator in the record.

.PARAMETER Phase
  all         preflight, install, firststart, verify, (pause for account + course), stop,
              warmstart, summary. Needs a person at the machine.
  preflight   read-only checks: OS, RAM, disk, ports, artifact hash, and that this machine has
              never run MyTutorOS and never had this repository. Exit 2 when refused.
  install     install and time it.
  firststart  start the app and time it.
  verify      the runbook's section 6 checks, read-only.
  stop        close the app, time the stop, prove nothing is left.
  warmstart   start again, time it, require the migrations-skipped line.
  manual      time the sign-in and the course open with Enter prompts.
  summary     write the record from the checks collected in this run.

.PARAMETER Installer
  Path to MyTutorOS-Setup-0.0.5.exe. Default: the current folder.

.PARAMETER Out
  Folder for the record and raw output. Default: %USERPROFILE%\s1-clean-walk.

.EXAMPLE
  .\s1-clean-walk.ps1 -Phase preflight -Installer .\MyTutorOS-Setup-0.0.5.exe

.EXAMPLE
  .\s1-clean-walk.ps1 -Phase all -Installer .\MyTutorOS-Setup-0.0.5.exe
#>
[CmdletBinding()]
param(
  [ValidateSet("all", "preflight", "install", "firststart", "verify", "stop", "warmstart", "manual", "summary")]
  [string]$Phase = "all",
  [string]$Installer = (Join-Path (Get-Location) "MyTutorOS-Setup-0.0.5.exe"),
  [string]$Out = (Join-Path $env:USERPROFILE "s1-clean-walk"),
  [string]$DataHome = (Join-Path $env:APPDATA "MyTutorOS\home"),
  [string]$AppPath = (Join-Path $env:LOCALAPPDATA "Programs\MyTutorOS\MyTutorOS.exe"),
  [string]$ExpectedSha256 = "5a4b440debc412c0ed097218040f22928f0691188559d90fc887290b75028038",
  [string]$Version = "0.0.5",
  [switch]$SilentInstall,
  [int]$TimeoutMinutes = 20,
  # Checked by preflight so a walk cannot be claimed on the machine that built the artifact.
  [string]$DevMachineMarker = "C:\Users\LENOVO\Desktop\my-tutor-os",
  # Exercises preflight on the build machine. Any record written with this is NOT a walk.
  [switch]$AllowDevMachine
)

$ErrorActionPreference = "Stop"
$script:Ports = 47010, 47011, 47432, 47025, 47026
$script:Checks = New-Object System.Collections.ArrayList
$script:StartedAt = (Get-Date)
$script:Shots = New-Object System.Collections.ArrayList

function Write-Step([string]$Text) {
  Write-Host ""
  Write-Host "== $Text" -ForegroundColor Cyan
}

function Add-Check {
  param(
    [string]$PhaseName,
    [string]$Step,
    [string]$Expected,
    [string]$Observed,
    [bool]$Pass,
    [Nullable[double]]$Seconds,
    [string]$Source = "harness"
  )
  $row = [pscustomobject]@{
    phase    = $PhaseName
    step     = $Step
    expected = $Expected
    observed = $Observed
    pass     = $Pass
    seconds  = $Seconds
    source   = $Source
  }
  [void]$script:Checks.Add($row)
  $colour = if ($Pass) { "Green" } else { "Red" }
  $label = if ($Pass) { "PASS" } else { "FAIL" }
  $time = if ($null -ne $Seconds) { (" {0:N1}s" -f $Seconds) } else { "" }
  Write-Host ("  [{0}]{1} {2} - {3}" -f $label, $time, $Step, $Observed) -ForegroundColor $colour
}

function Get-HttpStatus([string]$Url) {
  try {
    $r = Invoke-WebRequest -Uri $Url -UseBasicParsing -TimeoutSec 3 -ErrorAction Stop
    return [int]$r.StatusCode
  } catch {
    $resp = $_.Exception.Response
    if ($null -ne $resp) {
      try { return [int]$resp.StatusCode } catch { return 0 }
    }
    return 0
  }
}

function Get-BusyPorts {
  $busy = @()
  try {
    $listeners = Get-NetTCPConnection -State Listen -ErrorAction SilentlyContinue |
      Where-Object { $script:Ports -contains $_.LocalPort }
    foreach ($l in $listeners) { $busy += ("{0}:{1} pid {2}" -f $l.LocalAddress, $l.LocalPort, $l.OwningProcess) }
  } catch { }
  return $busy
}

function Get-DesktopLogLines {
  $path = Join-Path $DataHome "logs\desktop.log"
  if (-not (Test-Path $path)) { return @() }
  return @(Get-Content -Path $path -Encoding UTF8)
}

function Get-LogTime([string]$Line) {
  # Lines are "<ISO-8601 UTC> <text>".
  if ($Line.Length -lt 20) { return $null }
  try {
    return ([datetimeoffset]::Parse($Line.Substring(0, $Line.IndexOf(" ")), [Globalization.CultureInfo]::InvariantCulture)).LocalDateTime
  } catch { return $null }
}

function Find-LogLine([datetime]$Since, [string]$Pattern) {
  foreach ($line in (Get-DesktopLogLines)) {
    $t = Get-LogTime $line
    if ($null -ne $t -and $t -ge $Since -and $line -match $Pattern) { return $line }
  }
  return $null
}

function Wait-For {
  param([scriptblock]$Condition, [int]$TimeoutMs, [int]$IntervalMs = 250)
  $sw = [Diagnostics.Stopwatch]::StartNew()
  while ($sw.ElapsedMilliseconds -lt $TimeoutMs) {
    $value = & $Condition
    if ($value) { return $value }
    Start-Sleep -Milliseconds $IntervalMs
  }
  return $null
}

function Get-MyTutorProcess {
  return @(Get-Process -Name "MyTutorOS" -ErrorAction SilentlyContinue)
}

function Get-WindowProcess {
  return (Get-MyTutorProcess | Where-Object { $_.MainWindowHandle -ne [IntPtr]::Zero } | Select-Object -First 1)
}

function Save-WindowShot([string]$Path) {
  try {
    Add-Type -AssemblyName System.Drawing
    if (-not ("Win32Rect" -as [type])) {
      Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;
public struct RECT { public int Left; public int Top; public int Right; public int Bottom; }
public class Win32Rect {
  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr hWnd, out RECT rect);
}
"@
    }
    $proc = Get-WindowProcess
    if (-not $proc) { return $null }
    $r = New-Object RECT
    [void][Win32Rect]::GetWindowRect($proc.MainWindowHandle, [ref]$r)
    $w = $r.Right - $r.Left
    $h = $r.Bottom - $r.Top
    if ($w -le 0 -or $h -le 0) { return $null }
    $bmp = New-Object System.Drawing.Bitmap $w, $h
    $g = [System.Drawing.Graphics]::FromImage($bmp)
    $g.CopyFromScreen($r.Left, $r.Top, 0, 0, (New-Object System.Drawing.Size($w, $h)))
    $g.Dispose()
    $bmp.Save($Path, [System.Drawing.Imaging.ImageFormat]::Png)
    $bmp.Dispose()
    return $Path
  } catch { return $null }
}

function Start-AppAndMeasurePaint {
  param([int]$TimeoutMs, [string]$Label = "first-paint")
  $existing = Get-MyTutorProcess
  if ($existing.Count -gt 0) {
    $t0 = $existing[0].StartTime
    Write-Host ("  Reusing the running app (started {0:N1}s ago) so its start time is the clock." -f ((Get-Date) - $t0).TotalSeconds)
  } else {
    if (-not (Test-Path $AppPath)) { throw "The app is not installed at $AppPath." }
    $t0 = Get-Date
    $started = Start-Process -FilePath $AppPath -PassThru
    Write-Host ("  Launched pid {0}" -f $started.Id)
  }

  $stackLine = $null
  $webOk = $false
  $deadline = (Get-Date).AddMilliseconds($TimeoutMs)
  while ((Get-Date) -lt $deadline) {
    if ((Get-MyTutorProcess).Count -eq 0) { break }
    if ($null -eq $stackLine) { $stackLine = Find-LogLine -Since $t0 -Pattern "MyTutorOS is running at" }
    if (-not $webOk) { $webOk = ((Get-HttpStatus "http://127.0.0.1:47010/signin") -eq 200) }
    if ($stackLine -and $webOk) { break }
    Start-Sleep -Milliseconds 400
  }

  $stackSeconds = $null
  if ($stackLine) {
    $lineTime = Get-LogTime $stackLine
    if ($null -ne $lineTime) { $stackSeconds = [math]::Round(($lineTime - $t0).TotalSeconds, 1) }
  }

  $shot = $null
  if ($stackLine -and $webOk) {
    if (-not (Test-Path (Join-Path $Out "raw"))) { New-Item -ItemType Directory -Path (Join-Path $Out "raw") -Force | Out-Null }
    $shot = Save-WindowShot (Join-Path $Out ("raw\shot-{0}.png" -f $Label))
    if ($shot) { [void]$script:Shots.Add($shot) }
  }

  return [pscustomobject]@{
    t0            = $t0
    stack_seconds = $stackSeconds
    stack_line    = $stackLine
    web_200       = $webOk
    screenshot    = $shot
  }
}

function Invoke-Preflight {
  Write-Step "Preflight (read-only)"
  Add-Check "preflight" "Windows x64" "true" ("{0} {1} x64={2}" -f $env:COMPUTERNAME, [Environment]::OSVersion.VersionString, [Environment]::Is64BitOperatingSystem) ([Environment]::Is64BitOperatingSystem) $null "harness"

  $ramGb = [math]::Round((Get-CimInstance Win32_ComputerSystem).TotalPhysicalMemory / 1GB, 1)
  Add-Check "preflight" "RAM >= 4 GB" ">= 4 GB" ("{0} GB" -f $ramGb) ($ramGb -ge 4) $null "harness"

  $freeGb = [math]::Round((Get-PSDrive C).Free / 1GB, 1)
  Add-Check "preflight" "Free disk on C: >= 1.6 GB" ">= 1.6 GB" ("{0} GB" -f $freeGb) ($freeGb -ge 1.6) $null "harness"

  $busy = @(Get-BusyPorts)
  Add-Check "preflight" "Desktop ports free" (($script:Ports -join ", ") + " free") $(if ($busy.Count -eq 0) { "all five free" } else { $busy -join "; " }) ($busy.Count -eq 0) $null "harness"

  $installerOk = Test-Path $Installer
  Add-Check "preflight" "Installer present" "MyTutorOS-Setup-$Version.exe" $(if ($installerOk) { $Installer } else { "missing at $Installer" }) $installerOk $null "harness"
  if ($installerOk) {
    $hash = (Get-FileHash -Algorithm SHA256 -Path $Installer).Hash
    Add-Check "preflight" "Installer SHA-256 matches the runbook" $ExpectedSha256 $hash ($hash -eq $ExpectedSha256.ToUpperInvariant()) $null "harness"
    $sums = Join-Path (Split-Path $Installer) "SHA256SUMS.txt"
    if (Test-Path $sums) {
      $sumLine = Get-Content $sums | Where-Object { $_ -match [regex]::Escape((Split-Path $Installer -Leaf)) } | Select-Object -First 1
      $sumHash = if ($sumLine) { ($sumLine -split "\s+")[0] } else { "" }
      Add-Check "preflight" "SHA256SUMS.txt agrees" $ExpectedSha256 $sumHash ($sumHash -eq $ExpectedSha256.ToUpperInvariant()) $null "harness"
    } else {
      Add-Check "preflight" "SHA256SUMS.txt agrees" "present next to the installer" "not present" $false $null "harness"
    }
  }

  $dataHomeExists = Test-Path (Split-Path $DataHome -Parent)
  $programExists = Test-Path (Split-Path $AppPath -Parent)
  $runtimeExists = Test-Path (Join-Path $env:LOCALAPPDATA "MyTutorOS")
  $devMarker = Test-Path $DevMachineMarker
  if ($AllowDevMachine) {
    Add-Check "preflight" "Machine has never run MyTutorOS" "no data home, no install, no runtime" "bypassed with -AllowDevMachine; this run is not a walk" $false $null "harness"
  } else {
    Add-Check "preflight" "Machine has never run MyTutorOS" "no data home, no install, no runtime" ("data home={0}, program={1}, runtime={2}" -f $dataHomeExists, $programExists, $runtimeExists) (-not ($dataHomeExists -or $programExists -or $runtimeExists)) $null "harness"
    Add-Check "preflight" "Machine has never had this repository" "no $DevMachineMarker" $(if ($devMarker) { "present" } else { "absent" }) (-not $devMarker) $null "harness"
  }
}

function Invoke-Install {
  Write-Step "Install"
  if (-not (Test-Path $Installer)) { throw "Installer not found: $Installer" }
  $appSpawn = $null
  $sw = [Diagnostics.Stopwatch]::StartNew()
  if ($SilentInstall) {
    $p = Start-Process -FilePath $Installer -ArgumentList "/S" -PassThru -Wait
    $exit = $p.ExitCode
  } else {
    Write-Host "  The wizard is open. Choose the folder, finish, and leave Run MyTutorOS ticked." -ForegroundColor Yellow
    $p = Start-Process -FilePath $Installer -PassThru
    while (-not $p.HasExited) {
      Start-Sleep -Milliseconds 300
      if ($null -eq $appSpawn) {
        $running = Get-MyTutorProcess
        if ($running.Count -gt 0) { $appSpawn = $running[0]; Write-Host ("  The installed app started on its own (pid {0})." -f $appSpawn.Id) }
      }
    }
    $p.WaitForExit()
    $exit = $p.ExitCode
  }
  $sw.Stop()
  $installSeconds = [math]::Round($sw.Elapsed.TotalSeconds, 1)

  Add-Check "install" "Installer exit code" "0" "$exit" ($exit -eq 0) $installSeconds "harness"
  $exe = Test-Path $AppPath
  $uninstaller = Test-Path (Join-Path (Split-Path $AppPath -Parent) "Uninstall MyTutorOS.exe")
  $runtime = Test-Path (Join-Path (Split-Path $AppPath -Parent) "resources\runtime\runtime.7z")
  Add-Check "install" "MyTutorOS.exe installed" "present" $(if ($exe) { $AppPath } else { "missing" }) $exe $null "harness"
  Add-Check "install" "Uninstaller installed" "present" $(if ($uninstaller) { "present" } else { "missing" }) $uninstaller $null "harness"
  Add-Check "install" "Bundled runtime archive shipped" "resources\runtime\runtime.7z" $(if ($runtime) { "present" } else { "missing" }) $runtime $null "harness"

  if ($appSpawn) {
    $first = Start-AppAndMeasurePaint -TimeoutMs ($TimeoutMinutes * 60 * 1000) -Label "first-paint"
    Add-Check "firststart" "First start -> stack ready (auto-started by the installer)" "MyTutorOS is running at" (Format-Stack $first) ($null -ne $first.stack_seconds) $first.stack_seconds "harness"
    return
  }
  Write-Host "  The installer did not start the app; run -Phase firststart next." -ForegroundColor Yellow
}

function Format-Stack($m) {
  if ($null -eq $m.stack_seconds) { return "not observed" }
  $shot = if ($m.screenshot) { "; shot " + (Split-Path $m.screenshot -Leaf) } else { "; no shot" }
  return ("{0:N1}s: {1}{2}" -f $m.stack_seconds, ($m.stack_line -replace "^.*?Z\s", ""), $shot)
}

function Invoke-FirstStart {
  Write-Step "First start"
  $first = Start-AppAndMeasurePaint -TimeoutMs ($TimeoutMinutes * 60 * 1000) -Label "first-paint"
  Add-Check "firststart" "First start -> stack ready" "MyTutorOS is running at" (Format-Stack $first) ($null -ne $first.stack_seconds) $first.stack_seconds "harness"
  Add-Check "firststart" "Product page serves" "200 from /signin" "$([int]$first.web_200)" ([bool]$first.web_200) $null "harness"
  return $first
}

function Invoke-Verify {
  Write-Step "Verify (runbook section 6)"
  $homeJson = Join-Path $DataHome "home.json"
  $kind = "not observed"; $schema = "not observed"; $createdAt = "not observed"
  if (Test-Path $homeJson) {
    $h = Get-Content $homeJson -Raw | ConvertFrom-Json
    $kind = $h.kind; $schema = $h.schema; $createdAt = $h.created_at
  }
  Add-Check "verify" "home.json is a desktop home" "kind=mytutoros-monolith-desktop-home, schema=1" ("kind={0}, schema={1}, created_at={2}" -f $kind, $schema, $createdAt) (($kind -eq "mytutoros-monolith-desktop-home") -and ($schema -eq 1)) $null "harness"

  $manifest = Join-Path (Split-Path $AppPath -Parent) "resources\runtime\manifest.json"
  $head = "not observed"
  if (Test-Path $manifest) { $head = (Get-Content $manifest -Raw | ConvertFrom-Json).migration_head }
  Add-Check "verify" "Shipped migration head recorded" "a head" "$head" ($head -ne "not observed") $null "harness"

  $migrated = Find-LogLine -Since $script:StartedAt -Pattern "applying database migrations"
  Add-Check "verify" "First start applied migrations" "applying database migrations" $(if ($migrated) { "logged" } else { "not logged" }) ($null -ne $migrated) $null "harness"

  $recovering = Find-LogLine -Since $script:StartedAt -Pattern "still recovering"
  Add-Check "verify" "No PostgreSQL recovery dialog" "absent" $(if ($recovering) { $recovering } else { "absent" }) ($null -eq $recovering) $null "harness"

  $web = Get-HttpStatus "http://127.0.0.1:47010/signin"
  Add-Check "verify" "Web app answers" "200" "$web" ($web -eq 200) $null "harness"
  $api = Get-HttpStatus "http://127.0.0.1:47011/api/v1/agent/status"
  Add-Check "verify" "API is live and unauthenticated" "401" "$api" ($api -eq 401) $null "harness"

  foreach ($name in "api", "worker", "web") {
    $path = Join-Path $DataHome "logs\$name.log"
    $exists = Test-Path $path
    Add-Check "verify" "$name.log exists" "present" $(if ($exists) { "present" } else { "missing" }) $exists $null "harness"
    if ($exists) {
      $tracebacks = @(Select-String -Path $path -Pattern "Traceback \(most recent call last\)" -ErrorAction SilentlyContinue).Count
      Add-Check "verify" "$name.log has no traceback" "0" "$tracebacks" ($tracebacks -eq 0) $null "harness"
    }
  }
}

function Invoke-Stop {
  Write-Step "Stop"
  $procs = Get-MyTutorProcess
  if ($procs.Count -eq 0) {
    Add-Check "stop" "App was running before the stop" "running" "not running" $false $null "harness"
    return
  }
  $sw = [Diagnostics.Stopwatch]::StartNew()
  $closed = $false
  foreach ($p in $procs) { if ($p.CloseMainWindow()) { $closed = $true } }
  Add-Check "stop" "Close request reached a window" "true" "$closed" $closed $null "harness"

  $gone = Wait-For { (Get-MyTutorProcess).Count -eq 0 } -TimeoutMs 120000 -IntervalMs 200
  $appGone = $null -ne $gone
  if ($appGone) { $sw.Stop() }
  Add-Check "stop" "App process exits" "gone within 120 s" $(if ($appGone) { "gone" } else { "still running" }) $appGone ([math]::Round($sw.Elapsed.TotalSeconds, 1)) "harness"

  $children = Wait-For {
    $names = @(Get-Process -Name "postgres", "mailpit" -ErrorAction SilentlyContinue)
    if ($names.Count -eq 0) { return $true } else { return $null }
  } -TimeoutMs 60000 -IntervalMs 250
  Add-Check "stop" "No postgres or mailpit left" "none" $(if ($children) { "none" } else { "still running" }) ($null -ne $children) $null "harness"

  $ports = Wait-For {
    if ((Get-BusyPorts).Count -eq 0) { return $true } else { return $null }
  } -TimeoutMs 30000 -IntervalMs 250
  Add-Check "stop" "Desktop ports released" "all five free" $(if ($ports) { "all five free" } else { (Get-BusyPorts) -join "; " }) ($null -ne $ports) $null "harness"

  $pidFile = Join-Path $DataHome "pgdata\postmaster.pid"
  $pidGone = -not (Test-Path $pidFile)
  Add-Check "stop" "postmaster.pid removed" "absent" $(if ($pidGone) { "absent" } else { "present" }) $pidGone $null "harness"
}

function Invoke-WarmStart {
  Write-Step "Warm start"
  $warm = Start-AppAndMeasurePaint -TimeoutMs (3 * 60 * 1000) -Label "warm-paint"
  Add-Check "warmstart" "Warm start -> stack ready" "MyTutorOS is running at" (Format-Stack $warm) ($null -ne $warm.stack_seconds) $warm.stack_seconds "harness"

  $skipped = $null
  $deadline = (Get-Date).AddMinutes(2)
  while ((Get-Date) -lt $deadline -and $null -eq $skipped) {
    $skipped = Find-LogLine -Since $warm.t0 -Pattern "database schema is current; migrations skipped"
    if ($null -eq $skipped) { Start-Sleep -Milliseconds 500 }
  }
  Add-Check "warmstart" "Restart skipped migrations" "database schema is current; migrations skipped" $(if ($skipped) { "logged" } else { "not logged" }) ($null -ne $skipped) $null "harness"
}

function Invoke-Manual {
  Write-Step "Manual steps (operator-reported)"
  Write-Host "  Do the step, then press Enter. The script only times what you tell it." -ForegroundColor Yellow
  Read-Host "  Press Enter when the sign-in form is on screen" | Out-Null
  $sw = [Diagnostics.Stopwatch]::StartNew()
  Read-Host "  Press Enter when you are signed in (verification mail followed)" | Out-Null
  $sw.Stop()
  Add-Check "manual" "Sign-in attempt" "signed in" "operator reported" $true ([math]::Round($sw.Elapsed.TotalSeconds, 1)) "operator"

  Read-Host "  Press Enter when the course list is open" | Out-Null
  $sw2 = [Diagnostics.Stopwatch]::StartNew()
  Read-Host "  Press Enter when the course page with its lesson has rendered" | Out-Null
  $sw2.Stop()
  Add-Check "manual" "Open a course" "course rendered" "operator reported" $true ([math]::Round($sw2.Elapsed.TotalSeconds, 1)) "operator"
}

function Write-Summary {
  Write-Step "Summary"
  $passed = @($script:Checks | Where-Object { $_.pass }).Count
  $failed = @($script:Checks | Where-Object { -not $_.pass }).Count
  $walkValid = -not $AllowDevMachine

  if (-not (Test-Path $Out)) { New-Item -ItemType Directory -Path $Out -Force | Out-Null }
  $raw = Join-Path $Out "raw"
  if (-not (Test-Path $raw)) { New-Item -ItemType Directory -Path $raw -Force | Out-Null }

  $sha = $null
  if (Test-Path $Installer) { $sha = (Get-FileHash -Algorithm SHA256 -Path $Installer).Hash }
  $record = [pscustomobject]@{
    version    = $Version
    installer  = $Installer
    sha256     = $sha
    host       = $env:COMPUTERNAME
    user       = $env:USERNAME
    os         = (Get-CimInstance Win32_OperatingSystem).Caption + " " + [Environment]::OSVersion.Version
    ram_gb     = [math]::Round((Get-CimInstance Win32_ComputerSystem).TotalPhysicalMemory / 1GB, 1)
    walk_valid = $walkValid
    started    = $script:StartedAt.ToString("o")
    finished   = (Get-Date).ToString("o")
    passed     = $passed
    failed     = $failed
    shots      = @($script:Shots)
    checks     = @($script:Checks)
  }
  $stamp = $script:StartedAt.ToString("yyyyMMdd-HHmmss")
  $jsonPath = Join-Path $Out ("results-{0}.json" -f $stamp)
  $record | ConvertTo-Json -Depth 6 | Set-Content -Path $jsonPath -Encoding UTF8

  $md = New-Object System.Collections.Generic.List[string]
  $md.Add("# S1 clean-machine walk - $($env:COMPUTERNAME) - $($script:StartedAt.ToString('yyyy-MM-dd HH:mm'))")
  $md.Add("")
  if (-not $walkValid) { $md.Add("> NOT A WALK: -AllowDevMachine was used. Do not cite these numbers as clean-machine evidence."); $md.Add("") }
  $md.Add("| Field | Value |")
  $md.Add("| --- | --- |")
  $md.Add("| Version | $Version |")
  $md.Add("| Installer SHA-256 | $sha |")
  $md.Add("| Host | $($record.host), $($record.user) |")
  $md.Add("| OS | $($record.os) |")
  $md.Add("| RAM | $($record.ram_gb) GB |")
  $md.Add("| Passed / failed | $passed / $failed |")
  $md.Add("")
  $md.Add("| Phase | Step | Expected | Observed | Pass | Seconds | Source |")
  $md.Add("| --- | --- | --- | --- | --- | --- | --- |")
  foreach ($c in $script:Checks) {
    $secs = if ($null -ne $c.seconds) { ("{0:N1}" -f $c.seconds) } else { "" }
    $md.Add(("| {0} | {1} | {2} | {3} | {4} | {5} | {6} |" -f $c.phase, $c.step, $c.expected, $c.observed, $c.pass, $secs, $c.source))
  }
  if ($script:Shots.Count -gt 0) {
    $md.Add("")
    $md.Add("## Screenshots captured by the harness")
    foreach ($s in $script:Shots) { $md.Add("- $s") }
  }
  $mdPath = Join-Path $Out ("results-{0}.md" -f $stamp)
  $md | Set-Content -Path $mdPath -Encoding UTF8

  $desktopLog = Join-Path $DataHome "logs\desktop.log"
  if (Test-Path $desktopLog) { Copy-Item $desktopLog (Join-Path $raw "desktop.log") -Force }
  foreach ($name in "api", "worker", "web", "postgres", "migrate") {
    $path = Join-Path $DataHome "logs\$name.log"
    if (Test-Path $path) { Copy-Item $path (Join-Path $raw "$name.log") -Force }
  }
  Get-BusyPorts | Set-Content (Join-Path $raw "ports.txt") -Encoding UTF8
  Get-MyTutorProcess | Select-Object Id, StartTime, Path | Format-List | Out-String | Set-Content (Join-Path $raw "processes.txt") -Encoding UTF8

  Write-Host ""
  Write-Host ("  Record: {0}" -f $mdPath) -ForegroundColor Green
  Write-Host ("  JSON:   {0}" -f $jsonPath) -ForegroundColor Green
  if ($failed -gt 0) { Write-Host ("  {0} check(s) failed; each one is a defect in the record." -f $failed) -ForegroundColor Red }
}

# --- main -------------------------------------------------------------------------------------
if (-not (Test-Path $Out)) { New-Item -ItemType Directory -Path $Out -Force | Out-Null }

try {
  switch ($Phase) {
    "preflight"  { Invoke-Preflight }
    "install"    { Invoke-Install }
    "firststart" { Invoke-FirstStart | Out-Null }
    "verify"     { Invoke-Verify }
    "stop"       { Invoke-Stop }
    "warmstart"  { Invoke-WarmStart }
    "manual"     { Invoke-Manual }
    "summary"    { Write-Summary }
    "all" {
      Invoke-Preflight
      $preflightFailures = @($script:Checks | Where-Object { -not $_.pass }).Count
      if ($preflightFailures -gt 0 -and -not $AllowDevMachine) {
        Write-Summary
        Write-Host ""
        Write-Host "  Preflight refused the run: fix the failed preconditions above; nothing was installed." -ForegroundColor Red
        exit 2
      }
      Invoke-Install
      if (-not (Get-MyTutorProcess)) { Invoke-FirstStart | Out-Null }
      Invoke-Verify
      Write-Host ""
      Write-Host "  Now create the account and one course in the app (runbook section 7), then come back." -ForegroundColor Yellow
      Invoke-Manual
      Invoke-Stop
      Invoke-WarmStart
      Write-Summary
    }
  }
} catch {
  Add-Check $Phase "Harness stopped on an unexpected error" "no unhandled error" $_.Exception.Message $false $null "harness"
  Write-Summary
  exit 1
}

$failed = @($script:Checks | Where-Object { -not $_.pass }).Count
if ($Phase -ne "summary" -and $failed -gt 0) { exit 1 }
exit 0
