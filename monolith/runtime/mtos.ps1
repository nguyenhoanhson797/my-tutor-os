# One command for the whole local My Tutor OS stack (see README.md, "Run everything with one command").
#   pwsh monolith/runtime/mtos.ps1 start    start whatever is not running, wait until ready, open the browser
#   pwsh monolith/runtime/mtos.ps1 status   show what is up and which platform.env names are missing (reads ports only)
#   pwsh monolith/runtime/mtos.ps1 stop     stop this repo's web/API/worker and its Compose project
# Never prints values from platform.env, only variable names.
param([ValidateSet('start', 'status', 'stop')][string]$Action = 'start', [switch]$NoBrowser)

$ErrorActionPreference = 'Continue'
$rt = $PSScriptRoot
$repo = (Resolve-Path -LiteralPath (Join-Path $rt '..')).Path
$app = Join-Path $repo 'application'
$logs = Join-Path $rt 'logs'
$web = 53000; $api = 58000; $mail = 58025; $pg = 55432; $redis = 56379

# Agent settings the worker/API need, and the observability names we check for.
$requiredEnv = @('PLATFORM_AGENT_ENABLED', 'PLATFORM_AGENT_KEY_ENCRYPTION_KEY')
$optionalEnv = @('LANGFUSE_ENABLED', 'LANGFUSE_PUBLIC_KEY', 'LANGFUSE_SECRET_KEY', 'LANGFUSE_HOST')

function Test-Port([int]$Port) {
    try { $c = [Net.Sockets.TcpClient]::new(); $t = $c.ConnectAsync('127.0.0.1', $Port); $ok = $t.Wait(600) -and $c.Connected; $c.Dispose(); $ok } catch { $false }
}
function Wait-Port([int]$Port, [int]$Seconds, [string]$Name) {
    $end = (Get-Date).AddSeconds($Seconds)
    while ((Get-Date) -lt $end) { if (Test-Port $Port) { return $true }; Start-Sleep 2 }
    Write-Host "  ! $Name did not come up on port $Port in $Seconds s. Logs: $logs" -ForegroundColor Red
    $false
}
# Processes that belong to THIS repo only: the command line or executable lives under $repo.
function Get-RepoProcess([string]$Name, [string]$CommandLike = '*') {
    Get-CimInstance Win32_Process -Filter "Name='$Name'" | Where-Object {
        ($_.CommandLine -like "*$repo*" -or $_.ExecutablePath -like "$repo*") -and $_.CommandLine -like $CommandLike
    }
}
function Get-Worker { Get-RepoProcess 'python.exe' '*Run-PlatformWorker.py*' }
# Names with a non-empty value in platform.env. Values are never kept or printed.
function Get-EnvNames {
    $names = @{}
    $file = Join-Path $rt 'platform.env'
    if (Test-Path -LiteralPath $file) {
        foreach ($l in [IO.File]::ReadAllLines($file)) { if ($l -match '^([A-Z0-9_]+)=(.+)$') { $names[$Matches[1]] = $true } }
    }
    $names
}
function Show-Status {
    $rows = @(
        @('Web (browser)', $web, (Test-Port $web)),
        @('API', $api, (Test-Port $api)),
        @('Worker (agent jobs)', 0, [bool](Get-Worker)),
        @('Postgres', $pg, (Test-Port $pg)),
        @('Redis', $redis, (Test-Port $redis)),
        @('Mailpit (emails)', $mail, (Test-Port $mail))
    )
    Write-Host ''
    foreach ($r in $rows) {
        $mark = if ($r[2]) { 'UP  ' } else { 'DOWN' }; $color = if ($r[2]) { 'Green' } else { 'Red' }
        $port = if ($r[1]) { ":$($r[1])" } else { '' }
        Write-Host ("  {0}  {1,-20}{2}" -f $mark, $r[0], $port) -ForegroundColor $color
    }
    $e = Get-EnvNames
    Write-Host ''
    foreach ($n in ($requiredEnv + $optionalEnv)) {
        if ($e[$n]) { Write-Host "  env ok       $n" -ForegroundColor DarkGray }
        else { Write-Host "  env MISSING  $n  (add it to $(Join-Path $rt 'platform.env'))" -ForegroundColor Yellow }
    }
    Write-Host ''
    Write-Host "  App:     http://127.0.0.1:$web"
    Write-Host "  Agent:   http://127.0.0.1:$web/settings/agent   (save the provider key here)"
    Write-Host "  Emails:  http://127.0.0.1:$mail"
    Write-Host "  Logs:    $logs"
    Write-Host ''
}
function Start-Hidden([string]$Script, [string]$LogName) {
    Start-Process pwsh -ArgumentList '-NoProfile', '-File', (Join-Path $rt $Script) -WindowStyle Hidden `
        -RedirectStandardOutput (Join-Path $logs "$LogName.log") -RedirectStandardError (Join-Path $logs "$LogName.err")
}

if ($Action -eq 'status') { Show-Status; return }

if ($Action -eq 'stop') {
    Write-Host 'Stopping this repo''s web, API and worker...'
    # Only the three process shapes this script starts. Anything else under the
    # repo (tests, one-off scripts, another bot's dev server) is left alone.
    $targets = @(
        @('API', (Get-RepoProcess 'python.exe' '*uvicorn*mytutoros.app.platform_agent*')),
        @('Worker', (Get-RepoProcess 'python.exe' '*Run-PlatformWorker.py*')),
        @('Web', (Get-RepoProcess 'node.exe' '*53000*'))
    )
    foreach ($target in $targets) {
        $procs = @($target[1] | Where-Object { $_ })
        foreach ($p in $procs) { Stop-Process -Id $p.ProcessId -Force -ErrorAction SilentlyContinue }
        if ($procs.Count) { Write-Host "  $($target[0]): stopped $($procs.Count)" }
        else { Write-Host "  $($target[0]): not running" -ForegroundColor DarkGray }
    }
    Write-Host 'Stopping this repo''s Compose project (data volumes are kept)...'
    & (Join-Path $rt 'Invoke-Compose.ps1') stop
    Write-Host 'Done. Docker Desktop and WSL are left running.'
    return
}

# ---- start ----
$envNames = Get-EnvNames
if (-not (Test-Path -LiteralPath (Join-Path $rt 'platform.env'))) {
    Write-Host '  ! monolith/runtime/platform.env is missing. Run Initialize-LocalEnvironment.ps1 and Initialize-PlatformEnvironment.ps1 first (see README.md).' -ForegroundColor Red
    return
}
$missing = @($requiredEnv | Where-Object { -not $envNames[$_] })
if ($missing.Count) {
    Write-Host "  ! platform.env is missing: $($missing -join ', ') (names only; add them, then run start again)." -ForegroundColor Red
    return
}
foreach ($n in ($optionalEnv | Where-Object { -not $envNames[$_] })) { Write-Host "  note: $n is not set in platform.env (Langfuse tracing may be off)" -ForegroundColor Yellow }
New-Item -ItemType Directory -Force -Path $logs | Out-Null

Write-Host '1/6 Docker...'
docker info *> $null
if ($LASTEXITCODE -ne 0) {
    $desktop = 'C:\Program Files\Docker\Docker\Docker Desktop.exe'
    if (Test-Path -LiteralPath $desktop) { Start-Process $desktop }
    $end = (Get-Date).AddSeconds(150)
    do { Start-Sleep 5; docker info *> $null } while ($LASTEXITCODE -ne 0 -and (Get-Date) -lt $end)
    if ($LASTEXITCODE -ne 0) { Write-Host '  ! Docker did not start. Open Docker Desktop and run this again.' -ForegroundColor Red; return }
}

Write-Host '2/6 Database, Redis, Mailpit...'
& (Join-Path $rt 'Invoke-Compose.ps1') up -d --wait --wait-timeout 300 postgres redis mailpit 2>&1 | Select-Object -Last 3
if ($LASTEXITCODE -ne 0) {
    Write-Host "  ! Docker Compose could not bring up postgres, redis and mailpit (compose exit $LASTEXITCODE). Nothing else was started." -ForegroundColor Red
    Write-Host "    Read the output above, then run: pwsh $PSCommandPath status" -ForegroundColor Red
    return
}

Write-Host '3/6 Database migrations...'
$migrated = $true
$migrateExit = 0
Push-Location $app
try {
    . (Join-Path $rt 'Import-PlatformEnvironment.ps1')
    & (Join-Path $app '.venv/Scripts/python.exe') -m alembic -c alembic.ini upgrade head 2>&1 | Select-Object -Last 2
    if ($LASTEXITCODE -ne 0) { $migrated = $false; $migrateExit = $LASTEXITCODE }
}
finally { Pop-Location }
if (-not $migrated) {
    Write-Host "  ! Database migrations failed (alembic exit $migrateExit). The API and web were NOT started, because they would run against an old schema." -ForegroundColor Red
    Write-Host '    Fix the migration, then run start again. The data volumes are untouched.' -ForegroundColor Red
    return
}

Write-Host '4/6 API...'
if (-not (Test-Port $api)) { Start-Hidden 'Start-PlatformApi.ps1' 'mtos-api' }
$apiOk = Wait-Port $api 90 'API'

Write-Host '5/6 Worker (with the agent gateway)...'
if (-not (Get-Worker)) { Start-Hidden 'Start-PlatformWorker.ps1' 'mtos-worker'; Start-Sleep 8 }

Write-Host '6/6 Web (webpack dev server; the first start compiles, ~1 min)...'
if (-not (Test-Port $web)) { Start-Hidden 'Start-PlatformWeb.ps1' 'mtos-web' }
$webOk = Wait-Port $web 150 'Web'

Show-Status
if ($apiOk -and $webOk -and -not $NoBrowser) { Start-Process "http://127.0.0.1:$web" }
