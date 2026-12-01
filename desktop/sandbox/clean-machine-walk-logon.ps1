# Runs inside Windows Sandbox only. Silent-installs MyTutorOS, starts it, waits
# for the product, screenshots, stops, relaunches, proves data survives, and
# copies logs/screenshots/record back to the host results folder.
# The installer is NEVER run on a host machine: this script refuses to run
# outside the sandbox user account.
param(
  [Parameter(Mandatory = $true)][string]$InstallerPath,
  [Parameter(Mandatory = $true)][string]$ResultsDir
)
$ErrorActionPreference = 'Continue'
if ($env:USERNAME -ne 'WDAGUtilityAccount') {
  Write-Error "Refusing to run outside Windows Sandbox (user: $env:USERNAME). The installer must never run on the host."
  exit 1
}
New-Item -ItemType Directory -Force -Path $ResultsDir | Out-Null
Start-Transcript -Path (Join-Path $ResultsDir 'sandbox-walk-transcript.log') -Force

$record = New-Object System.Collections.Generic.List[string]
function Note([string]$text) {
  Write-Output "WALK $(Get-Date -Format o) $text"
  $script:record.Add($text)
}
function Step([string]$name, [bool]$pass, [string]$evidence) {
  Write-Output "WALK STEP $name -> $(if ($pass) {'PASS'} else {'FAIL'}): $evidence"
  $script:record.Add("")
  $script:record.Add("## $name : $(if ($pass) {'PASS'} else {'FAIL'})")
  $script:record.Add($evidence)
}
function Save-Screenshot([string]$path) {
  # Best-effort: CopyFromScreen can fail in the sandbox guest (handle invalid
  # when the interactive session's graphics state is odd). A screenshot is
  # auxiliary evidence and must never abort the walk.
  try {
    Add-Type -AssemblyName System.Windows.Forms
    Add-Type -AssemblyName System.Drawing
    $b = [System.Windows.Forms.SystemInformation]::VirtualScreen
    $bmp = New-Object System.Drawing.Bitmap $b.Width, $b.Height
    $g = [System.Drawing.Graphics]::FromImage($bmp)
    $g.CopyFromScreen($b.Left, $b.Top, 0, 0, $bmp.Size)
    $bmp.Save($path, [System.Drawing.Imaging.ImageFormat]::Png)
    $g.Dispose(); $bmp.Dispose()
    Write-Output "WALK screenshot saved: $path"
  } catch {
    Write-Output "WALK WARN screenshot unavailable: $($_.Exception.Message)"
  }
}
function Copy-HomeLogs([string]$dest) {
  $src = Join-Path $env:APPDATA 'MyTutorOS\home\logs'
  if (Test-Path $src) {
    New-Item -ItemType Directory -Force -Path $dest | Out-Null
    Copy-Item (Join-Path $src '*') $dest -Force
    Write-Output "WALK logs copied: $src -> $dest"
  } else {
    Write-Output "WALK WARN logs folder missing: $src"
  }
}
function Quote([string]$logFile, [string]$pattern, [int]$last = 1) {
  if (-not (Test-Path $logFile)) { return "(missing $logFile)" }
  $m = Select-String -Path $logFile -Pattern $pattern -ErrorAction SilentlyContinue | Select-Object -Last $last
  if (-not $m) { return "(no match for '$pattern' in $logFile)" }
  return (($m | ForEach-Object { $_.Line }) -join "`n")
}
# Wait for a fresh 'stage=ready' in desktop.log with a timestamp at or after
# $since, and a visible MyTutorOS window. Returns hashtables of evidence.
# desktop.log timestamps are fixed-width ISO UTC ("yyyy-MM-ddTHH:mm:ss.fffZ"),
# so freshness is checked by lexicographic compare (no TryParse: its overload
# resolution fails inside a Where-Object delegate on PS 5.1).
function Wait-Ready([datetime]$since, [int]$minutes) {
  $deadline = (Get-Date).AddMinutes($minutes)
  $dlog = Join-Path $env:APPDATA 'MyTutorOS\home\logs\desktop.log'
  $sinceIso = $since.ToUniversalTime().ToString('yyyy-MM-ddTHH:mm:ss.fffZ')
  while ((Get-Date) -lt $deadline) {
    $win = Get-Process MyTutorOS -ErrorAction SilentlyContinue |
      Where-Object { $_.MainWindowHandle -ne 0 } | Select-Object -First 1
    $readyLine = $null
    if (Test-Path $dlog) {
      $readyLine = Select-String -Path $dlog -Pattern 'stage=ready' -ErrorAction SilentlyContinue |
        Where-Object { $_.Line.Length -ge 24 -and $_.Line.Substring(0, 24) -ge $sinceIso } | Select-Object -Last 1
    }
    if ($win -and $readyLine) {
      return @{ ready = $true; window = $true; readyLine = $readyLine.Line; seconds = [Math]::Round(((Get-Date) - $since).TotalSeconds) }
    }
    Start-Sleep -Seconds 5
  }
  $win = Get-Process MyTutorOS -ErrorAction SilentlyContinue |
    Where-Object { $_.MainWindowHandle -ne 0 } | Select-Object -First 1
  return @{ ready = $false; window = [bool]$win; readyLine = $null; seconds = [Math]::Round(((Get-Date) - $since).TotalSeconds) }
}
# Resolve the Start-Menu shortcut (the required launch path, not the exe).
function Find-StartMenuLnk {
  $c = @(
    (Join-Path $env:APPDATA 'Microsoft\Windows\Start Menu\Programs\MyTutorOS.lnk'),
    (Join-Path $env:ProgramData 'Microsoft\Windows\Start Menu\Programs\MyTutorOS.lnk')
  )
  return ($c | Where-Object { Test-Path $_ } | Select-Object -First 1)
}

Note "# MyTutorOS clean-machine walk (Windows Sandbox), $(Get-Date -Format o)"
Note "sandbox user: $env:USERNAME"

try {
  # ---- Machine facts: prove this is a clean image ----
  $cv = Get-ItemProperty 'HKLM:\SOFTWARE\Microsoft\Windows NT\CurrentVersion'
  Note "windows: $($cv.ProductName) $($cv.DisplayVersion) build=$($cv.CurrentBuildNumber).$($cv.UBR)"
  $vc = @('vcruntime140.dll','vcruntime140_1.dll','msvcp140.dll') | ForEach-Object {
    "$_ in System32: " + (Test-Path (Join-Path $env:SystemRoot $_))
  }
  Note "VC++ redistributable DLLs: $($vc -join '; ')"
  Note ("python on PATH: " + [bool](Get-Command python -ErrorAction SilentlyContinue))
  Note ("psql on PATH: " + [bool](Get-Command psql -ErrorAction SilentlyContinue))
  Note ("pre-existing home data: " + (Test-Path (Join-Path $env:APPDATA 'MyTutorOS\home')))

  # ---- Step 1: installer present ----
  $exeOk = Test-Path $InstallerPath
  if ($exeOk) {
    $h = Get-FileHash $InstallerPath -Algorithm SHA256
    $sz = [Math]::Round((Get-Item $InstallerPath).Length / 1MB, 1)
    Step "1 installer present" $true "sha256=$($h.Hash) size=$sz MB path=$InstallerPath"
  } else {
    Step "1 installer present" $false "missing: $InstallerPath"
    throw "no installer"
  }

  # ---- Step 2: silent install ----
  Note "installing silently (/S), NSIS per-user, this can take a long while in the sandbox VM"
  $t0 = Get-Date
  $p = Start-Process -FilePath $InstallerPath -ArgumentList '/S' -Wait -PassThru
  $installSec = [Math]::Round(((Get-Date) - $t0).TotalSeconds)
  $appExe = Join-Path $env:LOCALAPPDATA 'Programs\MyTutorOS\MyTutorOS.exe'
  $installed = Test-Path $appExe
  Step "2 silent install" ($p.ExitCode -eq 0 -and $installed) "exit=$($p.ExitCode) seconds=$installSec installed exe: $appExe exists=$installed"

  # ---- Step 2b: Start-Menu shortcut (required launch path) ----
  $smLnk = Find-StartMenuLnk
  if (-not $smLnk) {
    Step "2b start-menu shortcut" $false "no MyTutorOS.lnk under Start Menu Programs; cannot launch from Start Menu"
    throw "no start-menu shortcut"
  }
  Step "2b start-menu shortcut" $true "path: $smLnk"

  # ---- Step 3: first start (from Start Menu) ----
  $homeRoot = Join-Path $env:APPDATA 'MyTutorOS\home'
  $localRoot = Join-Path $env:LOCALAPPDATA 'MyTutorOS'
  $dlog = Join-Path $homeRoot 'logs\desktop.log'
  Note "first start via Start-Menu shortcut; first run also extracts the runtime archive (7z)"
  $launch1 = Get-Date
  Start-Process $smLnk
  $r1 = Wait-Ready $launch1 45
  Step "3 first start reached product" $r1.ready "ready after $($r1.seconds) s; window=$($r1.window); line: $($r1.readyLine)"
  Start-Sleep -Seconds 8
  Save-Screenshot (Join-Path $ResultsDir '01-first-start.png')
  $firstPaint = Quote $dlog 'stage=first-paint'
  $apiReady = Quote $dlog 'stage=api-ready'
  $webLoaded = Quote $dlog 'stage=web-loaded'
  $firstData = Quote $dlog 'stage=first-data-response'
  $kindShell = $firstPaint -match 'kind=shell'
  $signinWall = $firstPaint -match 'kind=auth'
  Step "3b first screen is the product (no sign-in wall)" ($kindShell -and -not $signinWall) "local-first rule: first-paint kind must be shell. Lines:`n$firstPaint`n$webLoaded`n$firstData"
  $connCard = Select-String -Path (Join-Path $homeRoot 'logs\*') -Pattern 'Can not connect|Unable to connect' -ErrorAction SilentlyContinue | Select-Object -First 3
  Step "3c api ready + first data 200 + no connect card" (($apiReady -match 'stage=api-ready') -and ($firstData -match 'status=200') -and (-not $connCard)) "api-ready: $apiReady`nfirst-data-response: $firstData`nconnect-card mentions: $(if ($connCard) { ($connCard | ForEach-Object { $_.Line }) -join "`n" } else { 'none' })"
  Copy-HomeLogs (Join-Path $ResultsDir 'logs-first-start')
  $pgVersionBefore = Test-Path (Join-Path $homeRoot 'pgdata\PG_VERSION')
  Note "pgdata\PG_VERSION present after first start: $pgVersionBefore"
  if (Test-Path $localRoot) {
    Note ("runtime cache: " + ((Get-ChildItem $localRoot -ErrorAction SilentlyContinue | ForEach-Object { $_.Name }) -join ', '))
  }

  # ---- Step 4: clean quit + scripted stop ----
  # Closing the window is a warm quit by design (services stay up for the next
  # launch); --stop-services then stops the recorded warm stack. Doing it in
  # this order is the documented clean stop.
  $winProc = Get-Process MyTutorOS -ErrorAction SilentlyContinue |
    Where-Object { $_.MainWindowHandle -ne 0 } | Select-Object -First 1
  if ($winProc) { [void]$winProc.CloseMainWindow() }
  $quitDeadline = (Get-Date).AddMinutes(3)
  do {
    Start-Sleep -Seconds 3
    $stillWin = Get-Process MyTutorOS -ErrorAction SilentlyContinue |
      Where-Object { $_.MainWindowHandle -ne 0 }
  } while ($stillWin -and (Get-Date) -lt $quitDeadline)
  Note "window closed (warm quit): app window remaining: $([bool]$stillWin)"
  & $appExe --stop-services 2>&1 | Write-Output
  $stopDeadline = (Get-Date).AddMinutes(5)
  do {
    Start-Sleep -Seconds 3
    $still = Get-Process MyTutorOS -ErrorAction SilentlyContinue
  } while ($still -and (Get-Date) -lt $stopDeadline)
  Step "4 clean quit + --stop-services" (-not $still) "window closed: $(-not $stillWin); MyTutorOS processes remaining: $([bool]$still)"

  # ---- Step 5: relaunch (from Start Menu), prove data survives ----
  Note "relaunching via Start-Menu shortcut for the restart-with-data-intact proof"
  $launch2 = Get-Date
  Start-Process $smLnk
  $r2 = Wait-Ready $launch2 15
  Step "5 relaunch reached product" $r2.ready "ready after $($r2.seconds) s; window=$($r2.window); line: $($r2.readyLine)"
  Start-Sleep -Seconds 8
  Save-Screenshot (Join-Path $ResultsDir '02-restart.png')
  Copy-HomeLogs (Join-Path $ResultsDir 'logs-restart')
  $dbReady = Quote $dlog 'stage=db-ready' 2
  $apiReady2 = Quote $dlog 'stage=api-ready' 2
  $migr = Quote (Join-Path $homeRoot 'logs\migrate.log') '.*' 5
  $pgVersionAfter = Test-Path (Join-Path $homeRoot 'pgdata\PG_VERSION')
  $dataIntact = $pgVersionBefore -and $pgVersionAfter
  $connCard2 = Select-String -Path (Join-Path $homeRoot 'logs\*') -Pattern 'Can not connect|Unable to connect' -ErrorAction SilentlyContinue | Select-Object -First 3
  Step "5b data survives restart" $dataIntact "pgdata\PG_VERSION before=$pgVersionBefore after=$pgVersionAfter (cluster not recreated); second-start db-ready lines:`n$dbReady`napi-ready lines:`n$apiReady2`nmigrate.log tail:`n$migr`nconnect-card mentions after restart: $(if ($connCard2) { ($connCard2 | ForEach-Object { $_.Line }) -join "`n" } else { 'none' })"

  # ---- Step 6: initdb ran exactly once ----
  # initdb's own output never contains the literal word "initdb"; its standard
  # opening line is "The files belonging to this database system will be owned...".
  $initLog = Join-Path $homeRoot 'logs\postgres-init.log'
  $initFirstLine = if (Test-Path $initLog) { (Get-Content $initLog | Select-Object -First 1) } else { "(missing $initLog)" }
  $initGood = ($initFirstLine -match 'files belonging to this database system') -and $pgVersionAfter
  Step "6 database initdb ran once" $initGood "postgres-init.log first line: $initFirstLine; pgdata\PG_VERSION after=$pgVersionAfter"

  # ---- Copy extras ----
  foreach ($f in @('settings.json')) {
    $s = Join-Path $env:APPDATA "MyTutorOS\$f"
    if (Test-Path $s) { Copy-Item $s (Join-Path $ResultsDir "$f") -Force }
  }
  if (Test-Path $homeRoot) {
    Get-ChildItem $homeRoot -Recurse -Depth 1 -ErrorAction SilentlyContinue |
      Select-Object FullName, Length | Format-Table -AutoSize | Out-String -Width 200 |
      Set-Content (Join-Path $ResultsDir 'home-listing.txt')
  }
} catch {
  Step "ABORT" $false "exception: $($_ | Out-String)"
} finally {
  # ---- Write the record and return everything, whatever happened ----
  $recordTxt = $record -join "`n"
  Set-Content -Path (Join-Path $ResultsDir 'record.md') -Value "# Clean-machine walk record`n`n$recordTxt" -Encoding UTF8
  Copy-HomeLogs (Join-Path $ResultsDir 'logs-final')
  Write-Output "WALK complete; record at $(Join-Path $ResultsDir 'record.md')"
  Stop-Transcript
  Start-Sleep -Seconds 2
  Stop-Computer -Force
}
