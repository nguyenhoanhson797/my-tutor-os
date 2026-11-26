# One command for the whole local My Tutor OS stack (see README.md, "Run everything with one command").
#   pwsh monolith/runtime/mtos.ps1 start    start whatever is not running, wait until ready, open the browser
#   pwsh monolith/runtime/mtos.ps1 restart  reload ONLY the API and worker on current code (Docker and web untouched)
#   pwsh monolith/runtime/mtos.ps1 status   show what is up and which platform.env names are missing (reads ports only)
#   pwsh monolith/runtime/mtos.ps1 stop     stop this repo's web/API/worker and its Compose project
#   pwsh monolith/runtime/mtos.ps1 check-pr <number> [-ExpectSha <sha>] [-PytestPath <path>] [-Postgres] [-Comment]
#                                           pre-merge check of one PR in a throwaway worktree (check-pr.ps1)
# Never prints values from platform.env, only variable names.
param(
    [Parameter(Position = 0)][ValidateSet('start', 'restart', 'status', 'stop', 'check-pr')][string]$Action = 'start',
    [Parameter()][switch]$NoBrowser,
    [Parameter(Position = 1)][int]$Number,
    [Parameter()][string]$ExpectSha,
    [Parameter()][string]$PytestPath,
    [Parameter()][switch]$Postgres,
    [Parameter()][switch]$Comment
)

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
# The API is identified by its command, never by "some python under the repo".
function Get-Api { Get-RepoProcess 'python.exe' '*uvicorn*mytutoros.app.platform_agent*' }

# The newest commit time on this checkout, in epoch seconds; $null when git cannot say.
function Get-CommitEpoch {
    try {
        $out = & git -C $repo log -1 --format=%ct 2>$null
        if ($LASTEXITCODE -eq 0 -and "$out" -match '^\d+$') { [long]"$out" } else { $null }
    }
    catch { $null }
}

# True once /api/v1/agent/status answers below 500. A 401 means the app is up and
# asking for a sign-in, which is a perfectly good sign of life.
function Wait-AgentStatus([int]$Seconds) {
    $end = (Get-Date).AddSeconds($Seconds)
    $code = $null
    while ((Get-Date) -lt $end) {
        try {
            $r = Invoke-WebRequest -UseBasicParsing -Uri "http://127.0.0.1:$api/api/v1/agent/status" -SkipHttpErrorCheck -TimeoutSec 3
            $code = $r.StatusCode
            if ($code -lt 500) { return $code }
        }
        catch { }
        Start-Sleep 2
    }
    $code
}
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
    # -PassThru: the caller keeps the child so it can tell "still starting" from "already dead".
    Start-Process pwsh -ArgumentList '-NoProfile', '-File', (Join-Path $rt $Script) -WindowStyle Hidden `
        -RedirectStandardOutput (Join-Path $logs "$LogName.log") -RedirectStandardError (Join-Path $logs "$LogName.err") -PassThru
}

# The last lines of one log file, indented under the message that points at it. A failed
# start says why in here (a ConfigError, a missing module, a bound port); the user should not
# have to find the file.
function Show-LogTail([string]$Name, [int]$Lines = 12) {
    $file = Join-Path $logs $Name
    if (-not (Test-Path -LiteralPath $file)) { return }
    Get-Content -LiteralPath $file -Tail $Lines | ForEach-Object { Write-Host "    $_" -ForegroundColor DarkGray }
}

# Wait for OUR API, not for "something on port $api": Get-Api matches this repo's command
# line, so a stray uvicorn from another checkout is never reported as ours. A child that
# exits ends the wait at once, with its own last log lines, instead of after the full timeout.
function Wait-Api([int]$Seconds, $Child) {
    $end = (Get-Date).AddSeconds($Seconds)
    while ((Get-Date) -lt $end) {
        if ($Child -and $Child.HasExited) {
            Write-Host "  ! the API process exited (code $($Child.ExitCode)) before it listened on port $api. Last lines of $(Join-Path $logs 'mtos-api.err'):" -ForegroundColor Red
            Show-LogTail 'mtos-api.err'
            return $false
        }
        if ((Get-Api) -and (Test-Port $api)) { return $true }
        Start-Sleep 1
    }
    Write-Host "  ! the API did not come up on port $api in $Seconds s. Logs: $logs" -ForegroundColor Red
    Show-LogTail 'mtos-api.err'
    $false
}

# `stop` kills the web dev server hard, so scripts/dev.mjs never gets to put back the
# tracked files Next rewrites for its own dist directory (.next-platform-dev): next-env.d.ts
# and tsconfig.json. Restore them from git when they carry that dist directory; a file
# without it holds someone's own edit and is left alone.
function Restore-NextGeneratedFiles {
    $webDir = Join-Path $app 'web'
    foreach ($name in 'next-env.d.ts', 'tsconfig.json') {
        $file = Join-Path $webDir $name
        if (-not (Test-Path -LiteralPath $file)) { continue }
        if (-not (Select-String -LiteralPath $file -Pattern '\.next-platform-dev' -Quiet)) { continue }
        git -C $webDir checkout -- $name 2>$null
        if ($LASTEXITCODE -eq 0) { Write-Host "  Web: restored $name" }
    }
}

if ($Action -eq 'check-pr') {
    # The check runs in its own throwaway worktree. It never starts or stops the API, worker or web.
    if (-not $Number) { Write-Host '  usage: mtos.ps1 check-pr <PR number> [-ExpectSha <sha>] [-PytestPath <path>] [-Postgres] [-Comment]' -ForegroundColor Red; exit 2 }
    $checkArgs = @{ Number = $Number }
    if ($ExpectSha) { $checkArgs.ExpectSha = $ExpectSha }
    if ($PytestPath) { $checkArgs.PytestPath = $PytestPath }
    if ($Postgres) { $checkArgs.Postgres = $true }
    if ($Comment) { $checkArgs.Comment = $true }
    & (Join-Path $rt 'check-pr.ps1') @checkArgs
    exit $LASTEXITCODE
}
if ($Action -eq 'status') { Show-Status; return }

if ($Action -eq 'stop') {
    Write-Host 'Stopping this repo''s web, API and worker...'
    # Only the three process shapes this script starts. Anything else under the
    # repo (tests, one-off scripts, another bot's dev server) is left alone.
    $targets = @(
        @('API', (Get-Api)),
        @('Worker', (Get-Worker)),
        @('Web', (Get-RepoProcess 'node.exe' '*53000*'))
    )
    foreach ($target in $targets) {
        $procs = @($target[1] | Where-Object { $_ })
        foreach ($p in $procs) { Stop-Process -Id $p.ProcessId -Force -ErrorAction SilentlyContinue }
        if ($procs.Count) { Write-Host "  $($target[0]): stopped $($procs.Count)" }
        else { Write-Host "  $($target[0]): not running" -ForegroundColor DarkGray }
    }
    Restore-NextGeneratedFiles
    Write-Host 'Stopping this repo''s Compose project (data volumes are kept)...'
    & (Join-Path $rt 'Invoke-Compose.ps1') stop
    Write-Host 'Done. Docker Desktop and WSL are left running.'
    return
}

if ($Action -eq 'restart') {
    if (-not (Test-Path -LiteralPath (Join-Path $rt 'platform.env'))) {
        Write-Host '  ! monolith/runtime/platform.env is missing. Run start once to set it up.' -ForegroundColor Red
        return
    }
    # API and worker only: Docker, Postgres, Redis, Mailpit and the web dev server
    # keep running. This is the command to use after a pull of backend code.
    Write-Host 'Restarting this repo''s API and worker only (Docker and web are left alone)...'
    $stopped = 0
    foreach ($pair in @(@('API', (Get-Api)), @('worker', (Get-Worker)))) {
        foreach ($p in @($pair[1] | Where-Object { $_ })) {
            Stop-Process -Id $p.ProcessId -Force -ErrorAction SilentlyContinue
            $stopped++
        }
    }
    Write-Host "  stopped $stopped process(es)"
    $end = (Get-Date).AddSeconds(20)
    while ((Test-Port $api) -and (Get-Date) -lt $end) { Start-Sleep 1 }
    if (Test-Port $api) {
        Write-Host "  ! port $api is still held after the stop. Nothing was restarted; find the holder and run restart again." -ForegroundColor Red
        return
    }

    New-Item -ItemType Directory -Force -Path $logs | Out-Null
    $apiChild = Start-Hidden 'Start-PlatformApi.ps1' 'mtos-api'
    $apiOk = Wait-Api 90 $apiChild

    # The status check comes before the worker. Starting the worker first means a failed
    # restart leaves it retrying against a stack with no API, which is work nobody asked for.
    $code = $null
    if ($apiOk) { $code = Wait-AgentStatus 45 }
    if (-not $apiOk -or -not $code -or $code -ge 500) {
        Write-Host "  ! the new API did not answer /api/v1/agent/status (code: $(if ($code) { $code } else { 'none' })). The worker was NOT started. Logs: $logs" -ForegroundColor Red
        return
    }

    Start-Hidden 'Start-PlatformWorker.ps1' 'mtos-worker' | Out-Null
    $workerOk = $false
    $end = (Get-Date).AddSeconds(20)
    do { Start-Sleep 2; $workerOk = [bool](Get-Worker) } while (-not $workerOk -and (Get-Date) -lt $end)

    if ($workerOk) { Write-Host '  worker: running' -ForegroundColor Green }
    else { Write-Host "  ! worker did not come up. Logs: $logs" -ForegroundColor Red }
    Write-Host "  API answered /api/v1/agent/status: $code (401 means up and asking for a sign-in)" -ForegroundColor Green
    Write-Host '  Docker, Postgres, Redis, Mailpit and the web dev server were not touched.'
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

# start leaves running processes alone, so it cannot pick up new code. Say so when
# an API or worker that predates the newest commit is still holding the old code.
$commitEpoch = Get-CommitEpoch
if ($commitEpoch) {
    $commitTime = [DateTimeOffset]::FromUnixTimeSeconds($commitEpoch).UtcDateTime
    foreach ($pair in @(@('API', (Get-Api)), @('worker', (Get-Worker)))) {
        $procs = @($pair[1] | Where-Object { $_ })
        if (-not $procs.Count) { continue }
        $oldest = ($procs | Sort-Object { $_.CreationDate } | Select-Object -First 1).CreationDate
        if ($oldest -and ([datetime]$oldest).ToUniversalTime() -lt $commitTime) {
            Write-Host ("  ! {0} already running since {1:HH:mm} - use mtos restart to load new code" -f $pair[0], [datetime]$oldest) -ForegroundColor Yellow
        }
    }
}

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
$apiChild = $null
if (Test-Port $api) {
    # A listener is not proof: another checkout's uvicorn, or any process, can hold the port.
    if (-not (Get-Api)) {
        Write-Host "  ! port $api is held by a process that is not this repo's API. Nothing was started; stop that process, then run start again." -ForegroundColor Red
        return
    }
}
else {
    $apiChild = Start-Hidden 'Start-PlatformApi.ps1' 'mtos-api'
}
$apiOk = Wait-Api 90 $apiChild

Write-Host '5/6 Worker (with the agent gateway)...'
if (-not $apiOk) {
    Write-Host '  ! the API is not up, so the worker was not started (it would only retry against nothing).' -ForegroundColor Yellow
}
elseif (-not (Get-Worker)) { Start-Hidden 'Start-PlatformWorker.ps1' 'mtos-worker' | Out-Null; Start-Sleep 8 }

Write-Host '6/6 Web (webpack dev server; the first start compiles, ~1 min)...'
if (-not (Test-Port $web)) { Start-Hidden 'Start-PlatformWeb.ps1' 'mtos-web' | Out-Null }
$webOk = Wait-Port $web 150 'Web'

Show-Status
if ($apiOk -and $webOk -and -not $NoBrowser) { Start-Process "http://127.0.0.1:$web" }
