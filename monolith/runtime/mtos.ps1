# One command for the whole local My Tutor OS stack (see README.md, "Run everything with one command").
#   pwsh monolith/runtime/mtos.ps1 start    start whatever is not running, wait until ready, open the browser
#   pwsh monolith/runtime/mtos.ps1 restart  reload ONLY the API and worker on current code (Docker and web untouched)
#   pwsh monolith/runtime/mtos.ps1 status   show what is up and which platform.env names are missing (reads ports only)
#   pwsh monolith/runtime/mtos.ps1 stop     stop this repo's web/API/worker and its Compose project
#   pwsh monolith/runtime/mtos.ps1 reset -DeleteLocalData   delete this stack's local data volumes, then start empty
#   pwsh monolith/runtime/mtos.ps1 check-pr <number> [-Tier fast|full] [-ExpectSha <sha>] [-PytestPath <path>] [-Postgres] [-Comment]
#                                           pre-merge check of one PR in a throwaway worktree (check-pr.ps1)
# Never prints values from platform.env, only variable names.
param(
    [Parameter(Position = 0)][ValidateSet('start', 'restart', 'status', 'stop', 'reset', 'check-pr')][string]$Action = 'start',
    [Parameter()][switch]$NoBrowser,
    [Parameter(Position = 1)][int]$Number,
    [Parameter()][string]$ExpectSha,
    [Parameter()][string]$PytestPath,
    [Parameter()][ValidateSet('auto', 'fast', 'full')][string]$Tier = 'auto',
    [Parameter()][switch]$Postgres,
    [Parameter()][switch]$Comment,
    [Parameter()][switch]$DeleteLocalData
)

$ErrorActionPreference = 'Continue'
$rt = $PSScriptRoot
$repo = (Resolve-Path -LiteralPath (Join-Path $rt '..')).Path
$app = Join-Path $repo 'application'
# The interpreter the migration step runs. A test points this at a stub command; start always
# uses the application venv.
$python = Join-Path $app '.venv/Scripts/python.exe'
$logs = Join-Path $rt 'logs'
$state = Join-Path $rt 'state'
$portStatePath = Join-Path $state 'ports.json'

# The ports everything was written against (compose .env, platform.env, this script). Each is
# used when it can really be bound; when Windows excludes it, Resolve-StackPorts picks a fallback
# for this run and state/ports.json remembers it. Plain variables so the rest of the script reads
# the same names it always did; they are replaced with the effective ports below.
$web = 53000; $api = 58000; $mail = 58025; $mailSmtp = 51025; $pg = 55432; $redis = 56379
$minio = 59300; $minioConsole = 59301
$configuredPorts = [ordered]@{ pg = 55432; redis = 56379; mail = 58025; mailSmtp = 51025; api = 58000; web = 53000; minio = 59300; minioConsole = 59301 }
# Running ports of the desktop app (desktop/src/config.js). A fallback never lands on one.
$desktopPorts = @(47010, 47011, 47432, 47025, 47026)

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

# ---- host ports ----
# Windows can exclude TCP ranges for itself (Hyper-V and WSL reserve them, sometimes right after a
# reboot). A bind inside one fails with "An attempt was made to access a socket in a way forbidden
# by its access permissions", which is not "port in use", so the table cannot be trusted alone:
# every candidate is proven with a real loopback bind. A port this stack already holds counts too,
# so "start" on a running stack keeps its ports instead of moving them.
function Get-ExcludedRanges {
    $ranges = @()
    foreach ($line in @(& netsh int ipv4 show excludedportrange protocol=tcp 2>$null)) {
        if ("$line" -match '^\s*(\d{2,5})\s+(\d{2,5})\s*\*?\s*$') {
            $ranges += , @([int]$Matches[1], [int]$Matches[2])
        }
    }
    , $ranges
}
function Test-PortExcluded([int]$Port, $Ranges) {
    foreach ($r in $Ranges) { if ($Port -ge $r[0] -and $Port -le $r[1]) { return $true } }
    $false
}
function Test-PortBindable([int]$Port) {
    try {
        $listener = [Net.Sockets.TcpListener]::new([Net.IPAddress]::Loopback, $Port)
        $listener.Start(); $listener.Stop(); $true
    }
    catch { $false }
}
# Names of this Compose project's running containers, one docker call per run. A port held by our
# own Postgres is ours; a port held by anything else is a squatter and gets a fallback.
function Get-ComposeProjectName {
    if (-not $script:composeProject) {
        $script:composeProject = 'my-tutor-os-local'
        $file = Join-Path $rt 'compose.yaml'
        if (Test-Path -LiteralPath $file) {
            foreach ($line in [IO.File]::ReadAllLines($file)) { if ($line -match '^name:\s*(\S+)\s*$') { $script:composeProject = $Matches[1] } }
        }
    }
    $script:composeProject
}
function Get-ComposeContainers {
    if ($null -eq $script:composeContainers) {
        try { $script:composeContainers = @(& docker ps --format '{{.Names}}' 2>$null) } catch { $script:composeContainers = @() }
    }
    $script:composeContainers
}
# True when this stack's own process/container already listens on the port.
function Test-PortOurs([string]$Kind, [int]$Port) {
    switch ($Kind) {
        'api' { return [bool](Get-Api) -and (Test-Port $Port) }
        'web' { return [bool](Get-RepoProcess 'node.exe' "*$Port*") -and (Test-Port $Port) }
        default { return ((Get-ComposeContainers) -contains "$(Get-ComposeProjectName)-$Kind-1") -and (Test-Port $Port) }
    }
}
function Test-PortUsable([string]$Kind, [int]$Port, $Ranges) {
    if (Test-PortOurs $Kind $Port) { return $true }
    if (Test-PortExcluded $Port $Ranges) { return $false }
    Test-PortBindable $Port
}
function Get-PortCaveat([string]$Kind, [int]$Port, $Ranges) {
    if (Test-PortExcluded $Port $Ranges) {
        foreach ($r in $Ranges) { if ($Port -ge $r[0] -and $Port -le $r[1]) { return "in Windows excluded range $($r[0])-$($r[1])" } }
        return 'in a Windows excluded range'
    }
    if (Test-PortOurs $Kind $Port) { return 'held by this stack' }
    'held by another process'
}
# The port a service gets: the configured port when it is usable, else the port the last run chose,
# else the next bindable port above the configured one that is outside every excluded range, outside
# every port already chosen in this run, and never one the desktop app uses.
function Resolve-Port([string]$Kind, [string]$Key, [int]$Configured, [int]$Previous, $Ranges, [int[]]$Never) {
    $candidates = @($Configured)
    if ($Previous -gt 0 -and $Previous -ne $Configured) { $candidates += $Previous }
    foreach ($candidate in $candidates) {
        if ($script:chosenPorts -contains $candidate) { continue }
        if (Test-PortUsable $Kind $candidate $Ranges) {
            $source = if ($candidate -eq $Configured) { 'configured' } else { 'fallback' }
            $caveat = if ($source -eq 'fallback') { Get-PortCaveat $Kind $Configured $Ranges } else { '' }
            return [pscustomobject]@{ Key = $Key; Kind = $Kind; Port = $candidate; Configured = $Configured; Source = $source; Note = $caveat }
        }
    }
    # Upward first (a fallback stays near the number everyone knows), then downward. Windows can
    # exclude a band several hundred ports wide, so the window has to beat the widest band.
    foreach ($step in @(1, -1)) {
        for ($offset = 1; $offset -le 4000; $offset++) {
            $candidate = $Configured + ($step * $offset)
            if ($candidate -lt 1024 -or $candidate -gt 65535) { break }
            if (Test-PortExcluded $candidate $Ranges) { continue }
            if ($script:chosenPorts -contains $candidate) { continue }
            if ($Never -contains $candidate) { continue }
            if (-not (Test-PortBindable $candidate)) { continue }
            return [pscustomobject]@{ Key = $Key; Kind = $Kind; Port = $candidate; Configured = $Configured; Source = 'fallback'; Note = (Get-PortCaveat $Kind $Configured $Ranges) }
        }
    }
    throw "no bindable port for $Key near $Configured"
}
function Resolve-StackPorts($Configured) {
    $ranges = Get-ExcludedRanges
    $script:chosenPorts = @()
    $previous = Get-PortState
    $never = @($Configured.Values) + $desktopPorts
    $choices = [ordered]@{}
    foreach ($item in @(
            @('postgres', 'pg'), @('redis', 'redis'), @('mailpit', 'mail'),
            @('mailpit', 'mailSmtp'), @('api', 'api'), @('web', 'web'),
            @('minio', 'minio'), @('minio', 'minioConsole')
        )) {
        $choice = Resolve-Port $item[0] $item[1] $Configured[$item[1]] ([int]$previous[$item[1]]) $ranges $never
        $script:chosenPorts += $choice.Port
        $choices[$item[1]] = $choice
    }
    $choices
}
# The chosen fallbacks of the last run, so a reboot does not move the stack again until the
# configured port is free.
function Get-PortState {
    $previous = @{}
    if (Test-Path -LiteralPath $portStatePath) {
        try {
            foreach ($property in (Get-Content -LiteralPath $portStatePath -Raw | ConvertFrom-Json).PSObject.Properties) {
                if ("$($property.Value)" -match '^\d+$') { $previous[$property.Name] = [int]$property.Value }
            }
        }
        catch { }
    }
    $previous
}
function Save-PortState($Choices) {
    New-Item -ItemType Directory -Force -Path $state | Out-Null
    $map = [ordered]@{}
    foreach ($choice in $Choices.Values) { $map[$choice.Key] = $choice.Port }
    ($map | ConvertTo-Json) | Set-Content -LiteralPath $portStatePath -Encoding utf8NoBOM
}
# Hand the chosen ports to compose (host mapping), to the API/web children (bind ports) and to the
# environment loader (PLATFORM_DATABASE_URL / PLATFORM_REDIS_URL / PLATFORM_S3_ENDPOINT_URL port).
# No platform.env value is printed, and platform.env itself is never edited.
function Set-PortEnvironment($Choices) {
    $env:POSTGRES_PORT = "$($Choices.pg.Port)"
    $env:REDIS_PORT = "$($Choices.redis.Port)"
    $env:MAIL_HTTP_PORT = "$($Choices.mail.Port)"
    $env:MAIL_SMTP_PORT = "$($Choices.mailSmtp.Port)"
    $env:MINIO_PORT = "$($Choices.minio.Port)"
    $env:MINIO_CONSOLE_PORT = "$($Choices.minioConsole.Port)"
    $env:MTOS_DATABASE_PORT = "$($Choices.pg.Port)"
    $env:MTOS_REDIS_PORT = "$($Choices.redis.Port)"
    $env:MTOS_WEB_PORT = "$($Choices.web.Port)"
    # The API reads its object-store endpoint from platform.env; the loader rewrites only its
    # port, so a fallback keeps the URL the owner wrote and never edits the file.
    $env:MTOS_S3_PORT = "$($Choices.minio.Port)"
}
# The configured port from compose .env (numbers only), so an owner who moved Postgres with
# POSTGRES_PORT keeps that as the first choice.
function Get-DotEnvPort([string]$Name, [int]$Default) {
    $file = Join-Path $rt '.env'
    if (-not (Test-Path -LiteralPath $file)) { return $Default }
    foreach ($line in [IO.File]::ReadAllLines($file)) {
        if ($line -match "^$Name=(\d+)\s*$") { return [int]$Matches[1] }
    }
    $Default
}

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
    # Read the resolved port map, not the loose variables: the status action returns before the
    # MinIO variable used to be assigned, so it printed the configured 59300 while ports.json
    # and the container were on 59575. Every container-backed row now reads the same map that
    # Save-PortState wrote and the compose mapping uses.
    $rows = @(
        @('Web (browser)', $script:portChoices.web.Port, (Test-Port $script:portChoices.web.Port)),
        @('API', $script:portChoices.api.Port, (Test-Port $script:portChoices.api.Port)),
        @('Worker (agent jobs)', 0, [bool](Get-Worker)),
        @('Postgres', $script:portChoices.pg.Port, (Test-Port $script:portChoices.pg.Port)),
        @('Redis', $script:portChoices.redis.Port, (Test-Port $script:portChoices.redis.Port)),
        @('Mailpit (emails)', $script:portChoices.mail.Port, (Test-Port $script:portChoices.mail.Port))
    )
    $names = Get-EnvNames
    if ($names['PLATFORM_S3_ENDPOINT_URL']) {
        $rows += , @('MinIO (uploads)', $script:portChoices.minio.Port, (Test-Port $script:portChoices.minio.Port))
    }
    if ($names['PLATFORM_CLAMAV_HOST']) {
        $rows += , @('ClamAV (scans)', 0, [bool]((Get-ComposeContainers) -contains "$(Get-ComposeProjectName)-clamav-1"))
    }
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
    # Host ports actually chosen, and why one moved. The owner needs this after a reboot: Windows
    # can exclude a range and the stack comes back on a fallback without anyone editing a file.
    Write-Host ''
    Write-Host '  Ports (host:port, source):'
    foreach ($choice in $script:portChoices.Values) {
        $name = if ($choice.Key -eq 'mailSmtp') { 'mail smtp' } elseif ($choice.Key -eq 'mail') { 'mail http' } elseif ($choice.Key -eq 'minioConsole') { 'minio ui' } else { $choice.Key }
        if ($choice.Source -eq 'configured') {
            Write-Host ("    {0,-11} 127.0.0.1:{1,-6} configured" -f $name, $choice.Port) -ForegroundColor DarkGray
        }
        else {
            Write-Host ("    {0,-11} 127.0.0.1:{1,-6} fallback ({2} {3})" -f $name, $choice.Port, $choice.Configured, $choice.Note) -ForegroundColor Yellow
        }
    }
    if ($pg -ne $script:configuredPorts.pg) {
        Write-Host "  note: platform.env still names database port $($script:configuredPorts.pg); mtos gives the API, worker and migrations $pg for the processes it starts." -ForegroundColor Yellow
    }
    Write-Host ''
}
function Start-Hidden([string]$Script, [string]$LogName, [string[]]$ScriptArguments = @()) {
    # -PassThru: the caller keeps the child so it can tell "still starting" from "already dead".
    $arguments = @('-NoProfile', '-File', (Join-Path $rt $Script)) + $ScriptArguments
    Start-Process pwsh -ArgumentList $arguments -WindowStyle Hidden `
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

# Wait for this repo's worker (Get-Worker matches its command line, so another checkout's
# worker is not ours). True when it is running, including one that was already up.
function Wait-Worker([int]$Seconds) {
    $end = (Get-Date).AddSeconds($Seconds)
    while (-not (Get-Worker) -and (Get-Date) -lt $end) { Start-Sleep 2 }
    [bool](Get-Worker)
}

# A step failed: the command ends with a non-zero exit and the step is named on the last line,
# so `mtos start` can never print a failure and still report success.
function Stop-MtosFailure([string]$Step, [string]$Detail) {
    if ($Detail) { Write-Host "  ! $Detail" -ForegroundColor Red }
    Write-Host "  ! FAILED at $Step. Exit code 1." -ForegroundColor Red
    exit 1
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

# Stops this repo's web dev server, API and worker. Only the process shapes this script starts are
# stopped; anything else under the repo (tests, one-off scripts, another bot's dev server) is left alone.
function Stop-RepoServices {
    Write-Host 'Stopping this repo''s web, API and worker...'
    $targets = @(
        @('API', (Get-Api)),
        @('Worker', (Get-Worker)),
        @('Web', (Get-RepoProcess 'node.exe' "*$web*"))
    )
    foreach ($target in $targets) {
        $procs = @($target[1] | Where-Object { $_ })
        foreach ($p in $procs) { Stop-Process -Id $p.ProcessId -Force -ErrorAction SilentlyContinue }
        if ($procs.Count) { Write-Host "  $($target[0]): stopped $($procs.Count)" }
        else { Write-Host "  $($target[0]): not running" -ForegroundColor DarkGray }
    }
    Restore-NextGeneratedFiles
}

# The named volumes that hold this stack's local data. Compose names them <project>_<key>. The list
# must match the volumes compose.yaml declares; the Pester checks in mtos.tests.ps1 fail when it does not.
# The ClamAV signature volume is a download cache rather than user data. It is in the list so a reset
# starts from nothing; the scanner downloads its signatures again on its next start.
function Get-LocalDataVolumes {
    $project = Get-ComposeProjectName
    @('postgres_data', 'redis_data', 'minio_data', 'mail_data', 'clamav_signatures') | ForEach-Object { "${project}_$_" }
}

# Records in one lifecycle authority file (one JSON object per line). A missing file holds none.
function Get-AuthorityRecordCount([string]$Path) {
    if (-not (Test-Path -LiteralPath $Path)) { return 0 }
    @([IO.File]::ReadAllLines($Path) | Where-Object { $_.Trim() }).Count
}

# `reset -DeleteLocalData` is the one supported way to start from empty local data, and it deletes
# that data. Without the switch it names the volumes it would remove and exits 2 with nothing deleted.
# With it: Docker must be running; this repo's web, API and worker stop; `compose down` runs WITHOUT -v
# (containers and network only); then each volume is removed by its exact name. An absent volume is
# skipped; any other failure stops the reset at that volume and the rest are not touched. The caller
# runs the normal start afterwards, so the migrations build the schema on the empty database.
# Images, platform.env, the checkout and backups/ are never touched, and neither are the lifecycle
# authority files state/staged-objects.jsonl or state/deletion-ledger.jsonl. state/ports.json is
# rewritten, as start does: Save-PortState runs for reset before the dispatch, with or without the switch.
function Invoke-MtosReset {
    param([switch]$DeleteLocalData)
    $volumes = @(Get-LocalDataVolumes)
    if (-not $DeleteLocalData) {
        Write-Host '  reset deletes these Docker volumes, which hold all local data of this stack:' -ForegroundColor Yellow
        foreach ($volume in $volumes) { Write-Host "    $volume" }
        Write-Host '  Kept: Docker images, platform.env, the checkout, backups and the lifecycle files in state/. state/ports.json is rewritten, as start does.' -ForegroundColor DarkGray
        Write-Host '  Nothing was deleted. Run reset with -DeleteLocalData to delete them.' -ForegroundColor Yellow
        exit 2
    }
    Write-Host 'Reset: removing this stack''s local data...'
    docker info *> $null
    if ($LASTEXITCODE -ne 0) { Stop-MtosFailure 'reset' 'Docker is not running. Nothing was deleted; start Docker Desktop, then run reset again.' }
    # The lifecycle authorities are never edited here. Their record counts go on screen, so an operator
    # sees when records may name objects that the reset removes.
    $stagedRecords = Get-AuthorityRecordCount (Join-Path $state 'staged-objects.jsonl')
    $ledgerRecords = Get-AuthorityRecordCount (Join-Path $state 'deletion-ledger.jsonl')
    Write-Host "  note: state/staged-objects.jsonl holds $stagedRecords record(s), state/deletion-ledger.jsonl holds $ledgerRecords. Both files are left unchanged; their records may name objects the reset removes." -ForegroundColor Yellow
    Stop-RepoServices
    # The wrapper throws when Compose is not set up (no .env). The throw must end the reset as a named
    # failure, and it must not be read as success.
    $composeExit = 1
    try {
        & (Join-Path $rt 'Invoke-Compose.ps1') down
        $composeExit = $LASTEXITCODE
    }
    catch { Write-Host "  ! $($_.Exception.Message)" -ForegroundColor Red }
    if ($composeExit -ne 0) { Stop-MtosFailure 'reset' "docker compose down failed (exit $composeExit). No volume was removed." }
    foreach ($volume in $volumes) {
        $output = (@(docker volume rm $volume 2>&1) -join ' ').Trim()
        if ($LASTEXITCODE -eq 0) { Write-Host "  removed $volume"; continue }
        if ($output -match 'no such volume') { Write-Host "  $volume was already absent"; continue }
        Stop-MtosFailure 'reset' "could not remove $volume ($output). The volumes before it are gone; the ones after it were not touched. Fix the cause, then run reset again."
    }
    Write-Host '  Local data removed. Starting on an empty database...'
}

# Step 3 of start: run Alembic against the configured database. A non-zero alembic exit is
# thrown so the caller can end the command with that step named and a non-zero exit code;
# $python is the venv interpreter (a test points it at a stub command).
function Invoke-MtosMigrate {
    Write-Host '3/6 Database migrations...'
    $migrated = $true
    $migrateExit = 0
    Push-Location $app
    try {
        . (Join-Path $rt 'Import-PlatformEnvironment.ps1')
        & $python -m alembic -c alembic.ini upgrade head 2>&1 | Select-Object -Last 2
        if ($LASTEXITCODE -ne 0) { $migrated = $false; $migrateExit = $LASTEXITCODE }
    }
    finally { Pop-Location }
    if (-not $migrated) {
        throw "Database migrations failed (alembic exit $migrateExit). The API and web were NOT started, because they would run against an old schema. Fix the migration, then run start again. The data volumes are untouched."
    }
    $true
}

# Runs the start pipeline. Each step returns true on success, false or a thrown error on
# failure. Docker, Compose and migrations gate every later step, so a failure there ends the
# command at once. API, worker and web are reported together: the status table still prints,
# then every failed step is named on the last line and the exit code is 1.
# -Steps replaces the pipeline for tests: an ordered step name -> scriptblock map. Tests use it
# to force a migration failure and to simulate a clean start without Docker or a database.
function Invoke-MtosStart {
    param([System.Collections.IDictionary]$Steps = @{})

    if ($Steps.Count) {
        $pipeline = $Steps
    }
    else {
        $pipeline = [ordered]@{
            docker = {
                Write-Host '1/6 Docker...'
                docker info *> $null
                if ($LASTEXITCODE -ne 0) {
                    $desktop = 'C:\Program Files\Docker\Docker\Docker Desktop.exe'
                    if (Test-Path -LiteralPath $desktop) { Start-Process $desktop }
                    $end = (Get-Date).AddSeconds(150)
                    do { Start-Sleep 5; docker info *> $null } while ($LASTEXITCODE -ne 0 -and (Get-Date) -lt $end)
                    if ($LASTEXITCODE -ne 0) { throw 'Docker did not start. Open Docker Desktop and run this again.' }
                }
                $true
            }
            compose = {
                # MinIO is started only when platform.env configures an object store, because that
                # is where uploads go; without it the API boots with no storage and every upload
                # fails. Its host port comes from Resolve-StackPorts like every other service.
                $names = Get-EnvNames
                $wantsObjectStore = [bool]$names['PLATFORM_S3_ENDPOINT_URL']
                $services = @('postgres', 'redis', 'mailpit')
                if ($wantsObjectStore) { $services += 'minio' }
                $serviceLabel = if ($wantsObjectStore) { 'Database, Redis, Mailpit, MinIO...' } else { 'Database, Redis, Mailpit...' }
                Write-Host "2/6 $serviceLabel"
                # Mailpit mounts the rehearsal pair: create it first so Docker never makes a folder at that path.
                & (Join-Path $rt 'Initialize-RehearsalTls.ps1')
                & (Join-Path $rt 'Invoke-Compose.ps1') up -d --wait --wait-timeout 300 @services 2>&1 | Select-Object -Last 3
                if ($LASTEXITCODE -ne 0) {
                    $hint = if ($wantsObjectStore) { " MinIO is a local image: build it once with $(Join-Path $rt 'Invoke-Compose.ps1') build minio." } else { '' }
                    throw "Docker Compose could not bring up $($serviceLabel.TrimEnd('.')) (compose exit $LASTEXITCODE). Nothing else was started.$hint Read the output above, then run: pwsh $PSCommandPath status"
                }
                if ($names['PLATFORM_CLAMAV_HOST'] -and -not ((Get-ComposeContainers) -contains "$(Get-ComposeProjectName)-clamav-1")) {
                    Write-Host '  note: uploads stay quarantined until ClamAV approves them. It is not started here (about 4 GiB RAM); start it with:' -ForegroundColor Yellow
                    Write-Host "        & '$(Join-Path $rt 'Invoke-Compose.ps1')' up -d --wait --wait-timeout 420 clamav" -ForegroundColor Yellow
                }
                $true
            }
            migrations = { Invoke-MtosMigrate }
            api = {
                Write-Host '4/6 API...'
                $apiChild = $null
                if (Test-Port $api) {
                    # A listener is not proof: another checkout's uvicorn, or any process, can hold the port.
                    if (-not (Get-Api)) {
                        throw "port $api is held by a process that is not this repo's API. Nothing was started; stop that process, then run start again."
                    }
                }
                else {
                    $apiChild = Start-Hidden 'Start-PlatformApi.ps1' 'mtos-api' @('-Port', "$api")
                }
                Wait-Api 90 $apiChild
            }
            worker = {
                Write-Host '5/6 Worker (with the agent gateway)...'
                if (-not (Get-Worker)) { Start-Hidden 'Start-PlatformWorker.ps1' 'mtos-worker' | Out-Null }
                if (-not (Wait-Worker 20)) { throw "worker did not come up. Logs: $logs" }
                $true
            }
            web = {
                Write-Host '6/6 Web (webpack dev server; the first start compiles, ~1 min)...'
                if (-not (Test-Port $web)) { Start-Hidden 'Start-PlatformWeb.ps1' 'mtos-web' @('-Port', "$web", '-ApiPort', "$api") | Out-Null }
                Wait-Port $web 150 'Web'
            }
        }
    }

    $display = @{ docker = 'Docker'; compose = 'Docker Compose'; migrations = 'database migrations'; api = 'API'; worker = 'worker'; web = 'web' }
    $failed = @()
    $results = @{}
    foreach ($name in @($pipeline.Keys)) {
        if ($name -eq 'worker' -and $results['api'] -ne $true) {
            Write-Host '  ! the API is not up, so the worker was not started (it would only retry against nothing).' -ForegroundColor Yellow
            continue
        }
        try {
            $ok = & $pipeline[$name]
            if ($ok -eq $false) { $failed += $name }
            else { $results[$name] = $true }
        }
        catch {
            $failed += $name
            Write-Host "  ! $($_.Exception.Message)" -ForegroundColor Red
        }
        if (($failed -contains $name) -and @('docker', 'compose', 'migrations') -contains $name) { break }
    }

    $failedNames = @($failed | ForEach-Object { $display[$_] })
    $gateFailed = @($failed | Where-Object { @('docker', 'compose', 'migrations') -contains $_ }).Count -gt 0
    if (-not $gateFailed) { Show-Status }
    if ($failed.Count) {
        Stop-MtosFailure ($failedNames -join ', ') 'The stack is not fully up; see the messages above.'
    }
}

if ($Action -eq 'check-pr') {
    # The check runs in its own throwaway worktree. It never starts or stops the API, worker or web.
    if (-not $Number) { Write-Host '  usage: mtos.ps1 check-pr <PR number> [-Tier fast|full] [-ExpectSha <sha>] [-PytestPath <path>] [-Postgres] [-Comment]' -ForegroundColor Red; exit 2 }
    $checkArgs = @{ Number = $Number }
    if ($Tier) { $checkArgs.Tier = $Tier }
    if ($ExpectSha) { $checkArgs.ExpectSha = $ExpectSha }
    if ($PytestPath) { $checkArgs.PytestPath = $PytestPath }
    if ($Postgres) { $checkArgs.Postgres = $true }
    if ($Comment) { $checkArgs.Comment = $true }
    & (Join-Path $rt 'check-pr.ps1') @checkArgs
    exit $LASTEXITCODE
}
# ---- host ports ----
# compose's .env may carry the owner's configured ports; use them as the first choice. Then take
# last run's fallbacks so a reboot does not move a stack that is already on a working port.
$configuredPorts.pg = Get-DotEnvPort 'POSTGRES_PORT' $configuredPorts.pg
$configuredPorts.redis = Get-DotEnvPort 'REDIS_PORT' $configuredPorts.redis
$configuredPorts.mail = Get-DotEnvPort 'MAIL_HTTP_PORT' $configuredPorts.mail
$configuredPorts.mailSmtp = Get-DotEnvPort 'MAIL_SMTP_PORT' $configuredPorts.mailSmtp
$configuredPorts.minio = Get-DotEnvPort 'MINIO_PORT' $configuredPorts.minio
$configuredPorts.minioConsole = Get-DotEnvPort 'MINIO_CONSOLE_PORT' $configuredPorts.minioConsole
$script:configuredPorts = $configuredPorts
$script:portChoices = Resolve-StackPorts $configuredPorts
$pg = $script:portChoices.pg.Port
$redis = $script:portChoices.redis.Port
$mail = $script:portChoices.mail.Port
$mailSmtp = $script:portChoices.mailSmtp.Port
$api = $script:portChoices.api.Port
$web = $script:portChoices.web.Port
$minio = $script:portChoices.minio.Port
$minioConsole = $script:portChoices.minioConsole.Port
# compose reads these before its .env, the children inherit them, and the environment loader
# rewrites the database/redis URL port with them. Nothing is written back to platform.env.
Set-PortEnvironment $script:portChoices
if ($Action -eq 'start' -or $Action -eq 'restart' -or $Action -eq 'reset') { Save-PortState $script:portChoices }

if ($Action -eq 'status') { Show-Status; return }

if ($Action -eq 'stop') {
    Stop-RepoServices
    Write-Host 'Stopping this repo''s Compose project (data volumes are kept)...'
    & (Join-Path $rt 'Invoke-Compose.ps1') stop
    Write-Host 'Done. Docker Desktop and WSL are left running.'
    return
}

if ($Action -eq 'restart') {
    if (-not (Test-Path -LiteralPath (Join-Path $rt 'platform.env'))) {
        Stop-MtosFailure 'platform.env' 'monolith/runtime/platform.env is missing. Run start once to set it up.'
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
        Stop-MtosFailure 'API stop' "port $api is still held after the stop. Nothing was restarted; find the holder and run restart again."
    }

    New-Item -ItemType Directory -Force -Path $logs | Out-Null
    $apiChild = Start-Hidden 'Start-PlatformApi.ps1' 'mtos-api' @('-Port', "$api")
    $apiOk = Wait-Api 90 $apiChild

    # The status check comes before the worker. Starting the worker first means a failed
    # restart leaves it retrying against a stack with no API, which is work nobody asked for.
    $code = $null
    if ($apiOk) { $code = Wait-AgentStatus 45 }
    if (-not $apiOk -or -not $code -or $code -ge 500) {
        Stop-MtosFailure 'API' "the new API did not answer /api/v1/agent/status (code: $(if ($code) { $code } else { 'none' })). The worker was NOT started. Logs: $logs"
    }

    Start-Hidden 'Start-PlatformWorker.ps1' 'mtos-worker' | Out-Null
    if (-not (Wait-Worker 20)) { Stop-MtosFailure 'worker' "worker did not come up. Logs: $logs" }

    Write-Host '  worker: running' -ForegroundColor Green
    Write-Host "  API answered /api/v1/agent/status: $code (401 means up and asking for a sign-in)" -ForegroundColor Green
    Write-Host '  Docker, Postgres, Redis, Mailpit and the web dev server were not touched.'
    return
}

# ---- start ----
$envNames = Get-EnvNames
if (-not (Test-Path -LiteralPath (Join-Path $rt 'platform.env'))) {
    Stop-MtosFailure 'platform.env' 'monolith/runtime/platform.env is missing. Run Initialize-LocalEnvironment.ps1 and Initialize-PlatformEnvironment.ps1 first (see README.md).'
}
$missing = @($requiredEnv | Where-Object { -not $envNames[$_] })
if ($missing.Count) {
    Stop-MtosFailure 'platform.env' "platform.env is missing: $($missing -join ', ') (names only; add them, then run start again)."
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

if ($Action -eq 'reset') { Invoke-MtosReset -DeleteLocalData:$DeleteLocalData }
Invoke-MtosStart
if (-not $NoBrowser) { Start-Process "http://127.0.0.1:$web" }
