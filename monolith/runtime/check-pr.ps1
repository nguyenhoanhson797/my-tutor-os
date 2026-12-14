<#
.SYNOPSIS
Pre-merge check for one pull request, run on this machine.

.DESCRIPTION
Checks the PR head out, detached, in a throwaway git worktree (default D:/temp/pr-check) and runs
the commands .github/workflows/ci.yml runs for the backend and the web gate, one step at a time,
with PASS, FAIL, TIMEOUT or INTERRUPTED and the duration of each. It writes a markdown summary (no machine paths, no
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
`SKIPPED (no changes in <area>)`. A diff with any path under desktop/ also runs the desktop steps:
the Electron Node suite and an import check of desktop/scripts/prepare-runtime.mjs. A deliberate
scope skip does not fail the run. The Python venv and the web node_modules live under -EnvRoot,
keyed by their requirements/package-lock hashes, and the pre-run clean never removes them.
-EnvRoot defaults to D:/temp/gate-env: a gate-only root on the worktree's drive, kept apart from the agent-shared D:/temp/pr-check-env. The one-run lock is always check-pr.lock under
D:/temp/pr-check-env, where the local gate runner looks for it.

-Tier fast|full selects how much of the gate runs. -Tier auto (the default) is fast for -Number
and full for -Ref, so a pull request gets the quick gate and a train branch or main gets the whole
one. Fast runs the cheap structural checks, an incremental typecheck, ESLint on the changed files
only, and vitest only for the specs the diff can reach; it never builds Next, never runs
perf:check and never runs the full suite. The PostgreSQL step runs in the fast tier only when the
diff touches migrations, models, repositories or db/session code (see the classifier list in
check-pr-decisions.ps1), and always in the full tier. The full tier still runs on a train branch,
on main after each merge, and before a release tag.

Exit codes: 0 = every step passed or was a deliberate scope skip (a skip is not a failure). 1 = FAIL
or INCOMPLETE. FAIL: a step failed, or was skipped because a step it needs failed. INCOMPLETE: no
step failed, but a step was killed at its deadline (TIMEOUT) or stopped after its tests
(INTERRUPTED), so the run has no verdict and cannot pass; the summary names the step. 2 = the check
could not run (bad arguments, PR not found, head moved, worktree refused, another run holds the
lock).

.PARAMETER Number
Pull request number. The check fetches refs/pull/<n>/head, so forks work.

.PARAMETER ExpectSha
Optional head commit (full or short). The check refuses to run if the PR head is not this commit.

.PARAMETER Ref
Check a branch instead of a PR (for example `main`). Nothing is posted anywhere.

.PARAMETER Tier
fast, full or auto. auto (the default) is fast for -Number and full for -Ref. fast is the
~10-minute pull-request gate; full is the whole gate for a train branch, main and release checks.

.PARAMETER Postgres
Also run the PostgreSQL-marked tests against a throwaway PostgreSQL container and Redis
container, each on a random loopback port and removed afterwards. platform.env is not used.
In the fast tier this is also chosen automatically when the diff touches the database paths.

.PARAMETER Comment
Post the summary on the PR with gh pr comment. Needs -Number.

.PARAMETER SelectionTimeoutSeconds
How long `vitest list` may take before it is killed (default 120). The selection walk has
deadlocked here with no output and no exit; past the deadline the step runs the spec files the
diff names instead, and its verdict comes from that run, never from the hung list.

.PARAMETER RunTimeoutSeconds
How long the vitest RUN itself (and its retry) may take before it is killed (default 1800, 30
minutes). The run is the expensive call and has deadlocked on this host too: PR #288's gate sat
in it with two of three worker processes already dead and 0.3-0.6 CPU-seconds per minute, and an
unbounded call held the gate's lock until a person killed it. Past the deadline the step is
recorded as a bounded timeout - never as a failed test - and the note says how many spec files
had produced a JUnit suite before the kill.

.PARAMETER PostgresPytestTimeoutSeconds
How long the PostgreSQL pytest command may run before its whole process tree is killed (default
3600, one hour, the maximum; 1 to 3600). The containers around it are outside this deadline. The
step now selects about 750 database tests: the `postgres` marker is derived from the `pg_factory`
and `planner_db` fixtures, so the ~600 tests that the old `integration`-only filter deselected run
here. Pytest's own clock read 586 s, 650 s and 2224 s in three runs of PR #289 (head a13bf743), but
those runs selected 150 tests, so 2700 s is no headroom for the wider set; the 3600 cap is the
honest default until a measured 750-test run exists. A kill is a TIMEOUT row with its elapsed
time, never a failed test, unless its JUnit report is complete, holds at least one test and names
no failure: then the row is INTERRUPTED, with the counts.

.PARAMETER OfflinePytestTimeoutSeconds
The same for the offline pytest run (default 2700, 45 minutes; 1 to 3600). The gate's own offline
step measured 12:05 (725 s) on this host with a busy disk, so 20 minutes
left too little headroom and a healthy PR on a slow day would have been reported INCOMPLETE. Naming
the whole tree (-PytestPath monolith/application/tests) is hours here, so that run reaches this
deadline and is reported as TIMEOUT unless the value is raised, up to the 3600 s cap.

.PARAMETER RuffTimeoutSeconds
The two ruff steps (default 300; 1 to 3600).

.PARAMETER AlembicTimeoutSeconds
The alembic heads step (default 300; 1 to 3600).

.PARAMETER ImportCheckTimeoutSeconds
The step that confirms mytutoros resolves to this worktree (default 300; 1 to 3600).

.PARAMETER InstallTimeoutSeconds
The Python install, the venv and the pins together (default 1800; 1 to 3600). An install killed at
its deadline leaves the Python steps skipped as "did not finish", so the run is INCOMPLETE rather
than FAIL.

.PARAMETER PytestPath
Backend test path, under monolith/application/tests. Default: monolith/application/tests/platform,
CI's backend scope, in both tiers. The whole tree, monolith/application/tests, is hours on this host
and runs only when named. Naming any path always wins.

.EXAMPLE
pwsh monolith/runtime/check-pr.ps1 -Number 107
pwsh monolith/runtime/check-pr.ps1 -Number 107 -ExpectSha 3c235cd -Postgres -Comment
pwsh monolith/runtime/check-pr.ps1 -Number 107 -Tier full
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

    # fast|full|auto. auto = fast for -Number, full for -Ref.
    [ValidateSet('auto', 'fast', 'full')]
    [string]$Tier = 'auto',

    # How long the `vitest list` selection may run before it is killed and the specs the diff
    # names are run instead. A working selection takes a few seconds here; a number large enough
    # to sit through a hang would bring back the red row this exists to prevent.
    [ValidateRange(1, 3600)]
    [int]$SelectionTimeoutSeconds = 120,

    # How long the vitest RUN (and its retry) may run before it is killed. The selection above is
    # the cheap call; this is the expensive one, and it is the one that hung on 2026-12-04: PR #288's
    # fast-tier gate entered the step at about 09:47, two of three worker processes died when free
    # RAM fell to 529 MB, and the surviving parent then sat at 0.3-0.6 CPU-seconds per minute with
    # no output and no exit. Nothing bounded it, so it held D:/temp/pr-check-env/check-pr.lock until
    # a person killed it at 10:04 and the gate produced no verdict.
    #
    # 1800 s is chosen against the slowest vitest runs seen on this host, with room for a loaded
    # machine: the web suite at 2 workers has taken 3:32 to 6:15 in recent gates, and the full 173-file
    # suite at 3 workers took 514 s. The slowest of those is 6:15 (375 s), so 30 minutes is nearly five
    # times the slowest observed run; a run past 30 minutes is deadlocked (the incident's own signature
    # was under 1 CPU-second per minute, not slowness) rather than merely slow, and killing it then still
    # leaves the JUnit evidence it wrote. The pytest steps have deadlines of their own, below.
    # Invoke-BoundedCommand caps its own parameter at 3600, so the range here ends there too.
    [ValidateRange(1, 3600)]
    [int]$RunTimeoutSeconds = 1800,

    # Deadlines for the backend steps. A step past its deadline has its whole process tree killed and
    # is recorded as TIMEOUT, or as INTERRUPTED when its JUnit report is complete and clean (see
    # Invoke-LoggedBoundedCommand and Resolve-PytestStepStatus). The defaults are set against the runs
    # measured on this host: the slowest PostgreSQL pytest session of PR #289 took 2224 s on pytest's
    # own clock for 150 selected tests, and that step now selects about 750 (the derived `postgres`
    # marker), so its default is the 3600 cap; the offline run took 725 s on a loaded host.
    [ValidateRange(1, 3600)]
    [int]$PostgresPytestTimeoutSeconds = 3600,

    [ValidateRange(1, 3600)]
    [int]$OfflinePytestTimeoutSeconds = 2700,

    [ValidateRange(1, 3600)]
    [int]$RuffTimeoutSeconds = 300,

    [ValidateRange(1, 3600)]
    [int]$AlembicTimeoutSeconds = 300,

    [ValidateRange(1, 3600)]
    [int]$ImportCheckTimeoutSeconds = 300,

    [ValidateRange(1, 3600)]
    [int]$InstallTimeoutSeconds = 1800,

    [Parameter(ParameterSetName = 'Pr')]
    [switch]$Comment,

    # Which backend tests to run. The default is CI's backend scope,
    # monolith/application/tests/platform. The whole tree is opt-in (-PytestPath
    # monolith/application/tests) because on this host it is I/O-bound at about eight hours, and
    # starting it by accident costs an hour before anyone notices.
    [ValidatePattern('^monolith/application/tests(/[A-Za-z0-9_./-]+)?$')]
    [string]$PytestPath = 'monolith/application/tests/platform',

    [string]$WorktreePath = 'D:/temp/pr-check',
    [string]$ReportRoot = 'D:/temp/pr-check-reports',
    # A private root no agent workspace links into. The shared D: cache that they junction their
    # node_modules to is what made the holder check refuse the gate. It must sit on the
    # worktree's drive: a junction across drives makes webpack emit './C:/...' requests that cannot
    # resolve (the #345 regression). The startup check below refuses a cross-drive pair.
    [string]$EnvRoot = 'D:/temp/gate-env'
)

$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
if ($PytestPath -match '(^|/)\.\.(/|$)') { Write-Host "check-pr could not run: -PytestPath must not contain '..'." -ForegroundColor Red; exit 2 }

# Scope, cache-key, Docker and verdict decisions live in their own file so they can be tested
# without running a check: see check-pr-decisions.tests.ps1.
. (Join-Path $PSScriptRoot 'check-pr-decisions.ps1')

# The gate's node_modules junction and webpack's relative requests need the worktree and
# the cache root on one drive. A cross-drive pair fails the web build with './C:/...' requests, so
# refuse before anything is created or linked.
if (-not (Test-GateRootsOnOneDrive -EnvRoot $EnvRoot -WorktreePath $WorktreePath)) {
    Write-Host ("check-pr could not run: -EnvRoot {0} and -WorktreePath {1} are on different drives. Put -EnvRoot on the worktree's drive; the default D:/temp/gate-env matches the default D:/temp/pr-check." -f $EnvRoot, $WorktreePath) -ForegroundColor Red
    exit 2
}

# The parameter set is known here, so auto resolves once and every later decision uses the
# resolved value. -Ref is the full gate unless -Tier fast is explicit.
$resolvedTier = Resolve-GateTier -Tier $Tier -ParameterSet $PSCmdlet.ParameterSetName
# CI's backend scope is the default in both tiers: a run that quietly starts the whole offline tree
# costs hours on this host. A caller that names -PytestPath always wins, in either tier.
$PytestPath = Resolve-PytestPath -PytestPath $PytestPath -Explicit $PSBoundParameters.ContainsKey('PytestPath')

# Workflow steps this check does not run, and why. Printed in every summary.
$NotRun = @(
    'ci.yml `images` (release images): not run. Docker image builds run on manual dispatch or on tags, not per PR.',
    'ci.yml backend `pip install -e monolith/application --no-deps`: replaced by PYTHONPATH on the checked-out worktree, so the console entry point is not installed. The tests import the package directly.',
    'deploy-checks.yml (shellcheck, Compose config, Caddyfile validation): not run. shellcheck is not installed on this Windows host, and the Caddy step pulls an image.',
    'dependency-audit.yml (pip-audit, npm audit): not run. It queries live advisory databases, so a PR can fail without any change to it; run it on its own schedule.',
    'image-vulnerability-scan.yml (Trivy): not run. It builds the API image and reports only, without a gate.',
    'Tests marked redis_integration: not run by this gate (they need MYTUTOROS_TEST_REDIS_URL). CI Backend platform tests runs them against its Redis service.'
)

$script:Steps = [System.Collections.Generic.List[object]]::new()
$script:StepNote = ''
# Set by a step that was killed at a deadline rather than finishing. A bounded timeout is not a
# failed test, so the step's status becomes TIMEOUT instead of FAIL: the summary then cannot read
# as "the PR broke something" when what happened is that the machine ran out of time or memory.
$script:StepTimedOut = $false
# The deadline (in seconds) that killed the current step, so that step's note can name it.
$script:StepTimeoutSeconds = 0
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
# A report a killed process left half-written is not a reason to lose the whole run: the parse is
# guarded and an unreadable file reads as "no test counts", which the caller reports as such.
function Read-JUnit([string]$Path) {
    if (-not (Test-Path -LiteralPath $Path)) { return $null }
    try { [xml]$report = Get-Content -LiteralPath $Path -Raw }
    catch { return $null }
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

# The suite names in a JUnit report: one per test file that actually ran. This is what the
# selected-vs-run count compares against. A half-written report (the vitest run was killed at its
# deadline) yields whatever suites are complete; it must not throw the gate out of the step.
function Get-JUnitSuiteNames([string]$Path) {
    if (-not (Test-Path -LiteralPath $Path)) { return @() }
    try { [xml]$report = Get-Content -LiteralPath $Path -Raw }
    catch { return @() }
    return @($report.SelectNodes('//testsuite') | ForEach-Object { [string]$_.name } | Where-Object { $_ })
}

# Runs vitest with a selection count around it: what was selected, what actually produced a JUnit
# suite, and why anything is missing. A selected spec with no suite, or any unhandled error, fails
# the step; a worker start-up timeout retries once with only the files that did not start, and
# files the forks retry still leaves unstarted get one last attempt under the threads pool. The
# row note names the pool the files ran under.
# The selection call itself is bounded by -SelectionTimeoutSeconds: a hung `vitest list` is killed
# and the diff-named specs are run instead, so a hang can never become the step's verdict.
# The RUN and its retry are bounded by -RunTimeoutSeconds. They are the expensive calls and the
# ones that deadlocked on 2026-12-04: PR #288's gate lost two worker processes to low
# free RAM, the surviving parent went to 0.3-0.6 CPU-seconds per minute, and with no deadline the
# step held the gate's lock until a person killed it. A run killed at that deadline is recorded as
# a bounded timeout (the caller's step status is TIMEOUT), never as a test failure: the machine
# running out of memory is not evidence the PR broke a test.
function Invoke-VitestGate {
    param(
        [Parameter(Mandatory)][string]$Log,
        [Parameter(Mandatory)][string]$Node,
        [Parameter(Mandatory)][string]$VitestBin,
        [Parameter(Mandatory)][string]$JUnitPath,
        [string]$Changed,
        [switch]$ChangedMode,
        [string[]]$ChangedSources = @(),
        [Parameter(Mandatory)][int]$Workers,
        [ValidateRange(1, 3600)][int]$SelectionTimeoutSeconds = 120,
        [ValidateRange(1, 3600)][int]$RunTimeoutSeconds = 1800
    )
    $listJson = Join-Path $script:RunDir 'vitest-selected.json'
    $retryJUnit = Join-Path $script:RunDir 'junit-web-vitest-retry.xml'
    $fallbackJUnit = Join-Path $script:RunDir 'junit-web-vitest-threads.xml'
    $workerArg = "--maxWorkers=$Workers"
    $selected = @()
    $fallback = $false
    $fallbackNote = ''
    $selectionTimedOut = $false
    $selectionTimeoutNote = ''

    # Selection first, from vitest itself, so the same graph decides both calls. In the fast tier a
    # base commit that is no longer in the repository cannot be diffed at all, and vitest would
    # report that as an empty selection, so say it here rather than passing a zero off as "clean".
    if ($ChangedMode -and -not $Changed) {
        "no base commit is available, so the changed-file selection could not be computed" | Set-Content -LiteralPath $Log
    }
    else {
        Remove-Item -LiteralPath $listJson -Force -ErrorAction SilentlyContinue
        $listArgs = @('list', '--filesOnly', '--json', $listJson)
        if ($Changed) { $listArgs += "--changed=$Changed" }
        "`$ vitest $($listArgs -join ' ')" | Set-Content -LiteralPath $Log
        # Bounded on purpose. This walk deadlocks here: the process stays alive at ~3 s CPU with no
        # delta and writes neither output nor JSON, so an unbounded call holds the gate's lock
        # until someone kills it, and that kill is then recorded as "vitest list exited 1" - a red
        # row that is not a test result. Past the deadline the list is killed and the decision
        # falls through to the diff, which is what Get-VitestSelectionVerdict already knows how to
        # classify; the step's verdict then comes from running those specs, never from the list.
        $list = Invoke-BoundedCommand -FilePath $Node -Arguments (@($VitestBin) + $listArgs) -TimeoutSeconds $SelectionTimeoutSeconds
        $list.Output | Add-Content -LiteralPath $Log
        if ($list.TimedOut) {
            $selectionTimedOut = $true
            $selectionTimeoutNote = Get-VitestTimeoutNote -TimeoutSeconds $SelectionTimeoutSeconds
            "$selectionTimeoutNote; classifying the selection from the diff alone" | Add-Content -LiteralPath $Log
        }
        elseif ($list.ExitCode -ne 0) { $script:StepNote = "vitest list exited $($list.ExitCode)"; return $list.ExitCode }
        elseif (-not (Test-Path -LiteralPath $listJson)) { $script:StepNote = 'vitest list wrote no JSON file'; return 1 }
        else {
            $selected = @((Get-Content -LiteralPath $listJson -Raw | ConvertFrom-Json) | ForEach-Object { "$($_.file)" } | Where-Object { $_ })
            "selected $($selected.Count) spec file(s)" | Add-Content -LiteralPath $Log
            $selected | ForEach-Object { "  $_" } | Add-Content -LiteralPath $Log
        }
    }

    if ($ChangedMode) {
        $selection = Get-VitestSelectionVerdict -Selected $selected.Count -ChangedSources $ChangedSources
        "changed-file selection: $($selection.Action)" | Add-Content -LiteralPath $Log
        if ($selection.Reason) { $selection.Reason | Add-Content -LiteralPath $Log }
        if ($selection.Action -eq 'fail') {
            # A timed-out selection is not a test failure; name the hang next to the verdict.
            $script:StepNote = if ($selectionTimedOut) { "$($selection.Reason); $selectionTimeoutNote" } else { $selection.Reason }
            return 1
        }
        if ($selection.Action -eq 'skip') {
            "nothing to run: $($selection.Reason)" | Add-Content -LiteralPath $Log
            $script:StepNote = if ($selectionTimedOut) { "$($selection.Reason); $selectionTimeoutNote" } else { $selection.Reason }
            return 0
        }
        if ($selection.Action -eq 'fallback') {
            $selected = @($selection.Specs)
            $fallback = $true
            $fallbackNote = if ($selectionTimedOut) {
                Get-VitestTimeoutNote -TimeoutSeconds $SelectionTimeoutSeconds -FallbackCount $selected.Count
            }
            else { $selection.Reason }
            "falling back to the $($selected.Count) spec file(s) the diff names" | Add-Content -LiteralPath $Log
        }
    }
    elseif ($selectionTimedOut) {
        # Without -Changed there is no diff to fall back to: the run below covers the whole suite,
        # and the note has to carry the timeout so nobody reads the empty selection as a clean list.
        $fallbackNote = $selectionTimeoutNote
    }

    $script:StepTimedOut = $false
    $runArgs = @('run', $workerArg, '--reporter=default', '--reporter=junit', "--outputFile.junit=$JUnitPath")
    # In the fallback after a timeout the specs below are the complete list, and --changed would
    # send vitest through the same module-graph walk that just hung; the answer is already known,
    # so the run does not ask the question again.
    if ($Changed -and -not $selectionTimedOut) { $runArgs += "--changed=$Changed" }
    if ($fallback) { $runArgs += $selected }
    "`$ vitest $($runArgs -join ' ')" | Add-Content -LiteralPath $Log
    # Bounded on purpose, and for the same reason as the selection call above: this is the call
    # that actually runs the suite, and on 2026-12-04 it deadlocked here after two of three worker
    # processes died. A killed run is classified as a timeout below, never as a failed
    # test; the output file is what it wrote before the deadline, so the JUnit suites it did produce
    # are still counted as partial evidence.
    $run = Invoke-BoundedCommand -FilePath $Node -Arguments (@($VitestBin) + $runArgs) -TimeoutSeconds $RunTimeoutSeconds -WorkingDirectory (Get-Location).ProviderPath
    $runOutput = @($run.Output)
    $code = $run.ExitCode
    $runOutput | Add-Content -LiteralPath $Log
    if ($run.TimedOut) {
        $script:StepTimedOut = $true
        "vitest run exceeded $($RunTimeoutSeconds)s and was killed; classifying it as a bounded timeout, not a test result" | Add-Content -LiteralPath $Log
    }

    $ran = @(Get-JUnitSuiteNames -Path $JUnitPath)
    $comparison = Compare-SpecSelection -Selected $selected -Ran $ran
    "ran $($comparison.RanCount) of $($comparison.SelectedCount) selected spec file(s)" | Add-Content -LiteralPath $Log

    if ($run.TimedOut) {
        # Partial evidence, stated as partial: whatever suites the JUnit file holds are counted and
        # named, and the note says the row means "the step ran out of time", not "a test failed".
        $script:StepNote = Get-VitestRunTimeoutNote -TimeoutSeconds $RunTimeoutSeconds `
            -RanSpecs $comparison.RanCount -SelectedSpecs $comparison.SelectedCount
        if ($fallbackNote) { $script:StepNote += "; $fallbackNote" }
        return 1
    }

    $signals = Get-VitestFailureSignals -Text (($runOutput | Out-String))
    $missing = @($comparison.Missing)
    $missingAtFirst = $missing.Count
    $retried = $false
    $retrySignals = [pscustomobject]@{ UnhandledErrors = $false; WorkerStartTimeout = $false }
    if ($missing.Count -gt 0 -and $signals.WorkerStartTimeout) {
        $retried = $true
        "worker start-up timeout; retrying $($missing.Count) file(s) that did not start" | Add-Content -LiteralPath $Log
        Remove-Item -LiteralPath $retryJUnit -Force -ErrorAction SilentlyContinue
        $retryArgs = @('run', $workerArg, '--reporter=default', '--reporter=junit', "--outputFile.junit=$retryJUnit") + $missing
        "`$ vitest $($retryArgs -join ' ')" | Add-Content -LiteralPath $Log
        # The retry is bounded by the same deadline as the first run: it runs the same suite on the
        # same host, and leaving it unbounded would put the hang right back behind a second call.
        $retry = Invoke-BoundedCommand -FilePath $Node -Arguments (@($VitestBin) + $retryArgs) -TimeoutSeconds $RunTimeoutSeconds -WorkingDirectory (Get-Location).ProviderPath
        $retryOutput = @($retry.Output)
        $retryCode = $retry.ExitCode
        $retryOutput | Add-Content -LiteralPath $Log
        if ($retry.TimedOut) {
            $script:StepTimedOut = $true
            "the retry exceeded $($RunTimeoutSeconds)s and was killed; classifying it as a bounded timeout, not a test result" | Add-Content -LiteralPath $Log
            $retryRanPartial = @(Get-JUnitSuiteNames -Path $retryJUnit)
            $script:StepNote = Get-VitestRunTimeoutNote -TimeoutSeconds $RunTimeoutSeconds `
                -RanSpecs $retryRanPartial.Count -SelectedSpecs $missing.Count -Attempt 'the vitest retry'
            if ($fallbackNote) { $script:StepNote += "; $fallbackNote" }
            return 1
        }
        $retryRan = @(Get-JUnitSuiteNames -Path $retryJUnit)
        $retryComparison = Compare-SpecSelection -Selected $missing -Ran $retryRan
        $missing = @($retryComparison.Missing)
        "retry ran $($retryComparison.RanCount) of $($retryComparison.SelectedCount) file(s) that did not start" | Add-Content -LiteralPath $Log
        $retrySignals = Get-VitestFailureSignals -Text (($retryOutput | Out-String))
        # The retry is the last word on the files it covers. The first run exits nonzero when a
        # worker never starts, so keeping that code would fail the step even after the retry ran
        # every missing file; the problems below still fail it when anything is still wrong.
        $code = $retryCode
    }

    # Last attempt, under a different pool: when the forks retry still left files unstarted, the
    # threads pool runs just those files. Forks workers are child processes and are what fails to
    # start when free RAM is short; threads workers are lighter to bring up. The decision is pure
    # and tested in check-pr-decisions.tests.ps1; this block only runs the command and counts
    # suites, bounded by the same deadline as the runs above.
    $poolFallbackRan = $false
    $missingAfterForksRetry = 0
    $poolFallbackSignals = [pscustomobject]@{ UnhandledErrors = $false; WorkerStartTimeout = $false }
    $poolDecision = Get-VitestPoolFallbackDecision -Retried:$retried -MissingCount $missing.Count
    if ($poolDecision.Run) {
        $poolFallbackRan = $true
        $missingAfterForksRetry = $missing.Count
        "threads-pool fallback; retrying $($missing.Count) file(s) the forks retry left unstarted" | Add-Content -LiteralPath $Log
        Remove-Item -LiteralPath $fallbackJUnit -Force -ErrorAction SilentlyContinue
        $fallbackArgs = @('run', '--pool=threads', $workerArg, '--reporter=default', '--reporter=junit', "--outputFile.junit=$fallbackJUnit") + $missing
        "`$ vitest $($fallbackArgs -join ' ')" | Add-Content -LiteralPath $Log
        $fallbackRun = Invoke-BoundedCommand -FilePath $Node -Arguments (@($VitestBin) + $fallbackArgs) -TimeoutSeconds $RunTimeoutSeconds -WorkingDirectory (Get-Location).ProviderPath
        $fallbackOutput = @($fallbackRun.Output)
        $fallbackOutput | Add-Content -LiteralPath $Log
        if ($fallbackRun.TimedOut) {
            $script:StepTimedOut = $true
            "the threads-pool fallback exceeded $($RunTimeoutSeconds)s and was killed; classifying it as a bounded timeout, not a test result" | Add-Content -LiteralPath $Log
            $fallbackRanPartial = @(Get-JUnitSuiteNames -Path $fallbackJUnit)
            $script:StepNote = Get-VitestRunTimeoutNote -TimeoutSeconds $RunTimeoutSeconds `
                -RanSpecs $fallbackRanPartial.Count -SelectedSpecs $missing.Count -Attempt 'the threads-pool fallback'
            if ($fallbackNote) { $script:StepNote += "; $fallbackNote" }
            return 1
        }
        $fallbackRan = @(Get-JUnitSuiteNames -Path $fallbackJUnit)
        $fallbackComparison = Compare-SpecSelection -Selected $missing -Ran $fallbackRan
        $missing = @($fallbackComparison.Missing)
        "threads-pool fallback ran $($fallbackComparison.RanCount) of $($fallbackComparison.SelectedCount) file(s) the forks retry left unstarted" | Add-Content -LiteralPath $Log
        $poolFallbackSignals = Get-VitestFailureSignals -Text (($fallbackOutput | Out-String))
        # The fallback is the last word on the files it covers, the same rule as the retry above.
        $code = $fallbackRun.ExitCode
    }

    $problems = [System.Collections.Generic.List[string]]::new()
    if ($missing.Count -gt 0) {
        $shown = ($missing | Select-Object -First 8) -join ', '
        if ($missing.Count -gt 8) { $shown += ", and $($missing.Count - 8) more" }
        $problems.Add("selected $($comparison.SelectedCount) spec file(s), ran $($comparison.RanCount); missing $($missing.Count): $shown")
    }
    # An unhandled error from the timed-out worker is forgiven only when a later attempt covered
    # every missing file and neither that attempt nor the forks retry logged one. Anything else
    # is a real unhandled error.
    $unhandledForgiven = ($retried -or $poolFallbackRan) -and $missing.Count -eq 0 -and -not $retrySignals.UnhandledErrors -and -not $poolFallbackSignals.UnhandledErrors
    if ($signals.UnhandledErrors -and -not $unhandledForgiven) {
        $problems.Add('vitest reported Unhandled Errors')
    }
    if ($signals.WorkerStartTimeout -and -not $retried) {
        $problems.Add('vitest printed a worker start-up timeout')
    }
    elseif ($poolFallbackRan -and $poolFallbackSignals.WorkerStartTimeout) {
        $problems.Add('the threads-pool fallback also hit a worker start-up timeout')
    }
    elseif ($retried -and -not $poolFallbackRan -and $retrySignals.WorkerStartTimeout) {
        $problems.Add('the retry also hit a worker start-up timeout')
    }
    if ($problems.Count -gt 0) {
        $script:StepNote = "ran $($comparison.RanCount) of $($comparison.SelectedCount) selected spec file(s); " + (@($problems) -join '; ')
        if ($fallbackNote) { $script:StepNote += "; $fallbackNote" }
        if ($poolFallbackRan) { $script:StepNote += "; threads-pool fallback (pool threads) ran $missingAfterForksRetry file(s) the forks retry left unstarted" }
        return 1
    }
    $script:StepNote = "ran $($comparison.RanCount) of $($comparison.SelectedCount) selected spec file(s)"
    if ($fallbackNote) { $script:StepNote += "; $fallbackNote" }
    if ($retried) { $script:StepNote += "; worker start-up timeout; retried $missingAtFirst file(s) that did not start" }
    if ($poolFallbackRan) {
        $script:StepNote += "; threads-pool fallback (pool threads) ran the $missingAfterForksRetry file(s) the forks retry left unstarted, all ran"
    }
    elseif ($retried) { $script:StepNote += ", all ran under pool forks" }
    else { $script:StepNote += "; pool forks" }
    return $code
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

# Environment for web and desktop steps: an ALLOWLIST, not a blocklist (audit #93). These steps
# run PR npm installs and JS tests on the operator host, so the launching shell's whole
# environment must not reach them - a shell carrying gh/cloud/npm tokens would hand them to
# install/test code. Every inherited variable not named here is cleared ($null, which
# Invoke-Step and the web-step jobs apply as a delete); only the host tooling facts Node/npm
# and their child processes genuinely need survive, plus the step's explicit variables:
#   PATH/TEMP/TMP   tool resolution and scratch space
#   SystemRoot/windir/SystemDrive/OS/ComSpec/PATHEXT   Windows process creation and cmd shims
#   USERPROFILE/HOMEDRIVE/HOMEPATH/HOME/APPDATA/LOCALAPPDATA   home resolution for the npm cache
#   NUMBER_OF_PROCESSORS/PROCESSOR_ARCHITECTURE   host facts some Node tooling falls back to
function Get-AllowlistedStepEnvironment([hashtable]$Explicit = @{}) {
    $allow = @(
        'PATH', 'TEMP', 'TMP',
        'SystemRoot', 'windir', 'SystemDrive', 'OS', 'ComSpec', 'PATHEXT',
        'USERPROFILE', 'HOMEDRIVE', 'HOMEPATH', 'HOME', 'APPDATA', 'LOCALAPPDATA',
        'NUMBER_OF_PROCESSORS', 'PROCESSOR_ARCHITECTURE'
    )
    $processVars = [Environment]::GetEnvironmentVariables('Process')
    $vars = @{}
    foreach ($key in $processVars.Keys) {
        if ($allow -contains $key) { $vars[[string]$key] = $processVars[$key] }
        else { $vars[[string]$key] = $null }
    }
    foreach ($key in $Explicit.Keys) { $vars[$key] = $Explicit[$key] }
    return $vars
}

# Item 201: arm periodic faulthandler dumps in the gate venv so the next offline-pytest exit hang
# names its thread by itself (the hang seen once on 2026-12-06 left a complete JUnit and, killed
# ten minutes later, no dump to read). The sitecustomize written here is inert unless
# MYTUTOROS_GATE_FAULTHANDLER_DUMP is set, which only the offline pytest step sets (see the backend
# loop), so CI, the other steps and ordinary venv use are unaffected. Every python in the venv
# (the pytest controller and any xdist workers) then dumps all thread tracebacks to that per-run
# file every MYTUTOROS_GATE_FAULTHANDLER_SECONDS seconds (60), and Invoke-Step prunes the file
# when a clean short run never fired it. Written into the venv at gate time, so a cached venv
# gains it without being rebuilt.
function Write-GateFaulthandlerSitecustomize([string]$Venv) {
    $sitePackages = Join-Path $Venv 'Lib\site-packages'
    if (-not (Test-Path -LiteralPath $sitePackages)) { return }
    $expected = @'
# Written by monolith/runtime/check-pr.ps1 (item 201). Inert unless the gate sets
# MYTUTOROS_GATE_FAULTHANDLER_DUMP for one step; CI and ordinary runs never set it.
import os as _os

_gate_dump = _os.environ.get("MYTUTOROS_GATE_FAULTHANDLER_DUMP", "").strip()
if _gate_dump:
    try:
        import faulthandler as _faulthandler

        _gate_fh = open(_gate_dump, "a", buffering=1, encoding="utf-8", errors="replace")
        _faulthandler.enable(_gate_fh, all_threads=True)
        _gate_seconds = int(_os.environ.get("MYTUTOROS_GATE_FAULTHANDLER_SECONDS", "60") or "60")
        if _gate_seconds > 0:
            _faulthandler.dump_traceback_later(_gate_seconds, repeat=True, file=_gate_fh)
    except Exception:
        pass
'@
    $path = Join-Path $sitePackages 'sitecustomize.py'
    $current = if (Test-Path -LiteralPath $path) { [IO.File]::ReadAllText($path) } else { $null }
    if ($current -ne $expected) { [IO.File]::WriteAllText($path, $expected) }
}

# A command run under its own deadline and logged the way the steps log: its output goes to LogPath
# (replacing it, or appended with -Append). A kill at the deadline takes the whole process tree, is
# noted in the log, and marks the step TIMEOUT through $script:StepTimedOut. It returns the exit code,
# or $null when the deadline killed the command; -PassThru returns the whole result instead.
function Invoke-LoggedBoundedCommand {
    param(
        [Parameter(Mandatory)][string]$FilePath,
        [string[]]$Arguments = @(),
        [Parameter(Mandatory)][string]$LogPath,
        [Parameter(Mandatory)][ValidateRange(1, 3600)][int]$TimeoutSeconds,
        [switch]$Append,
        [switch]$PassThru
    )
    $run = Invoke-BoundedCommand -FilePath $FilePath -Arguments $Arguments -TimeoutSeconds $TimeoutSeconds -WorkingDirectory (Get-Location).ProviderPath -ReportPath ([string]$script:StepJUnitPath)
    $lines = [System.Collections.Generic.List[string]]::new()
    $lines.AddRange([string[]]@($run.Output))
    if ($run.ExitAfterReport) {
        $lines.Add("the JUnit report was complete and clean, and the process was still alive $($script:StepExitGraceSeconds)s later after $($run.ElapsedSeconds)s; the process tree was killed")
        $script:StepTimedOut = $true
        $script:StepExitAfterReport = $true
    }
    elseif ($run.TimedOut) {
        $lines.Add("killed at the $($TimeoutSeconds)s deadline after $($run.ElapsedSeconds)s; the process tree was killed")
        $script:StepTimedOut = $true
        $script:StepTimeoutSeconds = $TimeoutSeconds
    }
    if ($Append) { [IO.File]::AppendAllLines($LogPath, [string[]]$lines.ToArray()) }
    else { [IO.File]::WriteAllLines($LogPath, [string[]]$lines.ToArray()) }
    if ($PassThru) { return $run }
    if ($run.TimedOut) { return $null }
    return $run.ExitCode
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
        [string]$JUnitPath,
        # A pytest step: its status comes from its JUnit report (Resolve-PytestStepStatus), not from the
        # exit code alone.
        [switch]$PytestJUnit
    )
    $logPath = Join-Path $script:RunDir $LogName
    $script:StepNote = ''
    $script:StepTimedOut = $false
    $script:StepTimeoutSeconds = 0
    $script:StepExitAfterReport = $false
    $script:StepExitGraceSeconds = 60
    $script:StepJUnitPath = if ($PytestJUnit -and $JUnitPath) { $JUnitPath } else { '' }
    $saved = @{}
    foreach ($key in $Environment.Keys) {
        $saved[$key] = [Environment]::GetEnvironmentVariable($key, 'Process')
        # A $null value must DELETE the variable: PowerShell converts $null to '' for the
        # string parameter, which would leave a present-but-empty variable behind.
        if ($null -eq $Environment[$key]) { Remove-Item -LiteralPath "Env:$key" -ErrorAction SilentlyContinue }
        else { [Environment]::SetEnvironmentVariable($key, $Environment[$key], 'Process') }
    }
    # A report left by an earlier run must never be read as this run's evidence.
    if ($PytestJUnit -and $JUnitPath) { Remove-Item -LiteralPath $JUnitPath -Force -ErrorAction SilentlyContinue }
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
        foreach ($key in $saved.Keys) {
            if ($null -eq $saved[$key]) { Remove-Item -LiteralPath "Env:$key" -ErrorAction SilentlyContinue }
            else { [Environment]::SetEnvironmentVariable($key, $saved[$key], 'Process') }
        }
        $timer.Stop()
        $script:StepJUnitPath = ''
    }
    # Item 201: a step armed with a faulthandler dump path (the offline pytest step) leaves its
    # periodic thread dump in the run folder. An empty file means the arm never fired (a clean
    # short run), so it is pruned and the run holds no dump file; a kept dump is named in the note.
    $dumpPath = $Environment['MYTUTOROS_GATE_FAULTHANDLER_DUMP']
    if ($dumpPath -and (Test-Path -LiteralPath $dumpPath)) {
        $dumpItem = Get-Item -LiteralPath $dumpPath
        if ($dumpItem.Length -eq 0) { Remove-Item -LiteralPath $dumpPath -Force }
        else { $script:StepNote += "faulthandler dump kept: $(Split-Path -Leaf $dumpPath) ($($dumpItem.Length) bytes)" }
    }
    $tests = if ($JUnitPath) { Read-JUnit $JUnitPath } else { $null }
    if ($PytestJUnit) {
        # The report's own counts (its suite attributes), judged by the rule in Resolve-PytestStepStatus.
        $totals = if ($JUnitPath) { Get-JUnitTotals -Path $JUnitPath } else { $null }
        $status = Resolve-PytestStepStatus -TimedOut $script:StepTimedOut -ExitCode $code -Totals $totals
        $statusNote = Get-PytestStepNote -Status $status -Totals $totals -ExitCode $code -TimeoutSeconds $script:StepTimeoutSeconds -ExitAfterReport:$script:StepExitAfterReport -ExitGraceSeconds $script:StepExitGraceSeconds
    }
    else {
        $failedTests = if ($tests) { [int]$tests.Failed } else { 0 }
        $status = Resolve-StepStatus -TimedOut $script:StepTimedOut -ExitCode $code -FailedTests $failedTests
        $statusNote = if ($tests -and $tests.Total -gt 0 -and -not $script:StepTimedOut) { (@("$($tests.Passed) passed", "$($tests.Failed) failed", "$($tests.Skipped) skipped") -join ', ') } else { '' }
        if ($status -eq 'TIMEOUT' -and $script:StepTimeoutSeconds -gt 0) { $statusNote = Get-BoundedStepTimeoutNote -TimeoutSeconds $script:StepTimeoutSeconds }
    }
    # A step that did not finish keeps its note and names its log. A timeout's note is its deadline,
    # plus what its report held when a readable one was written; it never reads as a clean "0 passed".
    if ($status -eq 'TIMEOUT' -or $status -eq 'INTERRUPTED') {
        $script:StepNote = (@($statusNote, $script:StepNote, "see $LogName") | Where-Object { $_ }) -join '; '
    }
    elseif ($status -eq 'FAIL') {
        $script:StepNote = (@($statusNote, $script:StepNote) | Where-Object { $_ }) -join '; '
        # A failure with no test counts (lint, build, a tool that did not start) points at its log.
        if ($script:StepNote -notmatch 'passed, \d+ failed') { $script:StepNote = (@($script:StepNote, "exit $code; see $LogName") | Where-Object { $_ }) -join '; ' }
    }
    else {
        $script:StepNote = (@($statusNote, $script:StepNote) | Where-Object { $_ }) -join '; '
    }
    $record = [pscustomobject]@{
        Group   = $Group
        Name    = $Name
        Status  = $status
        Seconds = [math]::Round($timer.Elapsed.TotalSeconds, 1)
        Log     = $LogName
        Note    = $script:StepNote
        # A timed-out step's partial report is not used to name failing tests: a vitest worker killed
        # mid-suite can record failures the kill caused, and the summary must not list those as the
        # PR's fault. A pytest report that parses was written when its session ended, so its failures are real.
        Failing = if ($tests -and $status -ne 'TIMEOUT') { $tests.Failing } else { @() }
    }
    $script:Steps.Add($record)
    Write-StepLine $record
    return $record
}

# A step record, shared by the sequential and the parallel runner so the summary, the verdict and
# the printed line cannot drift between them.
function New-StepRecord([string]$Group, [string]$Name, [string]$Status, [double]$Seconds, [string]$LogName, [string]$Note) {
    return [pscustomobject]@{
        Group   = $Group
        Name    = $Name
        Status  = $Status
        Seconds = [math]::Round($Seconds, 1)
        Log     = $LogName
        Note    = $Note
        Failing = @()
    }
}

# One npm step in a background job. Jobs get their own process, so the environment is set inside
# the job rather than around the call. The portable Node and npm-cli paths are passed in because
# a job does not inherit this script's variables.
function Start-WebStepJob {
    param(
        [Parameter(Mandatory)][string]$Group,
        [Parameter(Mandatory)][object]$Step,
        [Parameter(Mandatory)][string]$Directory,
        [hashtable]$Environment = @{},
        [Parameter(Mandatory)][string]$Node,
        [Parameter(Mandatory)][string]$NpmCli,
        [Parameter(Mandatory)][string]$EslintBin,
        [Parameter(Mandatory)][string]$NodeDirectory,
        [int]$Index = 0
    )
    $logPath = Join-Path $script:RunDir $Step.Log
    $job = Start-Job -ScriptBlock {
        param($NodePath, $NpmCliPath, $EslintPath, $NodeDir, $WorkingDirectory, $LogPath, $Arguments, $EnvironmentPairs, $Kind)
        foreach ($key in $EnvironmentPairs.Keys) {
            # A $null value deletes the variable (the allowlist table's scrub entries);
            # PowerShell would otherwise convert it to an empty string and leave the
            # variable present-but-empty, as Invoke-Step's restore path also guards.
            if ($null -eq $EnvironmentPairs[$key]) { Remove-Item -LiteralPath "Env:$key" -ErrorAction SilentlyContinue }
            else { [Environment]::SetEnvironmentVariable($key, $EnvironmentPairs[$key], 'Process') }
        }
        $env:PATH = "$NodeDir;$env:PATH"
        Push-Location -LiteralPath $WorkingDirectory
        try {
            if ($Kind -eq 'eslint') { & $NodePath $EslintPath @Arguments *> $LogPath }
            else { & $NodePath $NpmCliPath @Arguments *> $LogPath }
            $code = $LASTEXITCODE
        }
        finally { Pop-Location }
        if ($null -eq $code) { $code = 1 }
        [pscustomobject]@{ Code = [int]$code }
    } -ArgumentList $Node, $NpmCli, $EslintBin, $NodeDirectory, $Directory, $logPath, $Step.Args, $Environment, $Step.Kind
    return [pscustomobject]@{
        Group   = $Group
        Step    = $Step
        Index   = $Index
        LogName = $Step.Log
        Job     = $job
        Started = [Diagnostics.Stopwatch]::StartNew()
    }
}

# Waits for one job, records it, and returns the record. The step's own exit code is the status;
# the log file holds the diagnostics, exactly as for a sequential step.
function Complete-WebStepJob {
    param([Parameter(Mandatory)][object]$Entry)
    Wait-Job -Job $Entry.Job | Out-Null
    $output = @(Receive-Job -Job $Entry.Job -ErrorAction SilentlyContinue)
    Remove-Job -Job $Entry.Job -Force
    $code = ($output | Where-Object { $_ -and $_.PSObject.Properties['Code'] } | Select-Object -Last 1).Code
    if ($null -eq $code) { $code = 1 }
    $status = if ([int]$code -eq 0) { 'PASS' } else { 'FAIL' }
    $note = if ($status -eq 'FAIL') { "exit $code; see $($Entry.LogName)" } else { '' }
    $record = New-StepRecord -Group $Entry.Group -Name $Entry.Step.Name -Status $status -Seconds $Entry.Started.Elapsed.TotalSeconds -LogName $Entry.LogName -Note $note
    Write-StepLine $record
    return $record
}

# Runs memory-light npm steps with at most $Width in flight. The records are returned in the
# declaration order, not the completion order, so the summary reads the same as a sequential run.
function Invoke-WebStepGroup {
    param(
        [Parameter(Mandatory)][string]$Group,
        [Parameter(Mandatory)][object[]]$Steps,
        [Parameter(Mandatory)][string]$Directory,
        [hashtable]$Environment = @{},
        [Parameter(Mandatory)][string]$Node,
        [Parameter(Mandatory)][string]$NpmCli,
        [Parameter(Mandatory)][string]$EslintBin,
        [Parameter(Mandatory)][string]$NodeDirectory,
        [int]$Width = 2
    )
    if ($Width -lt 1) { $Width = 1 }
    $queue = [System.Collections.Generic.Queue[object]]::new()
    for ($i = 0; $i -lt $Steps.Count; $i++) { $queue.Enqueue([pscustomobject]@{ Step = $Steps[$i]; Index = $i }) }
    $active = [System.Collections.Generic.List[object]]::new()
    $completed = [System.Collections.Generic.List[object]]::new()
    while ($queue.Count -gt 0 -or $active.Count -gt 0) {
        while ($active.Count -lt $Width -and $queue.Count -gt 0) {
            $next = $queue.Dequeue()
            $active.Add((Start-WebStepJob -Group $Group -Step $next.Step -Directory $Directory -Environment $Environment -Node $Node -NpmCli $NpmCli -EslintBin $EslintBin -NodeDirectory $NodeDirectory -Index $next.Index))
        }
        $finished = Wait-Job -Job @($active | ForEach-Object { $_.Job }) -Any
        foreach ($job in @($finished)) {
            $entry = $active | Where-Object { $_.Job.Id -eq $job.Id } | Select-Object -First 1
            if ($entry) {
                $completed.Add([pscustomobject]@{ Index = $entry.Index; Record = (Complete-WebStepJob -Entry $entry) })
                [void]$active.Remove($entry)
            }
        }
    }
    $ordered = @($completed | Sort-Object Index | ForEach-Object { $_.Record })
    foreach ($record in $ordered) { $script:Steps.Add($record) }
    return $ordered
}

function Add-SkippedStep([string]$Group, [string]$Name, [string]$Reason) {    $record = [pscustomobject]@{ Group = $Group; Name = $Name; Status = 'SKIP'; Seconds = 0; Log = ''; Note = $Reason; Failing = @() }
    $script:Steps.Add($record)
    Write-StepLine $record
}

function Write-StepLine($record) {
    $color = switch ($record.Status) { 'PASS' { 'Green' } 'FAIL' { 'Red' } 'TIMEOUT' { 'Magenta' } default { 'Yellow' } }
    Write-Host ('  {0,-4}  {1,-72} {2,8}  {3}' -f $record.Status, $record.Name, (Format-Seconds $record.Seconds), $record.Note) -ForegroundColor $color
}

function Write-Summary([string]$Path, [string]$Title, [string]$Verdict, [string]$Header, [string]$Mode) {
    $lines = [System.Collections.Generic.List[string]]::new()
    $verdictDetail = Get-VerdictDetail -Steps $script:Steps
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
        if ($step.Note -match '^(?:JUnit )?(\d+ passed, \d+ failed, \d+ skipped)') { $tests = $Matches[1]; $note = ($step.Note -replace '^(?:JUnit )?\d+ passed, \d+ failed, \d+ skipped;?\s*', '') } else { $note = $step.Note }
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
    Write-Host "EnvRoot $EnvRoot (console and local log only; summary.md does not print it)" -ForegroundColor DarkGray
    # The lock stays at the fixed path the local gate runners read, whatever -EnvRoot is.
    $lockFile = Get-GateLockFile
    New-Item -ItemType Directory -Force -Path (Split-Path -Parent $lockFile) | Out-Null
    if (Test-Path -LiteralPath $lockFile) {
        $held = Get-Content -LiteralPath $lockFile -Raw | ConvertFrom-Json
        if ($held.pid -and (Get-Process -Id $held.pid -ErrorAction SilentlyContinue)) {
            throw "Another check-pr run is active (pid $($held.pid)). Wait for it to finish."
        }
        Remove-Item -LiteralPath $lockFile -Force
    }
    Set-Content -LiteralPath $lockFile -Value (@{ pid = $PID; started = (Get-Date).ToString('o') } | ConvertTo-Json -Compress) -Encoding utf8
    $lockOwned = $true

    # Free RAM at the moment this run owns the machine. Vitest forks and the parallel web steps are
    # sized from it, so a loaded host runs fewer workers instead of thrashing on the page file.
    $freeMemoryMB = 2048
    try {
        $osInfo = Get-CimInstance Win32_OperatingSystem -ErrorAction Stop
        $freeMemoryMB = [int]($osInfo.FreePhysicalMemory / 1024)
    }
    catch { }
    $logicalProcessors = [Environment]::ProcessorCount
    $vitestWorkers = Get-VitestWorkerCount -FreeMemoryMB $freeMemoryMB -LogicalProcessors $logicalProcessors
    $parallelWidth = Get-ParallelWidth -FreeMemoryMB $freeMemoryMB -LogicalProcessors $logicalProcessors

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
    $desktop = Join-Path $worktree 'desktop'
    $req = Join-Path $app 'requirements'
    $webNodeModules = Join-Path $web 'node_modules'
    $nodeModulesKey = Get-NodeModulesKey -LockPath (Join-Path $web 'package-lock.json')
    $nodeModulesCacheRoot = Get-NodeModulesCacheRoot -EnvRoot $EnvRoot -Key $nodeModulesKey
    $legacyNodeModulesCache = Get-LegacyNodeModulesCachePath -EnvRoot $EnvRoot -Key $nodeModulesKey
    $nextCacheRoot = Get-NextCacheRoot -EnvRoot $EnvRoot -Key $nodeModulesKey
    $nextCacheLink = Join-Path $web '.next/cache'
    $typecheckCacheDir = Join-Path $EnvRoot ("typecheck-" + (Get-TypecheckCacheKey -LockPath (Join-Path $web 'package-lock.json') -TsconfigPath (Join-Path $web 'tsconfig.json')))
    $typecheckCacheFile = Join-Path $typecheckCacheDir 'tsconfig.tsbuildinfo'

    # A node process from an earlier run can still hold a .node binding in the worktree or the
    # cache; unlinking it later fails with EPERM. Fail here, naming the process, instead.
    $nodeModulesRoots = @($worktree, $nodeModulesCacheRoot, $legacyNodeModulesCache)
    Assert-NoNodeModulesHolder -Roots $nodeModulesRoots

    # The web node_modules lives in the cache under $EnvRoot and is linked into the worktree.
    # Drop the link before the clean so the clean cannot walk into the cache; -e keeps a
    # leftover real tree from being deleted one file at a time (npm ci replaces it on a miss).
    [void](Remove-DirectoryLink -Path $webNodeModules)
    # The desktop suite's node_modules is the same kind of junction into its own cache.
    [void](Remove-DirectoryLink -Path (Join-Path $desktop 'node_modules'))
    # The Next filesystem cache is a junction the full-tier build creates; remove it before the
    # clean for the same reason (the clean must not walk into the cache).
    [void](Remove-DirectoryLink -Path $nextCacheLink)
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

    # The tier decides the step list; these decisions decide its inputs. All are pure, apart from
    # the existence check that keeps deleted files out of the ESLint command line, and tested in
    # check-pr-decisions.tests.ps1.
    $postgresDecision = Get-PostgresDecision -Tier $resolvedTier -Paths $changedPaths -Force:$Postgres
    $desktopDecision = Get-DesktopDecision -Paths $changedPaths
    $eslintPaths = @(Get-EslintPaths -Paths $changedPaths -Root $web)
    # The changed-file ESLint cache lives under EnvRoot, so the pre-run clean cannot remove it.
    # Get-EslintCacheFile carries the key layout and why the strategy is content; see the step.
    $eslintCacheFile = Get-EslintCacheFile -EnvRoot $EnvRoot -LockKey $nodeModulesKey -Paths $eslintPaths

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
    Write-Host "  changed $($changedPaths.Count) path(s) vs $baseRef; web $(if ($scope.RunWeb) { 'run' } else { 'skipped (no changes in web)' }); backend $(if ($scope.RunBackend) { 'run' } else { 'skipped (no changes in backend)' }); desktop $(if ($desktopDecision.Run) { 'run' } else { 'skipped (no changes in desktop)' })"
    Write-Host ''

    # --- commands shared by the steps -------------------------------------------------------------
    # Each backend command runs under its own deadline, and a kill takes its whole process tree (see
    # Invoke-LoggedBoundedCommand). The backend steps below use these two.
    $ruffCommand = { param($Log, $Arguments) Invoke-LoggedBoundedCommand -FilePath $venvPy -Arguments $Arguments -LogPath $Log -TimeoutSeconds $RuffTimeoutSeconds }
    $offlinePytestCommand = { param($Log, $Arguments) Invoke-LoggedBoundedCommand -FilePath $venvPy -Arguments $Arguments -LogPath $Log -TimeoutSeconds $OfflinePytestTimeoutSeconds }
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
        $previousMailpitRequired = $env:MAILPIT_REQUIRED
        $previousMailpitSmtpPort = $env:MAILPIT_SMTP_PORT
        $previousMailpitApiUrl = $env:MAILPIT_API_URL
        $mailpit = "mtos-pr-check-mailpit-$suffix"
        try {
            & docker run -d --rm --name $redis -p '127.0.0.1::6379' redis:7.4-alpine *> $Log
            if ($LASTEXITCODE -ne 0) { return $LASTEXITCODE }
            $mapping = "$(& docker port $redis 6379 2>$null | Select-Object -First 1)"
            if ($mapping -notmatch ':(\d+)\s*$') { 'could not read the throwaway Redis port' | Add-Content -LiteralPath $Log; return 1 }
            $redisPort = $Matches[1]
            # A throwaway Mailpit on random loopback ports: the mail tests read these and fail,
            # never skip, when the sink is missing (MAILPIT_REQUIRED). The fixed 51025/58025 ports
            # are not used, since a forwarder left on them answered the probe and refused the send.
            & docker run -d --rm --name $mailpit -p '127.0.0.1::1025' -p '127.0.0.1::8025' axllent/mailpit:v1.22.3 *>> $Log
            if ($LASTEXITCODE -ne 0) { 'could not start the throwaway Mailpit container' | Add-Content -LiteralPath $Log; return 1 }
            $smtpMapping = "$(& docker port $mailpit 1025 2>$null | Select-Object -First 1)"
            $apiMapping = "$(& docker port $mailpit 8025 2>$null | Select-Object -First 1)"
            if ($smtpMapping -notmatch ':(\d+)\s*$') { 'could not read the throwaway Mailpit SMTP port' | Add-Content -LiteralPath $Log; return 1 }
            $mailSmtpPort = $Matches[1]
            if ($apiMapping -notmatch ':(\d+)\s*$') { 'could not read the throwaway Mailpit API port' | Add-Content -LiteralPath $Log; return 1 }
            $mailApiUrl = "http://127.0.0.1:$($Matches[1])"
            $answered = $false
            for ($attempt = 0; $attempt -lt 30 -and -not $answered; $attempt++) {
                if ("$(& docker exec $redis redis-cli ping 2>$null | Select-Object -Last 1)".Trim() -eq 'PONG') { $answered = $true } else { Start-Sleep -Seconds 1 }
            }
            if (-not $answered) { 'the throwaway Redis did not answer PING' | Add-Content -LiteralPath $Log; return 1 }

            # The throwaway database is discarded after the run, so crash durability buys nothing and
            # the container's overlay filesystem is the wrong place for its data. The pg_factory
            # fixture creates the foundation tables anew for each test (about 30 CREATE TABLEs), and
            # on this host that is seconds per test on the overlay against 170 ms on tmpfs; with fsync
            # on the step sat at 2 transactions per 30 s. So the data directory lives in RAM and
            # nothing outlives the container.
            #
            # Two measurements shape the flags. A 1 GB tmpfs lost the server twice ("server closed
            # the connection unexpectedly", then "FATAL: the database system is in recovery mode"):
            # the default max_wal_size is 1 GB, the same ceiling as that mount, and a full PGDATA
            # kills PostgreSQL. The mount is 3 GB (sparse; only used pages count) and WAL is bounded
            # well inside it. Then a connection left idle in transaction by a test held a
            # ShareRowExclusiveLock on platform_tenants while another connection's INSERT waited,
            # and nothing timed out: the step froze for 16 minutes. The 60 s timeout turns that
            # into a named failing test instead of a frozen gate.
            & docker run -d --rm --name $postgres -e "POSTGRES_USER=$pgUser" -e "POSTGRES_PASSWORD=$pgPassword" -e "POSTGRES_DB=$pgDb" -p '127.0.0.1::5432' --tmpfs /var/lib/postgresql/data:rw,size=3g postgres:16.6-bookworm -c fsync=off -c synchronous_commit=off -c full_page_writes=off -c max_wal_size=256MB -c min_wal_size=64MB -c idle_in_transaction_session_timeout=60s *> $Log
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
            "throwaway PostgreSQL: image postgres:16.6-bookworm, container $postgres, 127.0.0.1:$pgPort, database $pgDb, data on tmpfs (3g), durability off (fsync, synchronous_commit, full_page_writes), WAL capped at 256MB, idle transactions killed after 60s" | Add-Content -LiteralPath $Log
            "throwaway Redis: image redis:7.4-alpine, container $redis, 127.0.0.1:$redisPort" | Add-Content -LiteralPath $Log
            "throwaway Mailpit: image axllent/mailpit:v1.22.3, container $mailpit, SMTP 127.0.0.1:$mailSmtpPort, API $mailApiUrl" | Add-Content -LiteralPath $Log
            $dbUrl = "postgresql+psycopg://${pgUser}:${pgPassword}@127.0.0.1:${pgPort}/${pgDb}"
            $env:MAILPIT_REQUIRED = '1'
            $env:MAILPIT_SMTP_PORT = $mailSmtpPort
            $env:MAILPIT_API_URL = $mailApiUrl
            $env:PLATFORM_REDIS_URL = "redis://127.0.0.1:$redisPort/0"
            $env:PLATFORM_DATABASE_URL = $dbUrl
            $env:PLATFORM_TEST_DATABASE_URL = $dbUrl
            $env:TEST_DATABASE_URL = $dbUrl
            $script:StepNote = 'throwaway PostgreSQL and Redis containers'
            return Invoke-LoggedBoundedCommand -FilePath $venvPy -Arguments $Arguments -LogPath $Log -TimeoutSeconds $PostgresPytestTimeoutSeconds -Append
        }
        finally {
            & docker rm -f $mailpit *>> $Log
            & docker rm -f $redis *>> $Log
            $env:MAILPIT_REQUIRED = $previousMailpitRequired
            $env:MAILPIT_SMTP_PORT = $previousMailpitSmtpPort
            $env:MAILPIT_API_URL = $previousMailpitApiUrl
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
    # What the installer puts in the venv, named explicitly the way pytest already was: the hashed
    # lock (Get-VenvPins) plus the exact-pinned test tools (Get-TestToolPins); see
    # check-pr-decisions.ps1 for why xdist and the hashes are named there. The marker names this
    # combined list, so a venv built by an older list is completed once instead of being trusted
    # because its folder exists.
    $pins = @(Get-VenvPins) + @(Get-TestToolPins)
    $pinHash = [Security.Cryptography.SHA256]::HashData([Text.Encoding]::UTF8.GetBytes(($pins -join '|')))
    $pinKey = -join ($pinHash[0..3] | ForEach-Object { $_.ToString('x2') })
    $venvReady = Join-Path $venv ".check-pr-ready-$pinKey"
    $basePython = Find-Python313
    $backendEnv = Get-BackendEnvironment -App $app -StateDir $stateDir

    $backendSteps = @(
        @{
            Name = 'import check (mytutoros resolves to this worktree)'; Directory = $worktree; LogName = 'backend-import-check.log'
            Command = {
                param($Log, $Arguments)
                $run = Invoke-LoggedBoundedCommand -FilePath $venvPy -Arguments @('-c', 'import mytutoros; print(mytutoros.__file__)') -LogPath $Log -TimeoutSeconds $ImportCheckTimeoutSeconds -PassThru
                if ($run.TimedOut) { return $null }
                if ($run.ExitCode -ne 0) { return $run.ExitCode }
                $printed = @($run.Output | Where-Object { "$_" -match '\.py\s*$' }) | Select-Object -Last 1
                if (-not $printed) { $script:StepNote = 'no module path printed'; return 1 }
                $imported = [IO.Path]::GetFullPath("$printed".Trim())
                $inWorktree = $imported.StartsWith([IO.Path]::GetFullPath($app), [StringComparison]::OrdinalIgnoreCase)
                $script:StepNote = if ($inWorktree) { 'this worktree' } else { 'NOT this worktree' }
                if ($inWorktree) { return 0 }
                return 1
            }
            Arguments = @()
        },
        @{
            Name = 'ruff check (CI lint paths)'; Directory = $worktree; LogName = 'backend-ruff-check.log'
            Command = $ruffCommand; Arguments = @('-m', 'ruff', 'check') + $lintPaths
        },
        @{
            Name = 'ruff format --check (same paths; pre-commit runs it)'; Directory = $worktree; LogName = 'backend-ruff-format.log'
            Command = $ruffCommand; Arguments = @('-m', 'ruff', 'format', '--check') + $lintPaths
        },
        @{
            Name = 'alembic heads (exactly one head)'; Directory = $app; LogName = 'backend-alembic-heads.log'
            Command = {
                param($Log, $Arguments)
                $run = Invoke-LoggedBoundedCommand -FilePath $venvPy -Arguments @('-m', 'alembic', '-c', 'alembic.ini', 'heads') -LogPath $Log -TimeoutSeconds $AlembicTimeoutSeconds -PassThru
                if ($run.TimedOut) { return $null }
                if ($run.ExitCode -ne 0) { return $run.ExitCode }
                $heads = @($run.Output | Where-Object { "$_" -match '\(head\)' })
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
            PytestJUnit = $true
            FaulthandlerDump = $true
            Command = $offlinePytestCommand
            Arguments = (New-PytestArguments -PytestPath $PytestPath -JUnitPath (Join-Path $script:RunDir 'junit-backend-offline.xml') -MarkerExpression 'not integration and not redis_integration')
        },
        @{
            Name = 'agent manifest (generated file matches git ls-files)'; Directory = $worktree; LogName = 'backend-agent-manifest.log'
            Command = $offlinePytestCommand
            Arguments = @('-m', 'pytest', '-q', 'agent/tests/test_manifest.py')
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
        # One budget for the install, the venv and the pins together. Each call gets what is left of it.
        $installDeadline = [DateTime]::UtcNow.AddSeconds($InstallTimeoutSeconds)
        $install = Invoke-Step -Group 'Backend' -Name 'Python dependencies (venv per requirements hash)' -Directory $req -LogName 'backend-install.log' -Command {
            param($Log, $Arguments)
            if (Test-Path -LiteralPath $venvReady) { $script:StepNote = "cached, key $pyKey"; 'cached' | Set-Content -LiteralPath $Log; return 0 }
            if (-not $basePython) { $script:StepNote = 'Python 3.13 not found (py -3.13, or python on PATH)'; 'no Python 3.13' | Set-Content -LiteralPath $Log; return 1 }
            if (-not (Test-Path -LiteralPath $venvPy)) {
                $made = Invoke-LoggedBoundedCommand -FilePath $basePython -Arguments @('-m', 'venv', $venv) -LogPath $Log -TimeoutSeconds (Get-RemainingSeconds -Deadline $installDeadline)
                if ($null -eq $made -or $made -ne 0) { return $made }
            }
            # Two calls: the lock installs hash-checked, and --require-hashes would demand hashes
            # for the test tools in the same call, so they install second from their exact pins.
            $pinSets = @()
            $pinSets += ,@(Get-VenvPins)
            $pinSets += ,@(Get-TestToolPins)
            foreach ($pinSet in $pinSets) {
                $pinCode = if ($uvExe) {
                    Invoke-LoggedBoundedCommand -FilePath $uvExe -Arguments (@('pip', 'install', '--python', $venvPy) + $pinSet) -LogPath $Log -TimeoutSeconds (Get-RemainingSeconds -Deadline $installDeadline) -Append
                } else {
                    Invoke-LoggedBoundedCommand -FilePath $venvPy -Arguments (@('-m', 'pip', 'install', '--disable-pip-version-check') + $pinSet) -LogPath $Log -TimeoutSeconds (Get-RemainingSeconds -Deadline $installDeadline) -Append
                }
                if ($null -eq $pinCode -or $pinCode -ne 0) { return $pinCode }
            }
            New-Item -ItemType File -Path $venvReady | Out-Null
            $script:StepNote = "installed with $(if ($uvExe) { 'uv' } else { 'pip' }), key $pyKey"
            return 0
        }
        $pythonReady = $install.Status -eq 'PASS'
        # Why the Python steps did not run: a failed install, or an install killed at its deadline.
        $pythonSkip = Get-PythonSkipReason -InstallStatus $install.Status
        if ($pythonReady) { Write-GateFaulthandlerSitecustomize -Venv $venv }
        foreach ($step in $backendSteps) {
            if (-not $pythonReady) { Add-SkippedStep -Group 'Backend' -Name $step.Name -Reason $pythonSkip; continue }
            $stepEnv = $backendEnv
            if ($step.FaulthandlerDump) {
                $stepEnv = $backendEnv.Clone()
                $stepEnv['MYTUTOROS_GATE_FAULTHANDLER_DUMP'] = Join-Path $script:RunDir 'faulthandler-offline.log'
                $stepEnv['MYTUTOROS_GATE_FAULTHANDLER_SECONDS'] = '60'
            }
            $params = @{ Group = 'Backend'; Name = $step.Name; Directory = $step.Directory; LogName = $step.LogName; Command = $step.Command; Arguments = $step.Arguments; Environment = $stepEnv }
            if ($step.JUnitPath) { $params.JUnitPath = $step.JUnitPath }
            if ($step.PytestJUnit) { $params.PytestJUnit = $true }
            Invoke-Step @params | Out-Null
        }
    }

    if ($postgresDecision.Run) {
        $dbJUnit = Join-Path $script:RunDir 'junit-backend-postgres.xml'
        $pgStepName = 'PostgreSQL tests (throwaway PostgreSQL and Redis containers)'
        if (-not $scope.RunBackend) {
            Add-SkippedStep -Group 'Backend' -Name $pgStepName -Reason (Get-ScopeSkipReason 'backend')
        }
        elseif (-not $pythonReady) {
            Add-SkippedStep -Group 'Backend' -Name $pgStepName -Reason $pythonSkip
        }
        else {
            # Every test that can use the database, not only the ones marked `integration`. The
            # `planner_db` and `pg_factory` fixtures skip without a URL (tests/platform/conftest.py)
            # and those tests were never annotated, so the old `integration`-only filter deselected
            # them silently: 39 files and about 600 tests, including every lesson-thread test. That
            # conftest now derives a `postgres` marker from the fixture, so this step selects them
            # without anyone annotating each test. CI runs them too: it sets
            # PLATFORM_TEST_DATABASE_URL and uses no marker filter. The offline step keeps its own
            # filter (no integration, and no database), where those tests skip.
            $postgresStep = Invoke-Step -Group 'Backend' -Name $pgStepName -Directory $worktree -LogName 'backend-pytest-postgres.log' -JUnitPath $dbJUnit -PytestJUnit -Environment $backendEnv -Command $postgresCommand -Arguments (New-PytestArguments -PytestPath $PytestPath -JUnitPath $dbJUnit -MarkerExpression '(postgres or integration) and not redis_integration')
            if ($postgresStep.Note) { $postgresStep.Note = "$($postgresStep.Note); $($postgresDecision.Reason)" }
            else { $postgresStep.Note = $postgresDecision.Reason }
        }
    }
    else {
        if (-not $scope.RunBackend) {
            Add-SkippedStep -Group 'Backend' -Name 'PostgreSQL tests (throwaway PostgreSQL and Redis containers)' -Reason (Get-ScopeSkipReason 'backend')
        }
        else {
            Add-SkippedStep -Group 'Backend' -Name 'PostgreSQL tests (throwaway PostgreSQL and Redis containers)' -Reason "SKIPPED ($($postgresDecision.Reason))"
        }
    }

    # --- web --------------------------------------------------------------------------------------
    $webEnv = Get-AllowlistedStepEnvironment -Explicit @{ CI = 'true'; NEXT_TELEMETRY_DISABLED = '1' }
    $vitestJUnit = Join-Path $script:RunDir 'junit-web-vitest.xml'
    $webDir = $web
    $nodeDirectory = Split-Path -Parent $nodeExe
    $npmCli = Join-Path $nodeDirectory 'node_modules/npm/bin/npm-cli.js'
    # ESLint is run directly, not through an npm script: the gate checks out the PR head, which
    # does not contain this change, so it cannot rely on a new package.json script existing there.
    $eslintBin = Join-Path $web 'node_modules/eslint/bin/eslint.js'
    $eslintCommand = {
        param($Log, $Arguments)
        & $nodeExe $eslintBin @Arguments *> $Log
        return $LASTEXITCODE
    }
    $vitestBin = Join-Path $web 'node_modules/vitest/vitest.mjs'
    # Both tiers count selection against the JUnit suites; only the fast one filters by --changed.
    # The base commit is a fetch from minutes earlier and main is rewritten here often enough that
    # the commit can be gone from this repository when vitest asks for it. Check it first, because
    # vitest treats a base it cannot diff as "nothing changed" and would hand back an empty
    # selection as a success (see Get-VitestSelectionVerdict).
    $vitestChangedBase = ''
    if ($resolvedTier -eq 'fast' -and $baseSha) {
        & git -C $worktree rev-parse --verify --quiet "$baseSha^{commit}" *> $null
        if ($LASTEXITCODE -eq 0) { $vitestChangedBase = $baseSha }
        else { Write-Host "  note: base $($baseSha.Substring(0, 12)) cannot be resolved in the worktree; the changed-file selection cannot be computed." -ForegroundColor Yellow }
    }
    $vitestFastCommand = {
        param($Log, $Arguments)
        Invoke-VitestGate -Log $Log -Node $nodeExe -VitestBin $vitestBin -JUnitPath $vitestJUnit -Changed $vitestChangedBase -ChangedMode -ChangedSources $eslintPaths -Workers $vitestWorkers -SelectionTimeoutSeconds $SelectionTimeoutSeconds -RunTimeoutSeconds $RunTimeoutSeconds
    }
    $vitestFullCommand = {
        param($Log, $Arguments)
        Invoke-VitestGate -Log $Log -Node $nodeExe -VitestBin $vitestBin -JUnitPath $vitestJUnit -Workers $vitestWorkers -SelectionTimeoutSeconds $SelectionTimeoutSeconds -RunTimeoutSeconds $RunTimeoutSeconds
    }
    # The incremental typecheck needs scripts/typecheck.mjs to honour MYTUTOROS_TYPECHECK_CACHE.
    # A PR cut before that change lands still runs the same check, just without the cache; the
    # step name says which one it is instead of claiming a cache that is not there.
    $typecheckScript = Join-Path $web 'scripts/typecheck.mjs'
    $typecheckCacheSupported = (Test-Path -LiteralPath $typecheckScript) -and [bool](Select-String -Path $typecheckScript -Pattern 'MYTUTOROS_TYPECHECK_CACHE' -Quiet)
    $typecheckStepName = if ($typecheckCacheSupported) { 'typecheck (incremental, cached)' } else { 'typecheck (no cache in this tree yet)' }
    $vitestWorkersText = "$vitestWorkers worker(s) from $freeMemoryMB MB free"
    $vitestFastName = if ($baseSha) { "test:unit (vitest --changed vs $baseRef, $vitestWorkersText)" } else { "test:unit (vitest, no base diff: full selection, $vitestWorkersText)" }
    $fullWebSteps = @(
        @{ Name = 'tokens:check'; Args = @('run', 'tokens:check'); Log = 'web-tokens.log' },
        @{ Name = 'contracts:check'; Args = @('run', 'contracts:check'); Log = 'web-contracts.log' },
        @{ Name = 'architecture:check (dependency-cruiser)'; Args = @('run', 'architecture:check'); Log = 'web-architecture.log' },
        @{ Name = 'boundaries:check (feature boundaries)'; Args = @('run', 'boundaries:check'); Log = 'web-boundaries.log' },
        @{ Name = 'size:check (file size budget)'; Args = @('run', 'size:check'); Log = 'web-size.log' },
        @{ Name = 'typecheck'; Args = @('run', 'typecheck'); Log = 'web-typecheck.log' },
        @{ Name = 'test:node'; Args = @('run', 'test:node'); Log = 'web-test-node.log' },
        @{ Name = "test:unit (vitest, $vitestWorkersText)"; Log = 'web-vitest.log'; JUnit = $vitestJUnit; Kind = 'vitest'; Args = @() },
        @{ Name = 'lint (eslint)'; Args = @('run', 'lint'); Log = 'web-lint.log' },
        @{ Name = 'i18n:parity'; Args = @('run', 'i18n:parity'); Log = 'web-i18n-parity.log' },
        @{ Name = 'i18n:audit'; Args = @('run', 'i18n:audit'); Log = 'web-i18n-audit.log' },
        @{ Name = 'build (next build, .next/cache keyed by lockfile)'; Args = @('run', 'build'); Log = 'web-build.log' },
        @{ Name = 'perf:check (route budgets, after build)'; Args = @('run', 'perf:check'); Log = 'web-perf.log' }
    )
    $fastWebSteps = @(
        @{ Name = 'tokens:check'; Args = @('run', 'tokens:check'); Log = 'web-tokens.log' },
        @{ Name = 'contracts:check'; Args = @('run', 'contracts:check'); Log = 'web-contracts.log' },
        @{ Name = 'architecture:check (dependency-cruiser)'; Args = @('run', 'architecture:check'); Log = 'web-architecture.log' },
        @{ Name = 'boundaries:check (feature boundaries)'; Args = @('run', 'boundaries:check'); Log = 'web-boundaries.log' },
        @{ Name = 'size:check (file size budget)'; Args = @('run', 'size:check'); Log = 'web-size.log' },
        @{ Name = 'test:node'; Args = @('run', 'test:node'); Log = 'web-test-node.log' },
        @{ Name = $typecheckStepName; Args = @('run', 'typecheck'); Log = 'web-typecheck.log' },
        @{ Name = 'i18n:parity'; Args = @('run', 'i18n:parity'); Log = 'web-i18n-parity.log' },
        @{ Name = 'i18n:audit'; Args = @('run', 'i18n:audit'); Log = 'web-i18n-audit.log' },
        @{
            Name = $vitestFastName; Log = 'web-vitest.log'; JUnit = $vitestJUnit; Kind = 'vitest'; Args = @()
        }
    )
    if ($resolvedTier -eq 'fast' -and $eslintPaths.Count -gt 0) {
        # ESLint's own result cache, keyed by the lockfile and the exact changed-file set. A repeat
        # run of the same head lints nothing again; --cache-strategy content is what keeps that
        # honest when the checkout rewrites every file's timestamp.
        $eslintArgs = @('--cache', '--cache-location', $eslintCacheFile, '--cache-strategy', 'content') + $eslintPaths
        $fastWebSteps = @($fastWebSteps | ForEach-Object { $_ }) + @(
            @{ Name = "lint (eslint, $($eslintPaths.Count) changed file(s), cached)"; Args = $eslintArgs; Log = 'web-lint.log'; Kind = 'eslint' }
        )
    }
    $webSteps = if ($resolvedTier -eq 'full') { $fullWebSteps } else { $fastWebSteps }
    # Fast-tier execution order: the memory-light checks share one wave, typecheck and the changed
    # lint share the next, vitest runs alone last. Full tier keeps today's sequential order.
    $fastLightNames = @('tokens:check', 'contracts:check', 'architecture:check (dependency-cruiser)', 'boundaries:check (feature boundaries)', 'size:check (file size budget)', 'test:node', 'i18n:parity', 'i18n:audit')
    # typecheck and the changed-file lint are the two heavy steps; they share the second wave.
    $isFastHeavyStep = { param($stepName) $stepName -like 'typecheck*' -or $stepName -like 'lint*' }
    # The build step uses the lockfile-keyed Next cache; every other step uses the plain npm command.
    $buildCommand = {
        param($Log, $Arguments)
        New-Item -ItemType Directory -Force -Path $nextCacheRoot | Out-Null
        $nextDir = Split-Path -Parent $nextCacheLink
        New-Item -ItemType Directory -Force -Path $nextDir | Out-Null
        [void](Remove-DirectoryLink -Path $nextCacheLink)
        if (Test-Path -LiteralPath $nextCacheLink) { Remove-Item -LiteralPath $nextCacheLink -Recurse -Force }
        New-Item -ItemType Junction -Path $nextCacheLink -Target $nextCacheRoot | Out-Null
        & $invokeNpm -WorkingDirectory $web -NpmArguments $Arguments *> $Log
        return $LASTEXITCODE
    }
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
            $result = Enable-NodeModulesCache -WebDir $web -CacheRoot $nodeModulesCacheRoot -LegacyCacheDir $legacyNodeModulesCache -RequiredBinaries $script:WebRequiredBinaries -RequiredPackages $script:WebRequiredPackages -Install {
                & $invokeNpm -WorkingDirectory $web -NpmArguments $Arguments *> $Log
                return $LASTEXITCODE
            }
            switch ($result) {
                'cached' { $script:StepNote = "cached, key $nodeModulesKey"; "cached node_modules (key $nodeModulesKey)" | Set-Content -LiteralPath $Log; return 0 }
                'migrated' { $script:StepNote = "migrated the old cache layout, key $nodeModulesKey"; "migrated web-node_modules-$nodeModulesKey into web-$nodeModulesKey/node_modules" | Set-Content -LiteralPath $Log; return 0 }
                'installed' { $script:StepNote = "installed and cached, key $nodeModulesKey"; return 0 }
                'failed' { return 1 }
                'cache-move-failed' { $script:CacheMoveFailed = $true; $script:StepNote = "npm ci exit 0; moving node_modules into the cache failed: $script:CacheMoveError"; "npm ci finished (exit 0); moving node_modules into the cache failed: $script:CacheMoveError" | Add-Content -LiteralPath $Log; return 1 }
                default { $script:StepNote = 'npm ci passed but produced no node_modules'; 'npm ci produced no node_modules' | Add-Content -LiteralPath $Log; return 1 }
            }
        } -Arguments @('ci', '--legacy-peer-deps')
        $webReady = $npmInstall.Status -eq 'PASS'
        $buildOk = $false
        if (-not $webReady) {
            $webUnfinished = if ($script:CacheMoveFailed) { 'skipped: npm ci exit 0, the node_modules cache move failed' } else { 'skipped: npm ci did not finish' }
            foreach ($step in $webSteps) { Add-SkippedStep -Group 'Web' -Name $step.Name -Reason $webUnfinished }
        }
        elseif ($resolvedTier -eq 'full') {
            foreach ($step in $webSteps) {
                if ($step.Name -like 'perf:check*' -and -not $buildOk) { Add-SkippedStep -Group 'Web' -Name $step.Name -Reason 'skipped: build failed'; continue }
                $stepCommand = if ($step.Kind -eq 'vitest') { $vitestFullCommand } elseif ($step.Name -like 'build (next build*') { $buildCommand } else { $npmCommand }
                $params = @{ Group = 'Web'; Name = $step.Name; Directory = $webDir; LogName = $step.Log; Command = $stepCommand; Arguments = $step.Args; Environment = $webEnv }
                if ($step.JUnit) { $params.JUnitPath = $step.JUnit }
                $record = Invoke-Step @params
                if ($step.Name -like 'build (next build*') { $buildOk = $record.Status -eq 'PASS' }
            }
        }
        else {
            # Fast tier: the incremental typecheck reads its buildinfo from the lockfile+tsconfig
            # keyed cache. Create the folder once; the step itself only writes the file.
            New-Item -ItemType Directory -Force -Path $typecheckCacheDir | Out-Null
            # ESLint writes its cache file into this folder; it creates the file, not the folder.
            New-Item -ItemType Directory -Force -Path (Split-Path -Parent $eslintCacheFile) | Out-Null
            $typecheckEnv = $webEnv.Clone()
            $typecheckEnv['MYTUTOROS_TYPECHECK_CACHE'] = $typecheckCacheFile

            $lightSteps = @($webSteps | Where-Object { $fastLightNames -contains $_.Name })
            if ($parallelWidth -gt 1 -and $lightSteps.Count -gt 1) {
                Invoke-WebStepGroup -Group 'Web' -Steps $lightSteps -Directory $webDir -Environment $webEnv -Node $nodeExe -NpmCli $npmCli -EslintBin $eslintBin -NodeDirectory $nodeDirectory -Width $parallelWidth | Out-Null
            }
            else {
                foreach ($step in $lightSteps) { Invoke-Step -Group 'Web' -Name $step.Name -Directory $webDir -LogName $step.Log -Command $npmCommand -Arguments $step.Args -Environment $webEnv | Out-Null }
            }

            $heavySteps = @($webSteps | Where-Object { & $isFastHeavyStep $_.Name })
            $heavyWidth = [math]::Min(2, $parallelWidth)
            if ($heavyWidth -gt 1 -and $heavySteps.Count -gt 1) {
                Invoke-WebStepGroup -Group 'Web' -Steps $heavySteps -Directory $webDir -Environment $typecheckEnv -Node $nodeExe -NpmCli $npmCli -EslintBin $eslintBin -NodeDirectory $nodeDirectory -Width $heavyWidth | Out-Null
            }
            else {
                foreach ($step in $heavySteps) {
                    $stepCommand = if ($step.Kind -eq 'eslint') { $eslintCommand } else { $npmCommand }
                    Invoke-Step -Group 'Web' -Name $step.Name -Directory $webDir -LogName $step.Log -Command $stepCommand -Arguments $step.Args -Environment $(if ($step.Name -like 'typecheck*') { $typecheckEnv } else { $webEnv }) | Out-Null
                }
            }
            if ($eslintPaths.Count -eq 0) {
                Add-SkippedStep -Group 'Web' -Name 'lint (eslint, changed files only)' -Reason 'SKIPPED (fast tier: the diff has no changed web file that still exists in the worktree)'
            }

            foreach ($step in @($webSteps | Where-Object { $fastLightNames -notcontains $_.Name -and -not (& $isFastHeavyStep $_.Name) })) {
                $stepCommand = if ($step.Kind -eq 'vitest') { $vitestFastCommand } else { $npmCommand }
                $params = @{ Group = 'Web'; Name = $step.Name; Directory = $webDir; LogName = $step.Log; Command = $stepCommand; Arguments = $step.Args; Environment = $webEnv }
                if ($step.JUnit) { $params.JUnitPath = $step.JUnit }
                Invoke-Step @params | Out-Null
            }
            # Say what the fast tier leaves to the full gate, so the summary is not silent about it.
            Add-SkippedStep -Group 'Web' -Name 'build (next build)' -Reason 'SKIPPED (fast tier: no Next build; the full tier runs it)'
            Add-SkippedStep -Group 'Web' -Name 'perf:check (route budgets)' -Reason 'SKIPPED (fast tier: needs the Next build; the full tier runs it)'
            Add-SkippedStep -Group 'Web' -Name 'test:unit (full suite)' -Reason 'SKIPPED (fast tier: vitest --changed only; the full tier runs the suite)'
        }
    }

    # --- desktop: the Electron shell's own suite --------------------------------------------------
    # desktop/ is also a web path, so a desktop diff already ran the web steps above. The shell has
    # a Node suite and a runtime staging script that no web step loads, so before this block a
    # desktop-only diff could merge on a PASS with a broken app (PR #244). No build and no
    # packaging run here: the lockfile install is cached, the suite is seconds, and the staging
    # script is imported rather than run.
    $desktopInstallName = 'npm ci --legacy-peer-deps --ignore-scripts (from desktop/package-lock.json)'
    $desktopPrepareName = 'prepare-runtime (parses; imports without building)'
    $desktopSuiteName = 'test:node (desktop suite, node --test)'
    if (-not $desktopDecision.Run) {
        $desktopSkip = Get-ScopeSkipReason 'desktop'
        foreach ($name in @($desktopInstallName, $desktopPrepareName, $desktopSuiteName)) {
            Add-SkippedStep -Group 'Desktop' -Name $name -Reason $desktopSkip
        }
    }
    else {
        $desktopDir = $desktop
        $desktopKey = Get-NodeModulesKey -LockPath (Join-Path $desktopDir 'package-lock.json')
        $desktopCacheRoot = Get-DesktopNodeModulesCacheRoot -EnvRoot $EnvRoot -Key $desktopKey

        # --ignore-scripts: electron's postinstall would download a ~100 MB binary no test uses.
        # The cache holds the lockfile's files; the suite needs nothing else.
        $desktopEnv = Get-AllowlistedStepEnvironment -Explicit @{ CI = 'true'; NEXT_TELEMETRY_DISABLED = '1' }
        $desktopInstall = Invoke-Step -Group 'Desktop' -Name $desktopInstallName -Directory $desktopDir -LogName 'desktop-npm-ci.log' -Environment $desktopEnv -Command {
            param($Log, $Arguments)
            $result = Enable-NodeModulesCache -WebDir $desktopDir -CacheRoot $desktopCacheRoot -Install {
                & $invokeNpm -WorkingDirectory $desktopDir -NpmArguments $Arguments *> $Log
                return $LASTEXITCODE
            }
            switch ($result) {
                'cached' { $script:StepNote = "cached, key $desktopKey"; "cached desktop/node_modules (key $desktopKey)" | Set-Content -LiteralPath $Log; return 0 }
                'installed' { $script:StepNote = "installed and cached, key $desktopKey"; return 0 }
                'failed' { return 1 }
                'cache-move-failed' { $script:CacheMoveFailed = $true; $script:StepNote = "npm ci exit 0; moving desktop/node_modules into the cache failed: $script:CacheMoveError"; "npm ci finished (exit 0); moving desktop/node_modules into the cache failed: $script:CacheMoveError" | Add-Content -LiteralPath $Log; return 1 }
                default { $script:StepNote = 'npm ci passed but produced no node_modules'; 'npm ci produced no desktop/node_modules' | Add-Content -LiteralPath $Log; return 1 }
            }
        } -Arguments @('ci', '--legacy-peer-deps', '--ignore-scripts')

        if ($desktopInstall.Status -ne 'PASS') {
            $desktopUnfinished = if ($script:CacheMoveFailed) { 'skipped: npm ci exit 0, the desktop/node_modules cache move failed' } else { 'skipped: npm ci did not finish' }
            Add-SkippedStep -Group 'Desktop' -Name $desktopPrepareName -Reason $desktopUnfinished
            Add-SkippedStep -Group 'Desktop' -Name $desktopSuiteName -Reason $desktopUnfinished
        }
        else {
            # Import the script in a child whose own entry point is not this file, with a runtime
            # folder that must stay absent: an import that starts a build fails the step. The
            # staging helpers it defines and their imports are what "load" here.
            #
            # The guard (invokedDirectly) is what makes the import side-effect free. A head cut
            # before the guard existed is only parsed, because importing it would start a build;
            # once the base has the guard, a head that drops it fails, so the check cannot be
            # silently downgraded.
            $prepareScript = Join-Path $desktopDir 'scripts/prepare-runtime.mjs'
            $importProbe = Join-Path $script:RunDir 'desktop-import-probe'
            $headHasGuard = (Get-Content -LiteralPath $prepareScript -Raw) -match 'invokedDirectly'
            $baseText = if ($baseSha) {
                Invoke-Git -Directory $worktree -Arguments @('show', "${baseSha}:desktop/scripts/prepare-runtime.mjs") -AllowFailure
            }
            else { $null }
            $baseNeedsGuard = "$baseText" -match 'invokedDirectly'
            $importCode = @'
const { pathToFileURL } = await import("node:url");
const mod = await import(pathToFileURL(process.env.MTOS_IMPORT_TARGET).href);
const helpers = ["stageWeb", "stagePostgres", "stageMailpit", "stagePython", "stageAppSource", "stageArchive", "migrationHead", "googleClientId"];
const found = helpers.filter(name => typeof mod[name] === "function");
console.log("import ok: " + process.env.MTOS_IMPORT_TARGET);
console.log("staging helpers found: " + (found.join(", ") || "(none; an older tree)"));
'@
            $desktopPrepareEnv = Get-AllowlistedStepEnvironment -Explicit @{
                MYTUTOROS_RUNTIME_DIR = $importProbe
                MTOS_IMPORT_TARGET     = $prepareScript
            }
            Invoke-Step -Group 'Desktop' -Name $desktopPrepareName -Directory $desktopDir -LogName 'desktop-prepare-runtime.log' -Environment $desktopPrepareEnv -Command {
                param($Log, $Arguments)
                & $nodeExe --check $prepareScript *> $Log
                if ($LASTEXITCODE -ne 0) { return $LASTEXITCODE }
                if (-not $headHasGuard) {
                    if ($baseNeedsGuard) {
                        $script:StepNote = 'the import guard (invokedDirectly) is gone from prepare-runtime.mjs'
                        'The base tree guards the import but this head does not; importing it would start a build.' | Add-Content -LiteralPath $Log
                        return 1
                    }
                    $script:StepNote = 'older tree: parse only, no import guard yet'
                    'older tree: prepare-runtime.mjs has no import guard yet; only the parse check ran' | Add-Content -LiteralPath $Log
                    return 0
                }
                & $nodeExe '--input-type=module' '--eval' $importCode *>> $Log
                if ($LASTEXITCODE -ne 0) { return $LASTEXITCODE }
                if (Test-Path -LiteralPath $importProbe) {
                    $script:StepNote = 'importing the script staged a runtime; an import must not build'
                    "an import created $importProbe" | Add-Content -LiteralPath $Log
                    return 1
                }
                return 0
            } | Out-Null

            Invoke-Step -Group 'Desktop' -Name $desktopSuiteName -Directory $desktopDir -LogName 'desktop-tests.log' -Environment $desktopEnv -Command {
                param($Log, $Arguments)
                & $nodeExe --test @Arguments *> $Log
                return $LASTEXITCODE
            } -Arguments @('tests/*.test.js') | Out-Null
        }
    }

    # --- verdict and summary ----------------------------------------------------------------------
    # Deliberate scope skips are reported as SKIP but do not fail the run; a SKIP caused by a failed
    # prerequisite still does. A TIMEOUT or INTERRUPTED step makes the run INCOMPLETE: not a pass, and
    # exit 1 without a FAIL. See Get-GateVerdict.
    $verdict = Get-GateVerdict -Steps $script:Steps
    $exitCode = if ($verdict -eq 'PASS') { 0 } else { 1 }
    $scopeText = "changed $($changedPaths.Count) path(s) vs $baseRef; web $(if ($scope.RunWeb) { 'run' } else { 'skipped (no changes in web)' }); backend $(if ($scope.RunBackend) { 'run' } else { 'skipped (no changes in backend)' }); desktop $(if ($desktopDecision.Run) { 'run' } else { 'skipped (no changes in desktop)' })"
    $postgresText = "PostgreSQL $(if ($postgresDecision.Run) { 'run' } else { 'skipped' }): $($postgresDecision.Reason)"
    $mode = "tier $resolvedTier; $scopeText; pytest scope $PytestPath; $postgresText"
    $header = "$header`nNode $("$nodeVersion".Trim()); Python 3.13 venv (key $pyKey); $freeMemoryMB MB free at start, vitest $vitestWorkers worker(s), parallel width $parallelWidth; $(Format-Seconds $watch.Elapsed.TotalSeconds) total"
    $summaryPath = Join-Path $script:RunDir 'summary.md'
    Write-Summary -Path $summaryPath -Title $title -Verdict $verdict -Header $header -Mode $mode
    Write-Host ''
    $verdictDetail = Get-VerdictDetail -Steps $script:Steps
    $verdictColor = switch ($verdict) { 'PASS' { 'Green' } 'INCOMPLETE' { 'Magenta' } default { 'Red' } }
    Write-Host "Verdict: $verdict ($verdictDetail, $(Format-Seconds $watch.Elapsed.TotalSeconds) total)" -ForegroundColor $verdictColor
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
