<#
.SYNOPSIS
Pre-merge check for one pull request, run on this machine. GitHub Actions stay off.

.DESCRIPTION
Checks the PR head out, detached, in a throwaway git worktree (default D:/temp/pr-check) and runs
the commands .github/workflows/ci.yml runs for the backend and the web gate, one step at a time,
with PASS/FAIL and the duration of each. It writes a markdown summary (no machine paths, no
secrets) and prints its path. Nothing is merged, pushed, started or stopped: the owner's checkout,
the running API/worker/web and their data are not touched. With -Postgres the PostgreSQL-marked
tests run against throwaway PostgreSQL and Redis containers on random loopback ports, removed
afterwards; platform.env is not read. (The switch cannot be called -Db: PowerShell reserves -db
as the alias of the common -Debug parameter.)

The gitignored portable Node under monolith/runtime/tools is read from the main checkout, which
git reports first in `git worktree list`. It is never copied into the worktree or printed.

Each run decides which half of the gate the PR diff needs (see check-pr-decisions.ps1). A diff
with no web path skips the web steps, and a diff that is only web or static (the docs tree, any
Markdown file, or the top-level landing/ site) skips the backend steps; every skipped step prints
`SKIPPED (no changes in <area>)`. A deliberate scope skip does not fail the run. The Python venv
and the web node_modules live under -EnvRoot, keyed by their requirements/package-lock hashes, and
the pre-run clean never removes them.

Exit codes: 0 = no step failed (a deliberate scope skip is not a failure). 1 = a step failed, or
was skipped because a step it needs failed. 2 = the check could not run (bad arguments, PR not
found, head moved, worktree refused, another run holds the lock).

.PARAMETER Number
Pull request number. The check fetches refs/pull/<n>/head, so forks work.

.PARAMETER ExpectSha
Optional head commit (full or short). The check refuses to run if the PR head is not this commit.

.PARAMETER Ref
Check a branch instead of a PR (for example `main`). Nothing is posted anywhere.

.PARAMETER Postgres
Also run the PostgreSQL-marked tests against a throwaway PostgreSQL container and Redis
container, each on a random loopback port and removed afterwards. platform.env is not used.

.PARAMETER Comment
Post the summary on the PR with gh pr comment. Needs -Number.

.PARAMETER PytestPath
Backend test path, under monolith/application/tests. Default: the whole tree. CI runs only
monolith/application/tests/platform; use that path to match CI's scope or to finish sooner.

.EXAMPLE
pwsh monolith/runtime/check-pr.ps1 -Number 107
pwsh monolith/runtime/check-pr.ps1 -Number 107 -ExpectSha 3c235cd -Postgres -Comment
pwsh monolith/runtime/check-pr.ps1 -Ref main
#>
[CmdletBinding(PositionalBinding = $false, DefaultParameterSetName = 'Pr')]
param(
    [Parameter(Mandatory, ParameterSetName = 'Pr')]
    [ValidateRange(1, 2147483647)]
    [int]$Number,

    [Parameter(ParameterSetName = 'Pr')]
    [ValidatePattern('^[0-9a-fA-F]{7,40}$')]
    [string]$ExpectSha,

    [Parameter(Mandatory, ParameterSetName = 'Ref')]
    [ValidatePattern('^[A-Za-z0-9._/-]+$')]
    [string]$Ref,

    [switch]$Postgres,

    [Parameter(ParameterSetName = 'Pr')]
    [switch]$Comment,

    # Which backend tests to run. The default is the whole tree; CI's backend job runs only
    # monolith/application/tests/platform. On the check host the whole tree is I/O-bound (about
    # 8 hours), so a narrower path is a deliberate choice that the summary reports.
    [ValidatePattern('^monolith/application/tests(/[A-Za-z0-9_./-]+)?$')]
    [string]$PytestPath = 'monolith/application/tests',

    [string]$WorktreePath = 'D:/temp/pr-check',
    [string]$ReportRoot = 'D:/temp/pr-check-reports',
    [string]$EnvRoot = 'D:/temp/pr-check-env'
)

$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
if ($PytestPath -match '(^|/)\.\.(/|$)') { Write-Host "check-pr could not run: -PytestPath must not contain '..'." -ForegroundColor Red; exit 2 }

# Scope, cache-key, Docker and verdict decisions live in their own file so they can be tested
# without running a check: see check-pr-decisions.tests.ps1.
. (Join-Path $PSScriptRoot 'check-pr-decisions.ps1')

# Workflow steps this check does not run, and why. Printed in every summary.
$NotRun = @(
    'ci.yml `rail` (Context Rail gate): not run. Context Rail is archived (AGENTS.md); there is no store to gate.',
    'ci.yml `images` (release images): not run. Docker image builds run on manual dispatch or on tags, not per PR.',
    'ci.yml backend `pip install -e monolith/application --no-deps`: replaced by PYTHONPATH on the checked-out worktree, so the console entry point is not installed. The tests import the package directly.',
    'deploy-checks.yml (shellcheck, Compose config, Caddyfile validation): not run. shellcheck is not installed on this Windows host, and the Caddy step pulls an image.',
    'dependency-audit.yml (pip-audit, npm audit): not run. It queries live advisory databases, so a PR can fail without any change to it; run it on its own schedule.',
    'image-vulnerability-scan.yml (Trivy): not run. It builds the API image and reports only, without a gate.',
    'Tests marked redis_integration: not run. CI does not run them either, and they need MYTUTOROS_TEST_REDIS_URL.'
)

$script:Steps = [System.Collections.Generic.List[object]]::new()
$script:StepNote = ''
$script:RunDir = $null

function Format-Seconds([double]$Seconds) {
    $span = [TimeSpan]::FromSeconds($Seconds)
    if ($span.TotalHours -ge 1) { return '{0}:{1:00}:{2:00}' -f [int][math]::Floor($span.TotalHours), $span.Minutes, $span.Seconds }
    return '{0}:{1:00}' -f [int][math]::Floor($span.TotalMinutes), $span.Seconds
}

function Invoke-Git {
    param([Parameter(Mandatory)][string]$Directory, [Parameter(Mandatory)][string[]]$Arguments, [switch]$AllowFailure)
    $output = & git -C $Directory @Arguments 2>&1
    if ($LASTEXITCODE -ne 0 -and -not $AllowFailure) {
        throw "git $($Arguments -join ' ') failed: $(($output | Out-String).Trim())"
    }
    if ($LASTEXITCODE -ne 0) { return $null }
    return ($output | Out-String).Trim()
}

# SHA-256 over every file in the requirements folder (relative path and content), so a changed
# pin or a new module file yields a new venv and an unchanged tree reuses the installed one.
function Get-RequirementsKey([string]$Dir) {
    $root = (Resolve-Path -LiteralPath $Dir).Path
    $text = (Get-ChildItem -LiteralPath $root -Recurse -File | Sort-Object FullName | ForEach-Object {
            $_.FullName.Substring($root.Length).Replace('\', '/') + "`n" + (Get-Content -LiteralPath $_.FullName -Raw)
        }) -join "`n"
    $hash = [Security.Cryptography.SHA256]::HashData([Text.Encoding]::UTF8.GetBytes($text))
    return -join ($hash[0..5] | ForEach-Object { $_.ToString('x2') })
}

# CI installs Python 3.13. Use the launcher when present, otherwise a python on PATH that is 3.13.
function Find-Python313 {
    if (Get-Command py -ErrorAction SilentlyContinue) {
        $exe = (& py -3.13 -c 'import sys; print(sys.executable)' 2>$null | Select-Object -Last 1)
        if ($LASTEXITCODE -eq 0 -and $exe) { return "$exe".Trim() }
    }
    $python = Get-Command python -ErrorAction SilentlyContinue
    if ($python) {
        $version = (& python -c 'import sys; print("%d.%d" % sys.version_info[:2])' 2>$null | Select-Object -Last 1)
        if ("$version".Trim() -eq '3.13') { return $python.Source }
    }
    return $null
}

# JUnit XML written by pytest or vitest: counts, plus the names of failing and erroring tests.
function Read-JUnit([string]$Path) {
    if (-not (Test-Path -LiteralPath $Path)) { return $null }
    [xml]$report = Get-Content -LiteralPath $Path -Raw
    $cases = @($report.SelectNodes('//testcase'))
    $failing = [System.Collections.Generic.List[string]]::new()
    $skipped = 0
    foreach ($case in $cases) {
        if ($case.SelectSingleNode('failure|error')) {
            $label = if ($case.classname) { "$($case.classname)::$($case.name)" } else { [string]$case.name }
            $failing.Add($label)
        }
        elseif ($case.SelectSingleNode('skipped')) { $skipped++ }
    }
    [pscustomobject]@{
        Total   = $cases.Count
        Passed  = $cases.Count - $failing.Count - $skipped
        Failed  = $failing.Count
        Skipped = $skipped
        Failing = [string[]]$failing
    }
}

# Environment for backend steps: the CI block from .github/workflows/ci.yml, minus the database
# and Redis URLs (the offline run has none, so tests that need them skip). Inherited PLATFORM_*,
# MYTUTOROS_*, LANGFUSE_* and TEST_DATABASE_URL values are cleared so nothing points at a live service.
function Get-BackendEnvironment([string]$App, [string]$StateDir) {
    $vars = @{}
    foreach ($key in [Environment]::GetEnvironmentVariables('Process').Keys) {
        if ($key -match '^(PLATFORM_|MYTUTOROS_|LANGFUSE_)' -or $key -eq 'TEST_DATABASE_URL') { $vars[$key] = $null }
    }
    $explicit = @{
        PYTHONPATH                         = $App
        PYTHONUTF8                         = '1'
        CI                                 = 'true'
        PLATFORM_PUBLIC_BASE_URL           = 'http://localhost:3000'
        PLATFORM_FRONTEND_ORIGINS          = 'http://localhost:3000'
        PLATFORM_INSECURE_LOOPBACK_COOKIES = 'true'
        PLATFORM_SIGNUP_CHALLENGE          = 'off'
        PLATFORM_MAINTENANCE               = 'false'
        PLATFORM_SIGNING_KEY               = 'ci-signing-key-0123456789abcdef0123456789abcdef'
        PLATFORM_DELETION_LEDGER_PATH      = Join-Path $StateDir 'tutor/deletion-ledger.jsonl'
        PLATFORM_STAGED_OBJECTS_PATH       = Join-Path $StateDir 'tutor/staged.jsonl'
        PLATFORM_AGENT_STATE_ROOT          = Join-Path $StateDir 'agent-state'
    }
    foreach ($key in $explicit.Keys) { $vars[$key] = $explicit[$key] }
    return $vars
}

# Runs one step: sets its environment, runs the command with output to a log file, restores the
# environment and records the result. A command that yields no exit code counts as a failure.
function Invoke-Step {
    param(
        [Parameter(Mandatory)][string]$Group,
        [Parameter(Mandatory)][string]$Name,
        [Parameter(Mandatory)][string]$Directory,
        [Parameter(Mandatory)][scriptblock]$Command,
        [object[]]$Arguments = @(),
        [Parameter(Mandatory)][string]$LogName,
        [hashtable]$Environment = @{},
        [string]$JUnitPath
    )
    $logPath = Join-Path $script:RunDir $LogName
    $script:StepNote = ''
    $saved = @{}
    foreach ($key in $Environment.Keys) {
        $saved[$key] = [Environment]::GetEnvironmentVariable($key, 'Process')
        [Environment]::SetEnvironmentVariable($key, $Environment[$key], 'Process')
    }
    $timer = [Diagnostics.Stopwatch]::StartNew()
    $code = 1
    try {
        Push-Location -LiteralPath $Directory
        try {
            $output = & $Command $logPath $Arguments
            $codes = @($output | Where-Object { $_ -is [int] })
            if ($codes.Count -gt 0) { $code = $codes[-1] }
        }
        finally { Pop-Location }
    }
    catch {
        $script:StepNote = 'the step threw; see its log'
        Add-Content -LiteralPath $logPath -Value ($_ | Out-String)
    }
    finally {
        foreach ($key in $saved.Keys) { [Environment]::SetEnvironmentVariable($key, $saved[$key], 'Process') }
        $timer.Stop()
    }
    $tests = if ($JUnitPath) { Read-JUnit $JUnitPath } else { $null }
    $status = if ($code -eq 0) { 'PASS' } else { 'FAIL' }
    if ($tests -and $tests.Failed -gt 0) { $status = 'FAIL' }
    if ($tests -and $tests.Total -gt 0) {
        $script:StepNote = (@("$($tests.Passed) passed", "$($tests.Failed) failed", "$($tests.Skipped) skipped") -join ', ') + $(if ($script:StepNote) { "; $($script:StepNote)" } else { '' })
    }
    # A failure with no test counts (lint, build, a tool that did not start) points at its log.
    if ($status -eq 'FAIL' -and -not ($script:StepNote -match 'passed, \d+ failed')) {
        $script:StepNote = (@($script:StepNote, "exit $code; see $LogName") | Where-Object { $_ }) -join '; '
    }
    $record = [pscustomobject]@{
        Group   = $Group
        Name    = $Name
        Status  = $status
        Seconds = [math]::Round($timer.Elapsed.TotalSeconds, 1)
        Log     = $LogName
        Note    = $script:StepNote
        Failing = if ($tests) { $tests.Failing } else { @() }
    }
    $script:Steps.Add($record)
    Write-StepLine $record
    return $record
}

function Add-SkippedStep([string]$Group, [string]$Name, [string]$Reason) {
    $record = [pscustomobject]@{ Group = $Group; Name = $Name; Status = 'SKIP'; Seconds = 0; Log = ''; Note = $Reason; Failing = @() }
    $script:Steps.Add($record)
    Write-StepLine $record
}

function Write-StepLine($record) {
    $color = switch ($record.Status) { 'PASS' { 'Green' } 'FAIL' { 'Red' } default { 'Yellow' } }
    Write-Host ('  {0,-4}  {1,-72} {2,8}  {3}' -f $record.Status, $record.Name, (Format-Seconds $record.Seconds), $record.Note) -ForegroundColor $color
}

function Write-Summary([string]$Path, [string]$Title, [string]$Verdict, [string]$Header, [string]$Mode) {
    $lines = [System.Collections.Generic.List[string]]::new()
    $passed = @($script:Steps | Where-Object Status -eq 'PASS').Count
    $total = $script:Steps.Count
    $scopeSkipped = @($script:Steps | Where-Object { $_.Status -eq 'SKIP' -and (Test-ScopeSkip -Note "$($_.Note)") }).Count
    $verdictDetail = "$passed of $total steps passed" + $(if ($scopeSkipped) { ", $scopeSkipped skipped by scope" } else { '' })
    $lines.Add("## Pre-merge check: $Title")
    $lines.Add('')
    $lines.Add("**Verdict: $Verdict** ($verdictDetail)")
    $lines.Add('')
    foreach ($row in $Header -split "`n") { $lines.Add("- $row") }
    $lines.Add("- Mode: $Mode")
    $lines.Add('')
    $lines.Add('| Group | Step | Result | Time | Tests | Note |')
    $lines.Add('|---|---|---|---|---|---|')
    foreach ($step in $script:Steps) {
        $tests = ''
        if ($step.Note -match '^(\d+ passed, \d+ failed, \d+ skipped)') { $tests = $Matches[1]; $note = ($step.Note -replace '^\d+ passed, \d+ failed, \d+ skipped;?\s*', '') } else { $note = $step.Note }
        $lines.Add("| $($step.Group) | $($step.Name) | **$($step.Status)** | $(Format-Seconds $step.Seconds) | $tests | $note |")
    }
    $failing = @($script:Steps | ForEach-Object { foreach ($name in $_.Failing) { [pscustomobject]@{ Step = $_.Name; Test = $name } } })
    if ($failing.Count) {
        $lines.Add('')
        $lines.Add('### Failing tests')
        $lines.Add('')
        foreach ($item in ($failing | Select-Object -First 100)) { $lines.Add("- ``$($item.Test)`` ($($item.Step))") }
        if ($failing.Count -gt 100) { $lines.Add("- ...and $($failing.Count - 100) more; see the step log on the check machine") }
    }
    $lines.Add('')
    $lines.Add('### Not run by this check')
    $lines.Add('')
    foreach ($item in $NotRun) { $lines.Add("- $item") }
    $lines.Add('')
    $lines.Add('Generated by `monolith/runtime/check-pr.ps1`. Step logs stay on the check machine.')
    Set-Content -LiteralPath $Path -Value $lines -Encoding utf8
}

$exitCode = 2
$lockFile = $null
$lockOwned = $false
$watch = [Diagnostics.Stopwatch]::StartNew()
try {
    # --- the script's own checkout and the main checkout ----------------------------------------
    $here = $PSScriptRoot
    $repoRoot = [IO.Path]::GetFullPath((Invoke-Git -Directory $here -Arguments @('rev-parse', '--show-toplevel')))
    $worktreeList = Invoke-Git -Directory $here -Arguments @('worktree', 'list', '--porcelain')
    $mainRootLine = ($worktreeList -split "`n" | Where-Object { $_ -like 'worktree *' } | Select-Object -First 1)
    if (-not $mainRootLine) { throw 'git worktree list did not name the main checkout.' }
    $mainRoot = [IO.Path]::GetFullPath(($mainRootLine -replace '^worktree ', '').Trim())

    # The gitignored portable Node comes from the main checkout first (the owner's copy); the
    # script's own folder is the fallback.
    $assetsRuntime = @((Join-Path $mainRoot 'monolith/runtime'), $here) |
        Where-Object { Test-Path -LiteralPath (Join-Path $_ 'tools/node-v22.23.4-win-x64/node.exe') } |
        Select-Object -First 1
    if (-not $assetsRuntime) { throw "The portable Node 22.23.4 was not found under monolith/runtime/tools in $mainRoot. Run Install-Node.ps1 in the main checkout first." }
    $nodeExe = Join-Path $assetsRuntime 'tools/node-v22.23.4-win-x64/node.exe'
    $invokeNpm = Join-Path $assetsRuntime 'Invoke-Npm.ps1'

    # --- one run at a time -----------------------------------------------------------------------
    New-Item -ItemType Directory -Force -Path $EnvRoot | Out-Null
    $lockFile = Join-Path $EnvRoot 'check-pr.lock'
    if (Test-Path -LiteralPath $lockFile) {
        $held = Get-Content -LiteralPath $lockFile -Raw | ConvertFrom-Json
        if ($held.pid -and (Get-Process -Id $held.pid -ErrorAction SilentlyContinue)) {
            throw "Another check-pr run is active (pid $($held.pid)). Wait for it to finish."
        }
        Remove-Item -LiteralPath $lockFile -Force
    }
    Set-Content -LiteralPath $lockFile -Value (@{ pid = $PID; started = (Get-Date).ToString('o') } | ConvertTo-Json -Compress) -Encoding utf8
    $lockOwned = $true

    # --- what to check --------------------------------------------------------------------------
    if ($PSCmdlet.ParameterSetName -eq 'Pr') {
        $prJson = & gh pr view $Number --json 'number,title,state,isDraft,baseRefName,headRefName,headRefOid,url' 2>$null
        if ($LASTEXITCODE -ne 0) { throw "gh could not read PR #$Number (does it exist, and is gh logged in?)." }
        $pr = ($prJson | Out-String) | ConvertFrom-Json
        if ($ExpectSha -and -not $pr.headRefOid.StartsWith($ExpectSha, [StringComparison]::OrdinalIgnoreCase)) {
            throw "PR #$Number head is $($pr.headRefOid), not the expected $ExpectSha. Nothing was checked; re-run against the current head."
        }
        Invoke-Git -Directory $repoRoot -Arguments @('fetch', '--quiet', '--no-tags', 'origin', "+refs/pull/$Number/head:refs/pr-check/pull/$Number") | Out-Null
        $sha = Invoke-Git -Directory $repoRoot -Arguments @('rev-parse', "refs/pr-check/pull/$Number")
        if ($sha -ne $pr.headRefOid) { throw "PR #$Number moved while it was fetched (now $sha, was $($pr.headRefOid)). Re-run." }
        $title = "PR #$Number, $($pr.title)"
        $slug = "pr-$Number"
        $header = "Head: ``$sha``" + "`n" + "Branch: ``$($pr.headRefName)`` into ``$($pr.baseRefName)``; state $($pr.state)$(if ($pr.isDraft) { ' (draft)' })" + "`n" + "Link: $($pr.url)"
    }
    else {
        Invoke-Git -Directory $repoRoot -Arguments @('fetch', '--quiet', '--no-tags', 'origin', "+refs/heads/$Ref`:refs/pr-check/heads/$Ref") | Out-Null
        $sha = Invoke-Git -Directory $repoRoot -Arguments @('rev-parse', "refs/pr-check/heads/$Ref")
        $title = "ref $Ref"
        $slug = 'ref-' + ($Ref -replace '[^A-Za-z0-9._-]', '-')
        $header = "Head: ``$sha`` (branch ``$Ref``, fetched from origin; no PR)"
    }

    # --- the throwaway worktree -------------------------------------------------------------------
    $worktree = [IO.Path]::GetFullPath($WorktreePath).TrimEnd('\')
    foreach ($owned in @($mainRoot, $repoRoot)) {
        $ownedFull = $owned.TrimEnd('\')
        if ($worktree -ieq $ownedFull -or $worktree.StartsWith($ownedFull + '\', [StringComparison]::OrdinalIgnoreCase)) {
            throw "WorktreePath $worktree is inside a checkout. Use a path outside the repository."
        }
    }
    if (Test-Path -LiteralPath $worktree) {
        $top = & git -C $worktree rev-parse --show-toplevel 2>$null
        if ($LASTEXITCODE -ne 0 -or -not $top -or [IO.Path]::GetFullPath(("$top").Trim()) -ine $worktree) {
            throw "$worktree exists and is not a git worktree. Refusing to change it."
        }
        Invoke-Git -Directory $worktree -Arguments @('checkout', '--quiet', '--detach', '--force', $sha) | Out-Null
    }
    else {
        Invoke-Git -Directory $repoRoot -Arguments @('worktree', 'add', '--quiet', '--detach', $worktree, $sha) | Out-Null
    }

    $app = Join-Path $worktree 'monolith/application'
    $web = Join-Path $app 'web'
    $req = Join-Path $app 'requirements'
    $webNodeModules = Join-Path $web 'node_modules'
    $nodeModulesKey = Get-NodeModulesKey -LockPath (Join-Path $web 'package-lock.json')
    $nodeModulesCacheRoot = Get-NodeModulesCacheRoot -EnvRoot $EnvRoot -Key $nodeModulesKey
    $legacyNodeModulesCache = Get-LegacyNodeModulesCachePath -EnvRoot $EnvRoot -Key $nodeModulesKey

    # A node process from an earlier run can still hold a .node binding in the worktree or the
    # cache; unlinking it later fails with EPERM. Fail here, naming the process, instead.
    $nodeModulesRoots = @($worktree, $nodeModulesCacheRoot, $legacyNodeModulesCache)
    Assert-NoNodeModulesHolder -Roots $nodeModulesRoots

    # The web node_modules lives in the cache under $EnvRoot and is linked into the worktree.
    # Drop the link before the clean so the clean cannot walk into the cache; -e keeps a
    # leftover real tree from being deleted one file at a time (npm ci replaces it on a miss).
    [void](Remove-DirectoryLink -Path $webNodeModules)
    Invoke-Git -Directory $worktree -Arguments @('clean', '-ffdx', '--quiet', '-e', 'monolith/application/web/node_modules') | Out-Null
    $checkedOut = Invoke-Git -Directory $worktree -Arguments @('rev-parse', 'HEAD')
    if ($checkedOut -ne $sha) { throw "The worktree is at $checkedOut, not $sha." }

    # --- scope: which half of the gate this diff needs -------------------------------------------
    # The PR diff against its base decides what changed; an empty or unreadable diff runs every
    # step, so a bad base can never make the gate greener than it was.
    $baseRef = if ($PSCmdlet.ParameterSetName -eq 'Pr') { $pr.baseRefName } else { 'main' }
    $changedPaths = @()
    try {
        Invoke-Git -Directory $repoRoot -Arguments @('fetch', '--quiet', '--no-tags', 'origin', "+refs/heads/$baseRef`:refs/pr-check/base/$baseRef") | Out-Null
        $baseSha = Invoke-Git -Directory $repoRoot -Arguments @('rev-parse', "refs/pr-check/base/$baseRef")
        $diffText = Invoke-Git -Directory $repoRoot -Arguments @('diff', '--name-only', '--no-renames', "$baseSha...$sha")
        if ($diffText) { $changedPaths = @($diffText -split "`r?`n" | Where-Object { $_.Trim() } | ForEach-Object { $_.Trim() }) }
        $scope = Get-ScopeDecision -Paths $changedPaths
    }
    catch {
        Write-Host "  note: the diff against $baseRef could not be read, so every step runs: $($_.Exception.Message)" -ForegroundColor Yellow
        $scope = Get-ScopeDecision -Paths @() -ForceAll
    }

    # --- run folder -------------------------------------------------------------------------------
    $stamp = Get-Date -Format 'yyyyMMdd-HHmmss'
    $script:RunDir = Join-Path $ReportRoot "$slug-$($sha.Substring(0, 12))-$stamp"
    New-Item -ItemType Directory -Force -Path $script:RunDir | Out-Null
    $stateDir = Join-Path $script:RunDir 'state'
    New-Item -ItemType Directory -Force -Path (Join-Path $stateDir 'tutor'), (Join-Path $stateDir 'agent-state') | Out-Null
    foreach ($file in 'tutor/deletion-ledger.jsonl', 'tutor/staged.jsonl') {
        $path = Join-Path $stateDir $file
        if (-not (Test-Path -LiteralPath $path)) { New-Item -ItemType File -Path $path | Out-Null }
    }

    $nodeVersion = (& $nodeExe --version 2>$null | Select-Object -Last 1)
    Write-Host ''
    Write-Host "check-pr: $title" -ForegroundColor Cyan
    Write-Host "  head $sha"
    Write-Host "  worktree $worktree   run folder $($script:RunDir)"
    Write-Host "  changed $($changedPaths.Count) path(s) vs $baseRef; web $(if ($scope.RunWeb) { 'run' } else { 'skipped (no changes in web)' }); backend $(if ($scope.RunBackend) { 'run' } else { 'skipped (no changes in backend)' })"
    Write-Host ''

    # --- commands shared by the steps -------------------------------------------------------------
    $pyCommand = { param($Log, $Arguments) & $venvPy @Arguments *> $Log; $LASTEXITCODE }
    $npmCommand = { param($Log, $Arguments) & $invokeNpm -WorkingDirectory $web -NpmArguments $Arguments *> $Log; $LASTEXITCODE }
    # -Postgres runs against throwaway PostgreSQL and Redis containers on random loopback
    # ports, so the step does not depend on the owner's stack or on platform.env. Both are
    # removed in the finally block. Image versions match compose.yaml / ci.yml.
    $postgresCommand = {
        param($Log, $Arguments)
        $dockerProblem = Get-DockerBlockReason
        if ($dockerProblem) {
            $script:StepNote = $dockerProblem
            "$dockerProblem. Start Docker Desktop, then re-run. No PostgreSQL tests ran." | Add-Content -LiteralPath $Log
            Write-Host "  $dockerProblem" -ForegroundColor Red
            return 2
        }
        $suffix = [guid]::NewGuid().ToString('N').Substring(0, 12)
        $redis = "mtos-pr-check-redis-$suffix"
        $postgres = "mtos-pr-check-postgres-$suffix"
        $pgUser = 'mtos_pr'
        $pgPassword = [guid]::NewGuid().ToString('N')
        $pgDb = 'mtos_pr_test'
        $previousRedisUrl = $env:PLATFORM_REDIS_URL
        $previousDbUrl = $env:PLATFORM_DATABASE_URL
        $previousTestDbUrl = $env:PLATFORM_TEST_DATABASE_URL
        $previousPlainTestDbUrl = $env:TEST_DATABASE_URL
        try {
            & docker run -d --rm --name $redis -p '127.0.0.1::6379' redis:7.4-alpine *> $Log
            if ($LASTEXITCODE -ne 0) { return $LASTEXITCODE }
            $mapping = "$(& docker port $redis 6379 2>$null | Select-Object -First 1)"
            if ($mapping -notmatch ':(\d+)\s*$') { 'could not read the throwaway Redis port' | Add-Content -LiteralPath $Log; return 1 }
            $redisPort = $Matches[1]
            $answered = $false
            for ($attempt = 0; $attempt -lt 30 -and -not $answered; $attempt++) {
                if ("$(& docker exec $redis redis-cli ping 2>$null | Select-Object -Last 1)".Trim() -eq 'PONG') { $answered = $true } else { Start-Sleep -Seconds 1 }
            }
            if (-not $answered) { 'the throwaway Redis did not answer PING' | Add-Content -LiteralPath $Log; return 1 }

            & docker run -d --rm --name $postgres -e "POSTGRES_USER=$pgUser" -e "POSTGRES_PASSWORD=$pgPassword" -e "POSTGRES_DB=$pgDb" -p '127.0.0.1::5432' postgres:16.6-bookworm *> $Log
            if ($LASTEXITCODE -ne 0) { 'could not start the throwaway PostgreSQL container' | Add-Content -LiteralPath $Log; return 1 }
            $pgMapping = "$(& docker port $postgres 5432 2>$null | Select-Object -First 1)"
            if ($pgMapping -notmatch ':(\d+)\s*$') { 'could not read the throwaway PostgreSQL port' | Add-Content -LiteralPath $Log; return 1 }
            $pgPort = $Matches[1]
            # pg_isready also answers from the entrypoint's temporary init server, before the
            # target database exists; a real query against the database is the readiness check.
            $pgReady = $false
            for ($attempt = 0; $attempt -lt 240 -and -not $pgReady; $attempt++) {
                $answer = "$(& docker exec $postgres psql -U $pgUser -d $pgDb -tAc 'select 1' 2>$null | Select-Object -Last 1)".Trim()
                if ($answer -eq '1') { $pgReady = $true } else { Start-Sleep -Seconds 1 }
            }
            if (-not $pgReady) { 'the throwaway PostgreSQL did not answer a query' | Add-Content -LiteralPath $Log; return 1 }

            # Container names, image and port are useful evidence; the generated password is not
            # written anywhere.
            "throwaway PostgreSQL: image postgres:16.6-bookworm, container $postgres, 127.0.0.1:$pgPort, database $pgDb" | Add-Content -LiteralPath $Log
            "throwaway Redis: image redis:7.4-alpine, container $redis, 127.0.0.1:$redisPort" | Add-Content -LiteralPath $Log
            $dbUrl = "postgresql+psycopg://${pgUser}:${pgPassword}@127.0.0.1:${pgPort}/${pgDb}"
            $env:PLATFORM_REDIS_URL = "redis://127.0.0.1:$redisPort/0"
            $env:PLATFORM_DATABASE_URL = $dbUrl
            $env:PLATFORM_TEST_DATABASE_URL = $dbUrl
            $env:TEST_DATABASE_URL = $dbUrl
            $script:StepNote = 'throwaway PostgreSQL and Redis containers'
            & $venvPy @Arguments *>> $Log
            return $LASTEXITCODE
        }
        finally {
            & docker rm -f $redis *>> $Log
            & docker rm -f $postgres *>> $Log
            $env:PLATFORM_REDIS_URL = $previousRedisUrl
            $env:PLATFORM_DATABASE_URL = $previousDbUrl
            $env:PLATFORM_TEST_DATABASE_URL = $previousTestDbUrl
            $env:TEST_DATABASE_URL = $previousPlainTestDbUrl
        }
    }
    $lintPaths = @('monolith/application/mytutoros', 'monolith/application/mytutoros_cli', 'monolith/application/tests/platform')

    # --- backend ----------------------------------------------------------------------------------
    $pyKey = Get-RequirementsKey -Dir $req
    $venv = Join-Path $EnvRoot "py313-$pyKey"
    $venvPy = Join-Path $venv 'Scripts/python.exe'
    $venvReady = Join-Path $venv '.check-pr-ready'
    $basePython = Find-Python313
    $backendEnv = Get-BackendEnvironment -App $app -StateDir $stateDir

    $backendSteps = @(
        @{
            Name = 'import check (mytutoros resolves to this worktree)'; Directory = $worktree; LogName = 'backend-import-check.log'
            Command = {
                param($Log, $Arguments)
                $where = & $venvPy -c 'import mytutoros; print(mytutoros.__file__)' 2>&1
                $where | Out-File -LiteralPath $Log -Encoding utf8
                if ($LASTEXITCODE -ne 0) { return $LASTEXITCODE }
                $imported = [IO.Path]::GetFullPath((@($where) | Select-Object -Last 1).ToString().Trim())
                $inWorktree = $imported.StartsWith([IO.Path]::GetFullPath($app), [StringComparison]::OrdinalIgnoreCase)
                $script:StepNote = if ($inWorktree) { 'this worktree' } else { 'NOT this worktree' }
                if ($inWorktree) { return 0 }
                return 1
            }
            Arguments = @()
        },
        @{
            Name = 'ruff check (CI lint paths)'; Directory = $worktree; LogName = 'backend-ruff-check.log'
            Command = $pyCommand; Arguments = @('-m', 'ruff', 'check') + $lintPaths
        },
        @{
            Name = 'ruff format --check (same paths; pre-commit runs it)'; Directory = $worktree; LogName = 'backend-ruff-format.log'
            Command = $pyCommand; Arguments = @('-m', 'ruff', 'format', '--check') + $lintPaths
        },
        @{
            Name = 'alembic heads (exactly one head)'; Directory = $app; LogName = 'backend-alembic-heads.log'
            Command = {
                param($Log, $Arguments)
                $out = & $venvPy -m alembic -c alembic.ini heads 2>&1
                $out | Out-File -LiteralPath $Log -Encoding utf8
                if ($LASTEXITCODE -ne 0) { return $LASTEXITCODE }
                $heads = @($out | Where-Object { "$_" -match '\(head\)' })
                $script:StepNote = "$($heads.Count) head(s)"
                if ($heads.Count -eq 1) { return 0 }
                return 1
            }
            Arguments = @()
        },
        @{
            Name = "pytest, offline: $PytestPath (no PostgreSQL, no Redis; integration and redis_integration deselected)"
            Directory = $worktree; LogName = 'backend-pytest-offline.log'
            JUnitPath = (Join-Path $script:RunDir 'junit-backend-offline.xml')
            Command = $pyCommand
            Arguments = (New-PytestArguments -PytestPath $PytestPath -JUnitPath (Join-Path $script:RunDir 'junit-backend-offline.xml') -MarkerExpression 'not integration and not redis_integration')
        }
    )
    $pythonReady = $false
    if (-not $scope.RunBackend) {
        $backendSkip = Get-ScopeSkipReason 'backend'
        Write-Host "  $backendSkip`: $($backendSteps.Count + 1) backend step(s)" -ForegroundColor Yellow
        Add-SkippedStep -Group 'Backend' -Name 'Python dependencies (venv per requirements hash)' -Reason $backendSkip
        foreach ($step in $backendSteps) { Add-SkippedStep -Group 'Backend' -Name $step.Name -Reason $backendSkip }
    }
    else {
        # uv installs the same pins several times faster than pip on this machine; pip is the fallback.
        # A venv without the ready marker is completed in place, so an earlier failed install is reconciled.
        $uvExe = (Get-Command uv -ErrorAction SilentlyContinue).Source
        $install = Invoke-Step -Group 'Backend' -Name 'Python dependencies (venv per requirements hash)' -Directory $req -LogName 'backend-install.log' -Command {
            param($Log, $Arguments)
            if (Test-Path -LiteralPath $venvReady) { $script:StepNote = "cached, key $pyKey"; 'cached' | Set-Content -LiteralPath $Log; return 0 }
            if (-not $basePython) { $script:StepNote = 'Python 3.13 not found (py -3.13, or python on PATH)'; 'no Python 3.13' | Set-Content -LiteralPath $Log; return 1 }
            if (-not (Test-Path -LiteralPath $venvPy)) {
                & $basePython -m venv $venv *> $Log
                if ($LASTEXITCODE -ne 0) { return $LASTEXITCODE }
            }
            $pins = @('-r', 'full.txt', '-r', 'platform.txt', '-r', 'platform-dev.txt', 'pytest', 'pytest-asyncio')
            if ($uvExe) { & $uvExe pip install --python $venvPy @pins *>> $Log }
            else { & $venvPy -m pip install --disable-pip-version-check @pins *>> $Log }
            if ($LASTEXITCODE -ne 0) { return $LASTEXITCODE }
            New-Item -ItemType File -Path $venvReady | Out-Null
            $script:StepNote = "installed with $(if ($uvExe) { 'uv' } else { 'pip' }), key $pyKey"
            return 0
        }
        $pythonReady = $install.Status -eq 'PASS'
        foreach ($step in $backendSteps) {
            if (-not $pythonReady) { Add-SkippedStep -Group 'Backend' -Name $step.Name -Reason 'skipped: Python dependencies did not install'; continue }
            $params = @{ Group = 'Backend'; Name = $step.Name; Directory = $step.Directory; LogName = $step.LogName; Command = $step.Command; Arguments = $step.Arguments; Environment = $backendEnv }
            if ($step.JUnitPath) { $params.JUnitPath = $step.JUnitPath }
            Invoke-Step @params | Out-Null
        }
    }

    if ($Postgres) {
        $dbJUnit = Join-Path $script:RunDir 'junit-backend-postgres.xml'
        $pgStepName = 'PostgreSQL tests (-Postgres: throwaway PostgreSQL and Redis containers)'
        if (-not $scope.RunBackend) {
            Add-SkippedStep -Group 'Backend' -Name $pgStepName -Reason (Get-ScopeSkipReason 'backend')
        }
        elseif (-not $pythonReady) {
            Add-SkippedStep -Group 'Backend' -Name $pgStepName -Reason 'skipped: Python dependencies did not install'
        }
        else {
            Invoke-Step -Group 'Backend' -Name $pgStepName -Directory $worktree -LogName 'backend-pytest-postgres.log' -JUnitPath $dbJUnit -Environment $backendEnv -Command $postgresCommand -Arguments (New-PytestArguments -PytestPath $PytestPath -JUnitPath $dbJUnit -MarkerExpression 'integration and not redis_integration') | Out-Null
        }
    }

    # --- web --------------------------------------------------------------------------------------
    $webEnv = @{ CI = 'true'; NEXT_TELEMETRY_DISABLED = '1' }
    $vitestJUnit = Join-Path $script:RunDir 'junit-web-vitest.xml'
    $webDir = $web
    $webSteps = @(
        @{ Name = 'tokens:check'; Args = @('run', 'tokens:check'); Log = 'web-tokens.log' },
        @{ Name = 'contracts:check'; Args = @('run', 'contracts:check'); Log = 'web-contracts.log' },
        @{ Name = 'architecture:check (dependency-cruiser)'; Args = @('run', 'architecture:check'); Log = 'web-architecture.log' },
        @{ Name = 'boundaries:check (feature boundaries)'; Args = @('run', 'boundaries:check'); Log = 'web-boundaries.log' },
        @{ Name = 'size:check (file size budget)'; Args = @('run', 'size:check'); Log = 'web-size.log' },
        @{ Name = 'typecheck'; Args = @('run', 'typecheck'); Log = 'web-typecheck.log' },
        @{ Name = 'test:node'; Args = @('run', 'test:node'); Log = 'web-test-node.log' },
        @{
            Name = 'test:unit (vitest, memory-safe: 2 workers)'; Log = 'web-vitest.log'; JUnit = $vitestJUnit
            Args = @('run', 'test:unit', '--', '--maxWorkers=2', '--reporter=default', '--reporter=junit', "--outputFile.junit=$vitestJUnit")
        },
        @{ Name = 'lint (eslint)'; Args = @('run', 'lint'); Log = 'web-lint.log' },
        @{ Name = 'i18n:parity'; Args = @('run', 'i18n:parity'); Log = 'web-i18n-parity.log' },
        @{ Name = 'i18n:audit'; Args = @('run', 'i18n:audit'); Log = 'web-i18n-audit.log' },
        @{ Name = 'build (next build)'; Args = @('run', 'build'); Log = 'web-build.log' },
        @{ Name = 'perf:check (route budgets, after build)'; Args = @('run', 'perf:check'); Log = 'web-perf.log' }
    )
    if (-not $scope.RunWeb) {
        $webSkip = Get-ScopeSkipReason 'web'
        Write-Host "  $webSkip`: $($webSteps.Count + 1) web step(s)" -ForegroundColor Yellow
        Add-SkippedStep -Group 'Web' -Name 'npm ci --legacy-peer-deps (from package-lock.json)' -Reason $webSkip
        foreach ($step in $webSteps) { Add-SkippedStep -Group 'Web' -Name $step.Name -Reason $webSkip }
    }
    else {
        # node_modules is cached per package-lock hash under $EnvRoot and linked into the
        # worktree, the way the Python venv is cached per requirements hash. The cache holds
        # <EnvRoot>/web-<key>/node_modules so Node's walk-up always meets a real directory
        # literally named node_modules. On a miss, npm ci runs in the worktree as before.
        $npmInstall = Invoke-Step -Group 'Web' -Name 'npm ci --legacy-peer-deps (from package-lock.json)' -Directory $web -LogName 'web-npm-ci.log' -Environment $webEnv -Command {
            param($Log, $Arguments)
            $holders = @(Get-NodeModulesHolder -Roots @($web, $nodeModulesCacheRoot, $legacyNodeModulesCache))
            if ($holders.Count -gt 0) {
                $message = "A node process still holds node_modules: $(Format-NodeModulesHolder -Holders $holders). Stop it and re-run; nothing was killed."
                $script:StepNote = 'a node process still holds node_modules'
                $message | Add-Content -LiteralPath $Log
                Write-Host "  $message" -ForegroundColor Red
                return 1
            }
            $result = Enable-NodeModulesCache -WebDir $web -CacheRoot $nodeModulesCacheRoot -LegacyCacheDir $legacyNodeModulesCache -Install {
                & $invokeNpm -WorkingDirectory $web -NpmArguments $Arguments *> $Log
                return $LASTEXITCODE
            }
            switch ($result) {
                'cached' { $script:StepNote = "cached, key $nodeModulesKey"; "cached node_modules (key $nodeModulesKey)" | Set-Content -LiteralPath $Log; return 0 }
                'migrated' { $script:StepNote = "migrated the old cache layout, key $nodeModulesKey"; "migrated web-node_modules-$nodeModulesKey into web-$nodeModulesKey/node_modules" | Set-Content -LiteralPath $Log; return 0 }
                'installed' { $script:StepNote = "installed and cached, key $nodeModulesKey"; return 0 }
                'failed' { return 1 }
                default { $script:StepNote = 'npm ci passed but produced no node_modules'; 'npm ci produced no node_modules' | Add-Content -LiteralPath $Log; return 1 }
            }
        } -Arguments @('ci', '--legacy-peer-deps')
        $webReady = $npmInstall.Status -eq 'PASS'
        $buildOk = $false
        foreach ($step in $webSteps) {
            if (-not $webReady) { Add-SkippedStep -Group 'Web' -Name $step.Name -Reason 'skipped: npm ci did not finish'; continue }
            if ($step.Name -like 'perf:check*' -and -not $buildOk) { Add-SkippedStep -Group 'Web' -Name $step.Name -Reason 'skipped: build failed'; continue }
            $params = @{ Group = 'Web'; Name = $step.Name; Directory = $webDir; LogName = $step.Log; Command = $npmCommand; Arguments = $step.Args; Environment = $webEnv }
            if ($step.JUnit) { $params.JUnitPath = $step.JUnit }
            $record = Invoke-Step @params
            if ($step.Name -eq 'build (next build)') { $buildOk = $record.Status -eq 'PASS' }
        }
    }

    # --- verdict and summary ----------------------------------------------------------------------
    # Deliberate scope skips are reported as SKIP but do not fail the run; a SKIP caused by a
    # failed prerequisite still does. Every other status keeps its existing meaning.
    $failures = Get-GateFailureCount -Steps $script:Steps
    $verdict = if ($failures) { 'FAIL' } else { 'PASS' }
    $exitCode = if ($failures) { 1 } else { 0 }
    $scopeText = "changed $($changedPaths.Count) path(s) vs $baseRef; web $(if ($scope.RunWeb) { 'run' } else { 'skipped (no changes in web)' }); backend $(if ($scope.RunBackend) { 'run' } else { 'skipped (no changes in backend)' })"
    $mode = "$scopeText; pytest scope $PytestPath; " + $(if ($Postgres) { 'offline, plus PostgreSQL tests on a throwaway database (-Postgres)' } else { 'offline; PostgreSQL tests not run (add -Postgres to run them)' })
    $header = "$header`nNode $("$nodeVersion".Trim()); Python 3.13 venv (key $pyKey); $(Format-Seconds $watch.Elapsed.TotalSeconds) total"
    $summaryPath = Join-Path $script:RunDir 'summary.md'
    Write-Summary -Path $summaryPath -Title $title -Verdict $verdict -Header $header -Mode $mode
    Write-Host ''
    $scopeSkipped = @($script:Steps | Where-Object { $_.Status -eq 'SKIP' -and (Test-ScopeSkip -Note "$($_.Note)") }).Count
    $verdictDetail = "$(@($script:Steps | Where-Object Status -eq 'PASS').Count) of $($script:Steps.Count) steps passed" + $(if ($scopeSkipped) { ", $scopeSkipped skipped by scope" } else { '' })
    Write-Host "Verdict: $verdict ($verdictDetail, $(Format-Seconds $watch.Elapsed.TotalSeconds) total)" -ForegroundColor $(if ($failures) { 'Red' } else { 'Green' })
    Write-Host "Summary: $summaryPath"

    if ($Comment) {
        & gh pr comment $Number --body-file $summaryPath
        if ($LASTEXITCODE -ne 0) {
            Write-Host "The checks finished, but posting the summary on PR #$Number failed." -ForegroundColor Red
            $exitCode = 2
        }
        else { Write-Host "Posted the summary on PR #$Number." }
    }
}
catch {
    Write-Host "check-pr could not run: $($_.Exception.Message)" -ForegroundColor Red
    $exitCode = 2
}
finally {
    if ($lockOwned -and $lockFile -and (Test-Path -LiteralPath $lockFile)) { Remove-Item -LiteralPath $lockFile -Force -ErrorAction SilentlyContinue }
}
exit $exitCode
