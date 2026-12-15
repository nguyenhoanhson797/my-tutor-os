# Decisions and caches for check-pr.ps1, kept in their own file so they can be dot-sourced and
# tested without running a check:
#
#   . ./check-pr-decisions.ps1
#
# Nothing here starts a service, reads platform.env, or touches the network. The functions are
# pure except Enable-NodeModulesCache, which only creates the cache directory it is given, and
# Invoke-BoundedCommand, which starts the command it is handed and kills it at the deadline.

# --- bounded child commands -------------------------------------------------------------------

function ConvertTo-ChildArgumentLine {
    param([string[]]$Arguments = @())
    # Start-Process joins an array with single spaces and quotes nothing, so an argument that
    # carries a space (a checkout path) has to be quoted here or it arrives split in two.
    return (($Arguments | ForEach-Object { if ($_ -match '[\s"]') { '"' + ($_ -replace '"', '\"') + '"' } else { $_ } }) -join ' ')
}

# Process ids below $RootId in the live process table, deepest first, so each parent is still alive
# while its own children are being killed. The list is read before anything is killed. The root is
# not in it, and neither is the process running this script: a gate must never kill itself.
function Get-ProcessTreeIds {
    param([Parameter(Mandatory)][int]$RootId)
    $childrenOf = @{}
    foreach ($row in @(Get-CimInstance Win32_Process -Property ProcessId, ParentProcessId -ErrorAction SilentlyContinue)) {
        $parent = [int]$row.ParentProcessId
        if (-not $childrenOf.ContainsKey($parent)) { $childrenOf[$parent] = [System.Collections.Generic.List[int]]::new() }
        $childrenOf[$parent].Add([int]$row.ProcessId)
    }
    $found = [System.Collections.Generic.List[int]]::new()
    $seen = @{ $RootId = $true }
    $queue = [System.Collections.Generic.Queue[int]]::new()
    $queue.Enqueue($RootId)
    while ($queue.Count -gt 0) {
        $current = $queue.Dequeue()
        if (-not $childrenOf.ContainsKey($current)) { continue }
        foreach ($child in $childrenOf[$current]) {
            if ($seen.ContainsKey($child) -or $child -eq $PID) { continue }
            $seen[$child] = $true
            $found.Add($child)
            $queue.Enqueue($child)
        }
    }
    $found.Reverse()
    return $found.ToArray()
}

# A command run under a deadline, for the calls that have been seen to hang. `vitest list` walks
# the module graph to decide what changed and has deadlocked in this environment: alive, no
# output, no exit, ~3 s CPU with no delta. Waiting forever is what let that hang hold the gate's
# lock and then become a red row, so the deadline belongs in the interface.
#
# On a deadline the child's whole process tree is killed, not only the child. A node process that
# spawned workers survives a kill of its parent, and so does a venv's python.exe: that is a launcher
# which runs the base interpreter as its child, and the pytest-xdist workers run under that. Every
# one of them would keep holding the worktree, its node_modules and the PostgreSQL port.
function Invoke-BoundedCommand {
    param(
        [Parameter(Mandatory)][string]$FilePath,
        [string[]]$Arguments = @(),
        [ValidateRange(1, 3600)][int]$TimeoutSeconds = 120,
        [string]$WorkingDirectory,
        # A pytest JUnit report. Once it parses as complete and clean (at least one test, no failure or
        # error), the command gets ExitGraceSeconds to exit. Still alive then, its tree is killed and the
        # result says so (ExitAfterReport), so a hang at interpreter exit cannot hold the gate for the
        # whole deadline. Without a report the deadline alone decides, as before.
        [string]$ReportPath = '',
        [ValidateRange(1, 3600)][int]$ExitGraceSeconds = 60
    )
    # Output goes to files, never to pipes: a child that fills a pipe nobody is draining would
    # block just as dead as the command this function exists to bound.
    $stdout = [IO.Path]::GetTempFileName()
    $stderr = [IO.Path]::GetTempFileName()
    $started = [DateTime]::UtcNow
    try {
        $startArgs = @{
            FilePath               = $FilePath
            PassThru               = $true
            NoNewWindow            = $true
            RedirectStandardOutput = $stdout
            RedirectStandardError  = $stderr
        }
        if ($Arguments.Count -gt 0) { $startArgs.ArgumentList = ConvertTo-ChildArgumentLine $Arguments }
        if ($WorkingDirectory) { $startArgs.WorkingDirectory = $WorkingDirectory }
        $process = Start-Process @startArgs
        $exitAfterReport = $false
        if ($ReportPath) {
            $deadline = $started.AddSeconds($TimeoutSeconds)
            $reportDoneAt = $null
            $timedOut = $false
            while (-not $process.WaitForExit(500)) {
                $now = [DateTime]::UtcNow
                if ($null -eq $reportDoneAt) {
                    try { $report = Get-JUnitTotals -Path $ReportPath } catch { $report = $null }
                    if ($report -and [int]$report.Tests -gt 0 -and [int]$report.Failures -eq 0 -and [int]$report.Errors -eq 0) { $reportDoneAt = $now }
                }
                if ($now -ge $deadline) { $timedOut = $true; break }
                if ($reportDoneAt -and $now -ge $reportDoneAt.AddSeconds($ExitGraceSeconds)) {
                    $timedOut = $true
                    $exitAfterReport = $true
                    break
                }
            }
        }
        else { $timedOut = -not $process.WaitForExit($TimeoutSeconds * 1000) }
        if ($timedOut) {
            foreach ($id in @(Get-ProcessTreeIds -RootId $process.Id)) {
                Stop-Process -Id $id -Force -ErrorAction SilentlyContinue
            }
            Stop-Process -Id $process.Id -Force -ErrorAction SilentlyContinue
            [void]$process.WaitForExit(5000)
        }
        $output = @()
        foreach ($file in @($stdout, $stderr)) {
            if (Test-Path -LiteralPath $file) { $output += @(Get-Content -LiteralPath $file -ErrorAction SilentlyContinue) }
        }
        return [pscustomobject]@{
            TimedOut       = [bool]$timedOut
            ExitAfterReport = [bool]$exitAfterReport
            ExitCode       = if ($timedOut) { $null } else { $process.ExitCode }
            Output         = [string[]]$output
            ElapsedSeconds = [Math]::Round(([DateTime]::UtcNow - $started).TotalSeconds, 1)
        }
    }
    finally {
        Remove-Item -LiteralPath $stdout, $stderr -Force -ErrorAction SilentlyContinue
    }
}

# Whole seconds left before a deadline, never below 1. A step whose budget is spent gets one second
# and is then killed by the deadline, rather than the zero that Invoke-BoundedCommand refuses.
function Get-RemainingSeconds {
    param(
        [Parameter(Mandatory)][DateTime]$Deadline,
        [DateTime]$Now = [DateTime]::UtcNow
    )
    return [int][Math]::Max(1, [Math]::Ceiling(($Deadline - $Now).TotalSeconds))
}

# The sentence the step carries when the selection was killed instead of answered. It names the
# deadline (so the number is never a mystery) and, when a fallback ran, the count that ran instead.
# Kept here, pure, so the tests can pin the wording that reaches the summary.
function Get-VitestTimeoutNote {
    param(
        [Parameter(Mandatory)][int]$TimeoutSeconds,
        [int]$FallbackCount = 0
    )
    $note = "vitest list exceeded $($TimeoutSeconds)s and was killed"
    if ($FallbackCount -gt 0) { $note += "; ran the $FallbackCount spec file(s) the diff names instead" }
    return $note
}

# The sentence a vitest RUN carries when it was killed at its deadline, the counterpart of the
# selection note above. The difference that matters to the summary: a run killed at a deadline is
# not a test result, so the note says that first, and the count it carries is only what reached the
# JUnit file before the kill - partial evidence, stated as partial, never an implied "0 failed".
# The deadline itself is chosen by the caller (-RunTimeoutSeconds in check-pr.ps1, with the
# measurements in its comment).
function Get-VitestRunTimeoutNote {
    param(
        [Parameter(Mandatory)][int]$TimeoutSeconds,
        [int]$RanSpecs = 0,
        [int]$SelectedSpecs = 0,
        [string]$Attempt = 'vitest run'
    )
    $note = "bounded timeout: $Attempt exceeded $($TimeoutSeconds)s and was killed; this is not a test result"
    if ($RanSpecs -gt 0) {
        $of = if ($SelectedSpecs -gt 0) { " of $SelectedSpecs selected" } else { '' }
        $note += "; $RanSpecs$of spec file(s) had produced a JUnit suite before the kill - partial evidence, not a verdict"
    }
    else {
        $note += '; no spec file had produced a JUnit suite before the kill, so the run left no test evidence'
    }
    return $note
}

# What a finished - or killed - child command means for its step's row. Kept pure and here, beside
# Get-GateFailureCount, so the harness can prove the classification without running a gate.
#
# TIMEOUT is its own status, not FAIL, and the difference is the whole point of the bounded run: a command
# killed at its deadline says the machine did not finish in time (on 2026-12-04, vitest lost two
# worker processes to low free RAM and deadlocked), which is not evidence the PR broke a test. A
# red row that really means "ran out of memory" has cost hours of wrong debugging. The gate does
# not pass either: Get-GateVerdict makes a run with a TIMEOUT INCOMPLETE, and names the step.
function Resolve-StepStatus {
    param(
        [bool]$TimedOut = $false,
        [AllowNull()][object]$ExitCode = 0,
        [int]$FailedTests = 0
    )
    if ($TimedOut) { return 'TIMEOUT' }
    if ($FailedTests -gt 0) { return 'FAIL' }
    # No exit code at all means the command did not run to completion, which is not a pass.
    if ($null -eq $ExitCode) { return 'FAIL' }
    if ([int]$ExitCode -ne 0) { return 'FAIL' }
    return 'PASS'
}

# One integer from a JUnit attribute. An absent attribute is 0 (pytest writes all four counts, so an
# absent one only comes from another writer); a value that is not a whole number is not a count.
function ConvertTo-JUnitCount {
    param([string]$Text = '')
    if (-not $Text) { return 0 }
    $value = 0
    if ([int]::TryParse($Text, [ref]$value) -and $value -ge 0) { return $value }
    return $null
}

# The counts of a JUnit report, taken from its suite attributes: the numbers pytest itself prints.
# Passed is tests minus failures, errors and skipped. The testcase nodes are counted only when no
# suite carries the attributes, which is a report from another writer. pytest writes both, and they
# agree on every report checked.
#
# Returns $null when the file is missing, does not parse (a report a kill cut short) or holds a count
# that is not a number. Null is "no evidence", never a zero: a zero would read as a clean run.
function Get-JUnitTotals {
    param([Parameter(Mandatory)][string]$Path)
    if (-not (Test-Path -LiteralPath $Path -PathType Leaf)) { return $null }
    try { [xml]$report = Get-Content -LiteralPath $Path -Raw -ErrorAction Stop }
    catch { return $null }
    if ($null -eq $report) { return $null }
    $suites = @($report.SelectNodes('//testsuite'))
    if ($suites.Count -gt 0 -and @($suites | Where-Object { -not $_.HasAttribute('tests') }).Count -eq 0) {
        $tests = 0
        $failures = 0
        $errors = 0
        $skipped = 0
        foreach ($suite in $suites) {
            $t = ConvertTo-JUnitCount $suite.GetAttribute('tests')
            $f = ConvertTo-JUnitCount $suite.GetAttribute('failures')
            $e = ConvertTo-JUnitCount $suite.GetAttribute('errors')
            $s = ConvertTo-JUnitCount $suite.GetAttribute('skipped')
            if ($null -eq $t -or $null -eq $f -or $null -eq $e -or $null -eq $s) { return $null }
            $tests += $t
            $failures += $f
            $errors += $e
            $skipped += $s
        }
    }
    else {
        $cases = @($report.SelectNodes('//testcase'))
        $tests = $cases.Count
        $failures = @($cases | Where-Object { $_.SelectSingleNode('failure') }).Count
        $errors = @($cases | Where-Object { $_.SelectSingleNode('error') }).Count
        $skipped = @($cases | Where-Object { $_.SelectSingleNode('skipped') -and -not $_.SelectSingleNode('failure|error') }).Count
    }
    return [pscustomobject]@{
        Tests    = [int]$tests
        Passed   = [int][Math]::Max(0, $tests - $failures - $errors - $skipped)
        Failures = [int]$failures
        Errors   = [int]$errors
        Skipped  = [int]$skipped
    }
}

# The count phrase every pytest row carries, in the order the summary's Tests column parses:
# "149 passed, 0 failed, 4 skipped". An error counts with the failures: a test that errored did not pass.
function Get-JUnitCountText {
    param([Parameter(Mandatory)][object]$Totals)
    $failed = [int]$Totals.Failures + [int]$Totals.Errors
    return "$($Totals.Passed) passed, $failed failed, $($Totals.Skipped) skipped"
}

# The status of a pytest step. pytest writes its JUnit report only when the session has finished, so
# a report that parses shows the tests ran to the end; the question is what the process did after.
# In order:
#   a report that names a failure or an error is FAIL, whatever the process did next: the tests
#     finished and said so, and a timeout does not hide a real failure;
#   a run killed at its deadline is INTERRUPTED when its report is complete and holds at least one
#     test: the tests finished and the process hung after them, so the counts are real. Without such a
#     report it is TIMEOUT (its counts go in the note, not in the status);
#   exit code 0 is PASS;
#   a non-zero (or missing) exit after a clean report that holds at least one test is INTERRUPTED:
#     the tests finished and the process did not end cleanly;
#   anything else is FAIL, including a report with no tests, which is no evidence the suite ran.
function Resolve-PytestStepStatus {
    param(
        [bool]$TimedOut = $false,
        [AllowNull()][object]$ExitCode = 0,
        [AllowNull()][object]$Totals = $null
    )
    if ($Totals -and ([int]$Totals.Failures -gt 0 -or [int]$Totals.Errors -gt 0)) { return 'FAIL' }
    # A complete report that holds at least one test is the evidence that the tests ran.
    $cleanReport = [bool]($Totals -and [int]$Totals.Tests -gt 0)
    if ($TimedOut) {
        if ($cleanReport) { return 'INTERRUPTED' }
        return 'TIMEOUT'
    }
    if ($null -ne $ExitCode -and [int]$ExitCode -eq 0) { return 'PASS' }
    if ($cleanReport) { return 'INTERRUPTED' }
    return 'FAIL'
}

# The sentence a step carries when it was killed at its deadline. It names the deadline, so the
# number is never a mystery. A pytest step also says what its JUnit report held before the kill: the
# counts when a readable report was written, and plainly "no readable report" when none was.
function Get-BoundedStepTimeoutNote {
    param(
        [Parameter(Mandatory)][int]$TimeoutSeconds,
        [switch]$WithJUnit,
        [AllowNull()][object]$Totals = $null
    )
    $note = "bounded timeout: killed at the $($TimeoutSeconds)s deadline and its process tree was killed"
    if (-not $WithJUnit) { return $note }
    if ($Totals) { return "$note; JUnit $(Get-JUnitCountText -Totals $Totals) was written before the kill" }
    return "$note; no readable JUnit report was written, so the run left no test evidence"
}

# The status note of a pytest step, before the step's own note and its log pointer are added.
#   PASS and FAIL: the counts, when the report holds any test (a FAIL without counts points at its log);
#   INTERRUPTED: the counts, then what the process did after them: its exit code, or the deadline when
#     the run was killed after its tests finished;
#   TIMEOUT: the deadline, and what the report held before the kill.
function Get-PytestStepNote {
    param(
        [Parameter(Mandatory)][string]$Status,
        [AllowNull()][object]$Totals = $null,
        [AllowNull()][object]$ExitCode = 0,
        [int]$TimeoutSeconds = 0,
        [switch]$ExitAfterReport,
        [int]$ExitGraceSeconds = 60
    )
    switch ($Status) {
        'TIMEOUT' { return Get-BoundedStepTimeoutNote -TimeoutSeconds $TimeoutSeconds -WithJUnit -Totals $Totals }
        'INTERRUPTED' {
            $counts = Get-JUnitCountText -Totals $Totals
            if ($ExitAfterReport) { return "JUnit $counts; the report was complete and clean, the process was still alive $($ExitGraceSeconds)s later, so its process tree was killed" }
            if ($TimeoutSeconds -gt 0) { return "JUnit $counts; killed at the $($TimeoutSeconds)s deadline after the tests finished" }
            return "JUnit $counts; process exited with code $ExitCode after the tests finished"
        }
        default {
            if ($Totals -and [int]$Totals.Tests -gt 0) { return Get-JUnitCountText -Totals $Totals }
            return ''
        }
    }
}

# Which backend tests a run uses. CI's backend scope, monolith/application/tests/platform, is the
# default in BOTH tiers. The whole offline tree (monolith/application/tests) is I/O-bound on this
# host: its SQLite fixtures fsync, the observed rate extrapolates to about eight hours, and a
# default nobody meant to start cost an hour twice in one day. So it is opt-in: name it.
# The tier deliberately does not decide this any more, which is why this function takes no -Tier.
function Resolve-PytestPath {
    param(
        [string]$PytestPath = 'monolith/application/tests/platform',
        [bool]$Explicit = $false,
        [string]$Default = 'monolith/application/tests/platform'
    )
    if ($Explicit) { return $PytestPath }
    return $Default
}

# --- vitest selection counting ----------------------------------------------------------------

# A spec path in one form for comparison. `vitest list --json` reports an absolute path under the
# worktree, while the JUnit report names suites relative to the web root (`tests/...`). Both reduce
# to the same `tests/...` key, on either slash style.
function ConvertTo-SpecKey {
    param([string]$Path)
    if ([string]::IsNullOrWhiteSpace($Path)) { return '' }
    $p = $Path.Replace('\', '/').Trim()
    $marker = $p.IndexOf('/tests/')
    if ($marker -ge 0) { return $p.Substring($marker + 1) }
    if ($p.StartsWith('tests/', [StringComparison]::OrdinalIgnoreCase)) { return $p }
    return $p.TrimStart('.', '/')
}

# Selected (what vitest said it would run) vs ran (the suites in the JUnit report). Missing is the
# set that matters: a spec that was selected but produced no suite was dropped silently. Extra is
# reported for the log only, because it usually means a filter ran something unexpected.
function Compare-SpecSelection {
    param([string[]]$Selected = @(), [string[]]$Ran = @())
    $selectedKeys = @($Selected | ForEach-Object { ConvertTo-SpecKey $_ } | Where-Object { $_ } | Sort-Object -Unique)
    $ranKeys = @($Ran | ForEach-Object { ConvertTo-SpecKey $_ } | Where-Object { $_ } | Sort-Object -Unique)
    $missing = @($selectedKeys | Where-Object { $ranKeys -notcontains $_ })
    $extra = @($ranKeys | Where-Object { $selectedKeys -notcontains $_ })
    return [pscustomobject]@{
        SelectedCount = $selectedKeys.Count
        RanCount      = $ranKeys.Count
        Missing       = $missing
        Extra         = $extra
        Complete      = ($missing.Count -eq 0)
    }
}

# What a zero spec selection means in the fast tier.
#
# vitest builds `--changed` from `git diff <base>...HEAD` and keeps the tests whose module graph
# contains one of those files. An empty selection is a legitimate answer when the diff has no web
# source at all. It is a silent skip when the diff does change web source and the selection is
# still empty, because vitest reports that case as success: its git helper runs without
# throwOnError, so a base it cannot diff comes back as "nothing changed", and the changed-file
# match is by absolute module id, so a base that resolves to a different tree matches nothing.
# PR #168 showed it: 87 specs against one base, 0 against the next, both runs green in 13 s.
#
# The verdict is pure, so the caller passes the count vitest reported and the changed web files its
# own diff already knows. `fallback` runs the specs the diff names, which is the smallest honest
# selection; `fail` refuses to pass a zero that the diff says cannot be zero.
function Get-VitestSelectionVerdict {
    param(
        [int]$Selected = 0,
        [string[]]$ChangedSources = @(),
        [string]$SpecPattern = '\.spec\.[cm]?[jt]sx?$'
    )
    $sources = @($ChangedSources | Where-Object { $_ })
    if ($Selected -gt 0) {
        return [pscustomobject]@{ Action = 'run'; Specs = @(); Reason = '' }
    }
    if ($sources.Count -eq 0) {
        return [pscustomobject]@{ Action = 'skip'; Specs = @(); Reason = 'the diff has no changed web source file, so there is nothing to run' }
    }
    $specs = @($sources | Where-Object { $_ -match $SpecPattern } | Sort-Object -Unique)
    if ($specs.Count -gt 0) {
        return [pscustomobject]@{
            Action = 'fallback'
            Specs  = $specs
            Reason = "vitest selected 0 spec file(s) although the diff changes $($sources.Count) web source file(s); running the $($specs.Count) spec file(s) the diff names instead"
        }
    }
    $shown = ($sources | Select-Object -First 6) -join ', '
    if ($sources.Count -gt 6) { $shown += ", and $($sources.Count - 6) more" }
    return [pscustomobject]@{
        Action = 'fail'
        Specs  = @()
        Reason = "vitest selected 0 spec file(s) although the diff changes $($sources.Count) web source file(s) and names no spec: $shown. The selection is broken, not empty: run the full tier, or fix the base and re-run."
    }
}

# The two failure signals the count check has to distinguish. A worker start-up timeout can be
# retried with only the files that did not start; any other unhandled error cannot and fails the
# step outright.
function Get-VitestFailureSignals {
    param([string]$Text)
    if (-not $Text) { $Text = '' }
    return [pscustomobject]@{
        UnhandledErrors    = [bool]($Text -match '(?im)^\s*Unhandled Errors?\b|Vitest caught \d+ unhandled error')
        WorkerStartTimeout = [bool]($Text -match '(?i)Failed to start (?:forks|threads) worker|Timeout waiting for worker to respond|failed to start (?:a )?worker')
    }
}

# Whether vitest makes its last attempt with the threads pool. The default pool is forks
# (vitest.config.mts sets no pool), and a forks worker that cannot start on a RAM-starved
# host is retried once under forks first (check-pr.ps1); only when that retry still leaves
# files unstarted does the threads pool get its attempt, on those files only. A retry that
# ran every missing file never reaches the fallback, and a first run with nothing missing
# has nothing to fall back for. The pool is carried either way so the step's row note names
# the pool it ran under.
function Get-VitestPoolFallbackDecision {
    param(
        [bool]$Retried,
        [int]$MissingCount
    )
    if (-not $Retried) {
        return [pscustomobject]@{ Run = $false; Pool = 'forks'; Reason = 'the forks retry has not run' }
    }
    if ($MissingCount -gt 0) {
        return [pscustomobject]@{ Run = $true; Pool = 'threads'; Reason = "the forks retry left $MissingCount file(s) unstarted" }
    }
    return [pscustomobject]@{ Run = $false; Pool = 'forks'; Reason = 'the forks retry ran every file that did not start' }
}

# Every spec file under the tests tree, as `tests/...` keys. Used by the decision tests and as a
# cross-check to the list output; the gate itself trusts `vitest list`.
function Get-SpecFiles {
    param([Parameter(Mandatory)][string]$TestsRoot)
    if (-not (Test-Path -LiteralPath $TestsRoot)) { return @() }
    $root = (Resolve-Path -LiteralPath $TestsRoot).Path.TrimEnd('\', '/')
    $web = Split-Path -Parent $root
    return @(Get-ChildItem -LiteralPath $root -Recurse -File |
            Where-Object { $_.Name -match '\.spec\.tsx?$' } |
            ForEach-Object { $_.FullName.Substring($web.Length).Replace('\', '/').TrimStart('/') } |
            Sort-Object -Unique)
}

# --- tier: how much of the gate a run needs ----------------------------------------------------

# The pre-merge gate has two tiers. FAST is the default for a pull request: the cheap structural
# checks, an incremental typecheck, ESLint on the changed files, and vitest only for the specs the
# diff can reach. FULL is today's gate and runs on a train branch, on main after each merge, and
# before a release tag, where a change far from the touched files must still be caught.
#
# -Tier auto (the default) picks fast for -Number and full for -Ref, so nobody has to remember
# the rule for the places that need the full gate.
function Resolve-GateTier {
    param(
        [ValidateSet('auto', 'fast', 'full')][string]$Tier = 'auto',
        [ValidateSet('Pr', 'Ref')][string]$ParameterSet = 'Pr'
    )
    if ($Tier -eq 'fast' -or $Tier -eq 'full') { return $Tier }
    if ($ParameterSet -eq 'Ref') { return 'full' }
    return 'fast'
}

# --- PostgreSQL tests: only when the fast-tier diff can reach the database ---------------------

# The paths that decide whether the PostgreSQL-marked tests run in the fast tier. The list is
# deliberately literal so a reader can audit it; over-matching costs time, under-matching would
# let a schema or session change through untested.
#
#   platform_migrations/            Alembic revisions: the schema itself.
#   platform/database.py            the engine, session factory and URL handling.
#   platform/models.py              the platform ORM base and shared tables.
#   **/models.py, **/models/        ORM models in every area.
#   **/repositories/, **/repository.py  the query layer.
#   **/session.py, **/db/, **/database.py, **/persistence  session/connection code.
#   platform/jobs/                  the job tables, leases and dispatcher; every change there is
#                                   database code, and PR #288's did not match any rule above.
#   tests/**/*_db.py                this repo's name for the PostgreSQL-only suite.
#   tests/platform/conftest.py      the fixtures that create and truncate the test database.
#
# A models.py under services/ is a catalog, not an ORM: services/subagent/models.py is the AI
# backend/model list the settings page reads, and services/llm/*_models.py are provider catalogs.
# None import the database. PR #247 showed the cost: a model-list change pulled in the PostgreSQL
# suite, spent 7:41 there, and failed on two Mailpit tests unrelated to the diff. The ORM lives in
# platform/ and the domain packages, and those paths keep matching every rule below.
$ServicesPathPrefix = 'monolith/application/mytutoros/services/'
# The pytest tree that holds the PostgreSQL-only suite. The *_db.py rule below needs an anchor:
# the matcher is substring-based, so a bare '_db.py' would also catch a module that merely ends
# in those characters somewhere else (web_db.py). Inside this tree the suffix is the convention
# for "runs against the real database", named after test_course_build_db.py and its siblings.
$TestsPathPrefix = 'monolith/application/tests/'
$DatabasePathRules = @(
    'monolith/application/platform_migrations/'
    'monolith/application/mytutoros/platform/database.py'
    'monolith/application/mytutoros/platform/models.py'
    'monolith/application/mytutoros/platform/jobs/'
    '/models.py'
    '/models/'
    '/repositories/'
    '/repository.py'
    '/session.py'
    '/db/'
    '/database.py'
    '/persistence'
    '/storage/database'
    'monolith/application/tests/platform/conftest.py'
)

function Test-DatabaseTestModule {
    param([Parameter(Mandatory)][string]$Path)
    $p = $Path.Replace('\', '/').Trim()
    if (-not $p.StartsWith($TestsPathPrefix, [StringComparison]::OrdinalIgnoreCase)) { return $false }
    return (($p -split '/')[-1]) -match '_db\.py$'
}

function Test-DatabasePath {
    param([Parameter(Mandatory)][string]$Path)
    $p = $Path.Replace('\', '/').Trim()
    if (-not $p) { return $false }
    foreach ($rule in $DatabasePathRules) {
        # A models.py under services/ is a catalog (AI backends, providers), not an ORM model:
        # PR #247's model-list change pulled in the whole PostgreSQL suite by filename alone.
        $isModelRule = $rule -eq '/models.py' -or $rule -eq '/models/'
        if ($isModelRule -and $p.StartsWith('monolith/application/mytutoros/services/', [StringComparison]::OrdinalIgnoreCase)) { continue }
        if ($p.Contains($rule, [StringComparison]::OrdinalIgnoreCase)) { return $true }
    }
    if (Test-DatabaseTestModule -Path $p) { return $true }
    return $false
}

# Run / Reason for the PostgreSQL step. Full tier always runs it. The fast tier runs it only when
# -Postgres was passed or a changed path matches Test-DatabasePath; the reason names the paths so
# a reader of the summary knows why 15-25 minutes were spent or skipped.
function Get-PostgresDecision {
    param(
        [ValidateSet('fast', 'full')][string]$Tier = 'fast',
        [string[]]$Paths = @(),
        [switch]$Force
    )
    $matches = @($Paths | Where-Object { $_ -and (Test-DatabasePath -Path $_) })
    if ($Force) {
        return [pscustomobject]@{ Run = $true; Matches = $matches; Reason = 'PostgreSQL tests requested (-Postgres)' }
    }
    if ($Tier -eq 'full') {
        return [pscustomobject]@{ Run = $true; Matches = $matches; Reason = 'full tier: PostgreSQL tests always run' }
    }
    if ($Paths.Count -eq 0) {
        # An unreadable or empty diff already forces every step; the database step must not be the
        # one exception, or a broken base could hide a schema change.
        return [pscustomobject]@{ Run = $true; Matches = @(); Reason = 'fast tier: no diff to classify, so PostgreSQL runs' }
    }
    if ($matches.Count -gt 0) {
        $shown = ($matches | Select-Object -First 3) -join ', '
        if ($matches.Count -gt 3) { $shown += ", and $($matches.Count - 3) more" }
        return [pscustomobject]@{ Run = $true; Matches = $matches; Reason = "diff touches the database: $shown" }
    }
    return [pscustomobject]@{ Run = $false; Matches = @(); Reason = 'fast tier: no migration, model, repository, job, db/session or *_db.py test path in the diff' }
}

# --- fast-tier web inputs: changed files, worker counts, cache keys ---------------------------

# The changed web files ESLint should check. Only the Next app is covered by its config; the
# legacy desktop trees and the web lockfile are not source. Generated and vendored directories are
# excluded because ESLint ignores them and naming them explicitly only prints warnings.
#
# With -Root (the worktree's web directory) a path is kept only if the file is still there. A diff
# lists deletions too, and ESLint exits 2 with "No files matching the pattern" when it is handed a
# path that no longer exists, so the deleted files must never reach the command line.
function Get-EslintPaths {
    param(
        [string[]]$Paths = @(),
        [string]$WebPrefix = 'monolith/application/web/',
        [string]$Root = ''
    )
    $found = [System.Collections.Generic.List[string]]::new()
    foreach ($path in $Paths) {
        if (-not $path) { continue }
        $p = $path.Replace('\', '/').Trim()
        if (-not $p.StartsWith($WebPrefix, [StringComparison]::OrdinalIgnoreCase)) { continue }
        $relative = $p.Substring($WebPrefix.Length)
        if ($relative -match '(^|/)(node_modules|\.next[^/]*|coverage|playwright-report|test-results)/') { continue }
        if ($relative -notmatch '\.(ts|tsx|js|jsx|mjs|cjs)$') { continue }
        if ($Root -and -not (Test-Path -LiteralPath (Join-Path $Root $relative) -PathType Leaf)) { continue }
        if (-not $found.Contains($relative)) { $found.Add($relative) }
    }
    return [string[]]$found
}

# How many vitest workers the free RAM allows. Suites here cost about 1.4 GB per worker; the
# reserve keeps the OS and the owner's running stack alive. The machine is also limited to half its
# logical processors, because a test worker is not the only CPU user.
#
# The result is never 1. A full-suite run at one worker is the one count that has not produced a
# verdict on this host: a full-tier gate sat in the vitest step for 36+ minutes on 173 selected
# files with a static log, an unchanged handle count and about 0.004 CPU-seconds per second - not
# slow, stuck - while the same suite at 3 workers finished 173 files and 2026 tests in 514 s, and a
# single spec at one worker still passes in a few seconds, so the pool itself starts fine. The
# formula reached exactly 1 from the free RAM a gate normally sees: about 3.7 GB free on this 16 GB
# machine is floor((3700 - 1024) / 1400) = 1. Two workers is the smallest count that runs the whole
# suite to a verdict here and costs about 2.8 GB, which is inside what the formula already charged
# for two. So the floor rises to 2 and the memory bound is otherwise unchanged: a host with less
# free RAM than two workers want still gets 2, because no verdict is the failure being fixed, and
# the caller already prints the free RAM the count was chosen from.
function Get-VitestWorkerCount {
    param(
        [Parameter(Mandatory)][int]$FreeMemoryMB,
        [int]$LogicalProcessors = 8,
        [int]$PerWorkerMB = 1400,
        [int]$ReserveMB = 1024,
        [int]$MaxWorkers = 4
    )
    if ($PerWorkerMB -lt 1) { $PerWorkerMB = 1 }
    $byMemory = [math]::Floor(($FreeMemoryMB - $ReserveMB) / $PerWorkerMB)
    $cpuCap = [math]::Max(1, [math]::Floor($LogicalProcessors / 2))
    $cap = [math]::Max(1, [math]::Min($MaxWorkers, $cpuCap))
    return [int][math]::Max(2, [math]::Min($byMemory, $cap))
}

# How many independent, memory-light web steps may run at once. Each npm/next/depcruise process
# costs about 700 MB; below the reserve the answer is 1, which is exactly today's sequential run.
function Get-ParallelWidth {
    param(
        [Parameter(Mandatory)][int]$FreeMemoryMB,
        [int]$LogicalProcessors = 8,
        [int]$PerStepMB = 700,
        [int]$ReserveMB = 1024,
        [int]$MaxWidth = 4
    )
    if ($PerStepMB -lt 1) { $PerStepMB = 1 }
    $byMemory = [math]::Floor(($FreeMemoryMB - $ReserveMB) / $PerStepMB)
    $cpuCap = [math]::Max(1, [math]::Floor($LogicalProcessors / 2))
    $cap = [math]::Max(1, [math]::Min($MaxWidth, $cpuCap))
    return [int][math]::Max(1, [math]::Min($byMemory, $cap))
}

# A stable key for any file the cache layout depends on. Used for the lockfile (node_modules) and
# for tsconfig.json, which decides the typecheck cache contents.
function Get-FileCacheKey {
    param([Parameter(Mandatory)][string]$Path)
    if (-not (Test-Path -LiteralPath $Path -PathType Leaf)) { throw "file not found: $Path" }
    $full = (Resolve-Path -LiteralPath $Path).Path
    $hash = [Security.Cryptography.SHA256]::HashData([IO.File]::ReadAllBytes($full))
    return -join ($hash[0..5] | ForEach-Object { $_.ToString('x2') })
}

# <EnvRoot>/typecheck-<lock key>-<tsconfig key>: one incremental tsc buildinfo per dependency set
# and tsconfig. The lock key covers TypeScript and Next; the config key covers the include list.
function Get-TypecheckCacheKey {
    param([Parameter(Mandatory)][string]$LockPath, [Parameter(Mandatory)][string]$TsconfigPath)
    return "$(Get-FileCacheKey -Path $LockPath)-$(Get-FileCacheKey -Path $TsconfigPath)"
}

# <EnvRoot>/next-<lock key>: the webpack filesystem cache for `next build`, kept per lockfile so
# an unchanged dependency tree reuses it and a Next upgrade does not.
function Get-NextCacheRoot {
    param([Parameter(Mandatory)][string]$EnvRoot, [Parameter(Mandatory)][string]$Key)
    return (Join-Path $EnvRoot "next-$Key")
}

# The gate venv's product dependencies install hash-checked from the Windows compile of the
# lock (desktop/requirements/windows-x64.lock.txt: full+platform compiled for
# x86_64-pc-windows-msvc with --generate-hashes), the Windows twin of requirements/lock.txt
# that Dockerfile.api installs on Linux. The manylinux lock cannot install here: its hashes
# cover manylinux artifacts only, and the Windows-only transitive pins it omits
# (win32-setctime) fail --require-hashes up front. Paths are relative to the requirements
# directory, which is the install step's working directory.
function Get-VenvPins {
    return @('--require-hashes', '-r', '../../../desktop/requirements/windows-x64.lock.txt')
}

# The test tools the gate's steps run, installed in a second call because --require-hashes
# would demand hashes for them too. platform-dev.txt exact-pins ruff and import-linter;
# test-tools.txt exact-pins pytest, pytest-asyncio and pytest-xdist. xdist matters: the
# pytest step runs -n 4 (#246), but pytest-xdist lives only in dev.txt, which this gate does
# not install, so a venv built here without it exited 4 with "unrecognized arguments: -n"
# while an old cache hid it only because xdist had been installed by hand. Exact pins here
# and in CI mean a PASS proves these versions (item 215).
function Get-TestToolPins {
    return @('-r', 'platform-dev.txt', '-r', 'test-tools.txt')
}

# <EnvRoot>/eslint-<lock key>/<set key>/eslint.cache: ESLint's own result cache, one file per
# dependency set and per exact set of changed files. Two runs of the same head then lint nothing
# the first run already linted: the fast tier spends 2:46 on two changed files when the cache is
# cold (PR #230) and every repeat of that head paid it again.
#
# The lock key covers ESLint and its plugins; a different changed-file set gets its own file, so
# one diff's verdicts can never be handed to another. The caller passes --cache-strategy content:
# the gate rewrites the worktree on every checkout, so every mtime moves and the default metadata
# strategy would miss on every run, while a content hash re-lints exactly the files whose bytes
# changed.
function Get-EslintCacheFile {
    param(
        [Parameter(Mandatory)][string]$EnvRoot,
        [Parameter(Mandatory)][string]$LockKey,
        [string[]]$Paths = @()
    )
    $normalised = @($Paths | Where-Object { $_ } | ForEach-Object { $_.Replace('\', '/').TrimStart('/') } | Sort-Object -Unique)
    $bytes = [Text.Encoding]::UTF8.GetBytes(($normalised -join "`n"))
    $hash = [Security.Cryptography.SHA256]::HashData($bytes)
    $setKey = -join ($hash[0..3] | ForEach-Object { $_.ToString('x2') })
    return (Join-Path (Join-Path (Join-Path $EnvRoot "eslint-$LockKey") $setKey) 'eslint.cache')
}

# --- scope: which half of the gate a diff needs -----------------------------------------------

# True when the path belongs to the web gate: the Next app, the desktop shell, or a lockfile
# under them. desktop/ is the legacy Electron app; monolith/desktop/ is kept for the layout the
# runtime README describes.
function Test-WebPath {
    param([Parameter(Mandatory)][string]$Path)
    $p = $Path.Replace('\', '/')
    foreach ($prefix in @('monolith/application/web/', 'monolith/desktop/', 'desktop/')) {
        if ($p.StartsWith($prefix, [StringComparison]::OrdinalIgnoreCase)) { return $true }
    }
    return $false
}

# True when the path belongs to the Electron app in desktop/. desktop/ is also a web path (see
# Test-WebPath): its changes still run the web steps, because the packaged app embeds that build.
# It is not only a web path: the shell has its own Node suite and a runtime staging script that no
# web step loads. Before this decision existed, a desktop-only diff ran eleven web steps and no
# desktop step at all, so a broken desktop test or staging script could merge on a PASS (PR #244).
function Test-DesktopPath {
    param([Parameter(Mandatory)][string]$Path)
    $p = $Path.Replace('\', '/')
    return $p.StartsWith('desktop/', [StringComparison]::OrdinalIgnoreCase)
}

# Run / Reason for the desktop steps. Any changed path under desktop/ runs them; an empty diff runs
# them too, because a base that cannot be read must not make the gate greener. The reason names the
# paths so a reader knows why the install and the suite were spent.
function Get-DesktopDecision {
    param([string[]]$Paths = @())
    $matches = @($Paths | Where-Object { $_ -and (Test-DesktopPath -Path $_) })
    if ($Paths.Count -eq 0) {
        return [pscustomobject]@{ Run = $true; Matches = @(); Reason = 'no diff against the base; every step runs' }
    }
    if ($matches.Count -gt 0) {
        $shown = ($matches | Select-Object -First 3) -join ', '
        if ($matches.Count -gt 3) { $shown += ", and $($matches.Count - 3) more" }
        return [pscustomobject]@{ Run = $true; Matches = $matches; Reason = "diff touches the desktop app: $shown" }
    }
    return [pscustomobject]@{ Run = $false; Matches = @(); Reason = 'no desktop path in the diff' }
}

# True when the path is static: no gate step builds or tests it. That is docs/, map/, _archive/,
# any Markdown file, and landing/ (HTML/CSS for mytutoros.com; re-classify if it ever builds).
function Test-StaticPath {
    param([Parameter(Mandatory)][string]$Path)
    $p = $Path.Replace('\', '/')
    if ($p.StartsWith('docs/', [StringComparison]::OrdinalIgnoreCase)) { return $true }
    if ($p.StartsWith('map/', [StringComparison]::OrdinalIgnoreCase)) { return $true }
    if ($p.StartsWith('_archive/', [StringComparison]::OrdinalIgnoreCase)) { return $true }
    if ($p.StartsWith('landing/', [StringComparison]::OrdinalIgnoreCase)) { return $true }
    return $p.EndsWith('.md', [StringComparison]::OrdinalIgnoreCase)
}

# One of web, static, backend. Anything that is neither web nor static is backend.
function Get-PathArea {
    param([Parameter(Mandatory)][string]$Path)
    if ([string]::IsNullOrWhiteSpace($Path)) { return $null }
    $p = $Path.Trim()
    if (Test-WebPath -Path $p) { return 'web' }
    if (Test-StaticPath -Path $p) { return 'static' }
    return 'backend'
}

# Decides the two halves from the paths a PR changes against its base.
#
#   web steps run when any path is web/desktop/lockfile;
#   backend steps run when any path is neither web nor static (so a web-only, docs-only or
#   landing-only diff skips them). An empty diff (or -ForceAll) runs everything, because the
#   gate must not go green merely because the base could not be read.
function Get-ScopeDecision {
    [CmdletBinding()]
    param(
        [string[]]$Paths = @(),
        [switch]$ForceAll
    )
    $paths = @($Paths | Where-Object { $_ -and -not [string]::IsNullOrWhiteSpace($_) } | ForEach-Object { $_.Trim() })
    if ($ForceAll -or $paths.Count -eq 0) {
        return [pscustomobject]@{
            ChangedCount  = $paths.Count
            WebCount      = 0
            BackendCount  = 0
            StaticCount   = 0
            RunWeb        = $true
            RunBackend    = $true
            WebReason     = 'no diff against the base; every step runs'
            BackendReason = 'no diff against the base; every step runs'
        }
    }

    $web = [System.Collections.Generic.List[string]]::new()
    $backend = [System.Collections.Generic.List[string]]::new()
    $static = [System.Collections.Generic.List[string]]::new()
    foreach ($path in $paths) {
        $area = Get-PathArea -Path $path
        if ($area -eq 'web') { $web.Add($path) }
        elseif ($area -eq 'static') { $static.Add($path) }
        else { $backend.Add($path) }
    }

    $runWeb = $web.Count -gt 0
    $runBackend = $backend.Count -gt 0
    return [pscustomobject]@{
        ChangedCount  = $paths.Count
        WebCount      = $web.Count
        BackendCount  = $backend.Count
        StaticCount   = $static.Count
        RunWeb        = $runWeb
        RunBackend    = $runBackend
        WebReason     = if ($runWeb) { "$($web.Count) web path(s) changed" } else { 'no changes in web' }
        BackendReason = if ($runBackend) { "$($backend.Count) backend path(s) changed" } else { 'no changes in backend' }
    }
}

# The exact note every scope-skipped step carries. The gate must keep this literal so a reader
# can tell a deliberate skip from a prerequisite failure.
function Get-ScopeSkipReason {
    param([Parameter(Mandatory)][ValidateSet('web', 'backend', 'desktop')][string]$Area)
    return "SKIPPED (no changes in $Area)"
}

# True for a deliberate scope skip; those do not fail the run. A SKIP caused by a failed
# prerequisite (npm ci, venv install) is not one of these and still fails.
function Test-ScopeSkip {
    param([string]$Note)
    return "$Note".StartsWith('SKIPPED (no changes in ', [StringComparison]::OrdinalIgnoreCase)
}

# A skip the tier or scope decided on purpose: "no changes in <area>", "fast tier: ..." or
# "full tier: ...". These say the step was not needed, not that something broke, so they must not
# fail the run. Prerequisite skips ("skipped: npm ci did not finish") do not match and still fail.
function Test-DeliberateSkip {
    param([string]$Note)
    return "$Note" -match '^SKIPPED \((no changes in |fast tier:|full tier:)'
}

# Number of steps that make the verdict FAIL. Kept next to Test-DeliberateSkip so the summary and
# the exit code cannot disagree. TIMEOUT and INTERRUPTED are neither a pass nor a failure: they make
# the run INCOMPLETE (Get-GateVerdict). A prerequisite skip whose prerequisite was killed at its
# deadline is in the same class, so a timed-out install reads as INCOMPLETE, not as a FAIL of the PR.
function Get-GateFailureCount {
    param([object[]]$Steps = @())
    return @($Steps | Where-Object {
            $_.Status -notin @('PASS', 'TIMEOUT', 'INTERRUPTED') -and
            -not (Test-DeliberateSkip -Note "$($_.Note)") -and
            -not (Test-UnfinishedPrerequisiteSkip -Note "$($_.Note)")
        }).Count
}

# The note a step carries when the Python dependencies did not pass. An install killed at its deadline
# did not finish, and the note says so, which is what lets the verdict read it as INCOMPLETE.
function Get-PythonSkipReason {
    param([string]$InstallStatus = 'FAIL')
    if ($InstallStatus -eq 'TIMEOUT') { return 'skipped: Python dependencies did not finish (TIMEOUT)' }
    return 'skipped: Python dependencies did not install'
}

# True for a prerequisite skip whose prerequisite was killed at its deadline (see Get-PythonSkipReason).
function Test-UnfinishedPrerequisiteSkip {
    param([string]$Note)
    return "$Note" -match '^skipped: .+ did not finish \(TIMEOUT\)$'
}

# The steps that did not finish: killed at a deadline, or interrupted after their tests. These are the
# rows that make the run INCOMPLETE rather than FAIL.
function Get-UnfinishedSteps {
    param([object[]]$Steps = @())
    return @($Steps | Where-Object { $_.Status -in @('TIMEOUT', 'INTERRUPTED') })
}

# One verdict for the whole run. FAIL wins: a real failure is reported as one even when another step
# was cut short. With no failure and at least one unfinished step the answer is INCOMPLETE, which is
# not a pass and exits 1. Only a run whose steps all pass or are deliberately skipped passes.
function Get-GateVerdict {
    param([object[]]$Steps = @())
    if ((Get-GateFailureCount -Steps $Steps) -gt 0) { return 'FAIL' }
    if (@(Get-UnfinishedSteps -Steps $Steps).Count -gt 0) { return 'INCOMPLETE' }
    return 'PASS'
}

# The text after the verdict in the summary and on the console. An INCOMPLETE run names the steps that
# did not finish, so the verdict line alone says which step it was.
function Get-VerdictDetail {
    param([object[]]$Steps = @())
    $total = @($Steps).Count
    $passed = @($Steps | Where-Object Status -eq 'PASS').Count
    $deliberate = @($Steps | Where-Object { $_.Status -eq 'SKIP' -and (Test-DeliberateSkip -Note "$($_.Note)") }).Count
    $parts = [System.Collections.Generic.List[string]]::new()
    $parts.Add("$passed of $total steps passed")
    if ($deliberate) { $parts.Add("$deliberate skipped by scope or tier") }
    $unfinished = @(Get-UnfinishedSteps -Steps $Steps)
    if ($unfinished.Count) {
        $parts.Add('did not finish: ' + (@($unfinished | ForEach-Object { "$($_.Name) [$($_.Status)]" }) -join '; '))
    }
    $failed = @($Steps | Where-Object Status -eq 'FAIL')
    if ($failed.Count) {
        $parts.Add('failed: ' + (@($failed | ForEach-Object { $_.Name }) -join '; '))
    }
    return ($parts -join ', ')
}

# --- pytest step arguments ---------------------------------------------------------------------

# Both Python test steps run through `& $venvPy @Arguments`, so the interpreter must NOT appear
# in the list. Sharing one builder keeps the offline and -Postgres steps in the same shape; the
# e0e9d7f defect was `python.exe python.exe -m pytest`, which read the interpreter as a script.
function New-PytestArguments {
    param(
        [Parameter(Mandatory)][string]$PytestPath,
        [Parameter(Mandatory)][string]$JUnitPath,
        [Parameter(Mandatory)][string]$MarkerExpression
    )
    # Four workers, not "auto": the suite spends most of its time in filesystem I/O, and more
    # workers than this measured slower on the same tree. 1116 tests: 184 s serial, 68 s here,
    # with the same pass, skip and xfail counts. The flag goes last so every index above stays put.
    return @('-m', 'pytest', '-q', '-p', 'no:cacheprovider', '-m', $MarkerExpression, "--junitxml=$JUnitPath", $PytestPath, '-n', '4')
}

# Returns null when the list is safe to hand to `& $venvPy @Arguments`, otherwise the reason.
function Test-PytestArguments {
    param([string[]]$Arguments = @())
    if (-not $Arguments -or $Arguments.Count -eq 0) { return 'the argument list is empty' }
    if ($Arguments[0] -ne '-m') { return "the first argument is '$($Arguments[0])', not '-m'" }
    foreach ($argument in $Arguments) {
        if ($argument -match '(?i)(^|[\\/])(python|py)(\.exe)?$' -or $argument -match '(?i)scripts[\\/]python') {
            return "the argument list contains a Python interpreter: $argument"
        }
    }
    return $null
}

# --- web node_modules cache -------------------------------------------------------------------

# SHA-256 over package-lock.json, shortened the way the requirements key is. The lockfile pins
# the whole tree, so an unchanged lockfile can reuse an installed node_modules.
function Get-NodeModulesKey {
    [CmdletBinding()]
    param([Parameter(Mandatory)][string]$LockPath)
    if (-not (Test-Path -LiteralPath $LockPath -PathType Leaf)) {
        throw "package-lock.json not found: $LockPath"
    }
    $full = (Resolve-Path -LiteralPath $LockPath).Path
    $hash = [Security.Cryptography.SHA256]::HashData([IO.File]::ReadAllBytes($full))
    return -join ($hash[0..5] | ForEach-Object { $_.ToString('x2') })
}

# The worktree and the cache root must share a drive. A junction into a cache on the
# other drive makes webpack emit './C:/...' requests that cannot resolve. Only the drive roots are
# compared: two folders on one drive are fine.
function Test-GateRootsOnOneDrive {
    param([Parameter(Mandatory)][string]$EnvRoot, [Parameter(Mandatory)][string]$WorktreePath)
    $envDrive = [IO.Path]::GetPathRoot([IO.Path]::GetFullPath($EnvRoot))
    $wtDrive = [IO.Path]::GetPathRoot([IO.Path]::GetFullPath($WorktreePath))
    return [bool]($envDrive -and $wtDrive -and ($envDrive -ieq $wtDrive))
}

# Cache layout: <EnvRoot>/web-<key>/node_modules. The inner directory MUST be named
# node_modules: Node resolves a junction to its real path, and its walk-up looks for
# directories literally named node_modules. The first layout
# (<EnvRoot>/web-node_modules-<key>/<package>) put packages beside a directory not named
# node_modules, so an importer of a hoisted sibling failed with ERR_MODULE_NOT_FOUND.
function Get-NodeModulesCacheRoot {
    param([Parameter(Mandatory)][string]$EnvRoot, [Parameter(Mandatory)][string]$Key)
    return (Join-Path $EnvRoot "web-$Key")
}

# The desktop suite's tree: <EnvRoot>/desktop-<key>/node_modules, keyed by
# desktop/package-lock.json. Same inner-name and junction rules as the web cache above.
function Get-DesktopNodeModulesCacheRoot {
    param([Parameter(Mandatory)][string]$EnvRoot, [Parameter(Mandatory)][string]$Key)
    return (Join-Path $EnvRoot "desktop-$Key")
}

function Get-NodeModulesCacheTarget {
    param([Parameter(Mandatory)][string]$CacheRoot)
    return (Join-Path $CacheRoot 'node_modules')
}

# The one-run lock. It is one fixed path, not under -EnvRoot: the local gate runners read it there,
# so a gate started with a different -EnvRoot still excludes
# every other gate. Moving it under the private root would let two gates run at once.
function Get-GateLockFile {
    return 'D:/temp/pr-check-env/check-pr.lock'
}

# The first (broken) layout, kept only so an existing cache can be migrated in place.
function Get-LegacyNodeModulesCachePath {
    param([Parameter(Mandatory)][string]$EnvRoot, [Parameter(Mandatory)][string]$Key)
    return (Join-Path $EnvRoot "web-node_modules-$Key")
}

# A cache is not ready merely because it exists. On 2026-12-04 the shared web cache kept its
# .check-pr-ready marker and its node_modules directory while losing the whole node_modules/.bin
# and 92 of 1,148 packages, so three gate steps failed as if the PR under test had broken them
# ('depcruise' is not recognized, Cannot find module '@ag-ui/client', Cannot find module
# '@alloc/quick-lru'). Recovery cost a full npm ci. So readiness must also prove the tree can run
# the binaries the caller actually needs.
#
# Required is a caller parameter, not a fixed list: the web cache needs depcruise/eslint/next/
# vitest/tsc, while the desktop cache has only electron-builder and 7zip-bin. A fixed web list here
# would invalidate the healthy desktop cache on every run and force an npm ci each time.
# NOTE: an empty list keeps the old present-only rule, so this guard does not cover the desktop
# cache at all. That is deliberate; do not read it as protecting every cache.
# Test-Path only: this must stay cheap enough to run before every gate step.
function Test-NodeModulesCache {
    param(
        [Parameter(Mandatory)][string]$CacheRoot,
        [string[]]$RequiredBinaries = @(),
        [hashtable[]]$RequiredPackages = @()
    )
    $marker = Join-Path $CacheRoot '.check-pr-ready'
    $target = Get-NodeModulesCacheTarget -CacheRoot $CacheRoot
    if (-not (Test-Path -LiteralPath $marker -PathType Leaf)) { return $false }
    if (-not (Test-Path -LiteralPath $target -PathType Container)) { return $false }
    if ($RequiredBinaries.Count -eq 0 -and $RequiredPackages.Count -eq 0) { return $true }
    # An empty or absent .bin is exactly the damage this guards against; check it once, not per
    # binary, so the reason a cache was rejected is unambiguous in a log.
    $bin = Join-Path $target '.bin'
    if ($RequiredBinaries.Count -gt 0 -and -not (Test-Path -LiteralPath $bin -PathType Container)) { return $false }
    foreach ($name in $RequiredBinaries) {
        $shim = Join-Path $bin $name
        if (-not (Test-Path -LiteralPath $shim -PathType Leaf)) { return $false }
        # A 0-byte shim is not a runnable one, and a copy interrupted mid-write leaves exactly
        # that. -PathType Leaf is true for an empty file, so the length has to be checked too.
        if ((Get-Item -LiteralPath $shim -Force).Length -eq 0) { return $false }
    }
    # A shim only proves a name exists. The failure this rule was written for was 92 of 1,148
    # lockfile packages missing, and an npm .bin shim can survive its package being deleted: the
    # next step would then fail with "Cannot find module", the same false red this should prevent.
    # So each shim name is resolved to the package it belongs to and that package's manifest must
    # exist. This is the half that catches a package loss with .bin intact.
    foreach ($pair in $RequiredPackages) {
        $manifest = Join-Path (Join-Path $target $pair.Package) 'package.json'
        if (-not (Test-Path -LiteralPath $manifest -PathType Leaf)) { return $false }
    }
    return $true
}

# Shim name -> the package that must exist for the shim to mean anything. Data beside the rule so
# the map and the binary list cannot drift apart unremarked.
$script:WebRequiredPackages = @(
    @{ Binary = 'depcruise'; Package = 'dependency-cruiser' }
    @{ Binary = 'eslint';   Package = 'eslint' }
    @{ Binary = 'next';     Package = 'next' }
    @{ Binary = 'vitest';   Package = 'vitest' }
    @{ Binary = 'tsc';      Package = 'typescript' }
)

# The binaries the web gate invokes through node_modules/.bin, derived from the map above so a
# name can never be listed in one and missing from the other.
$script:WebRequiredBinaries = @($script:WebRequiredPackages | ForEach-Object { $_.Binary })

# Removes a junction or directory symlink without touching its target, and reports whether it
# removed one. A real directory is left in place (the caller decides what to do with it).
function Remove-DirectoryLink {
    param([Parameter(Mandatory)][string]$Path)
    if (-not (Test-Path -LiteralPath $Path)) { return $false }
    $item = Get-Item -LiteralPath $Path -Force
    if ($item.Attributes -band [IO.FileAttributes]::ReparsePoint) {
        [IO.Directory]::Delete($Path, $false)
        return $true
    }
    return $false
}

# Links WebDir/node_modules to the cache's inner node_modules, replacing a link or a real tree.
function Connect-NodeModulesLink {
    param([Parameter(Mandatory)][string]$WebDir, [Parameter(Mandatory)][string]$CacheRoot)
    $link = Join-Path $WebDir 'node_modules'
    [void](Remove-DirectoryLink -Path $link)
    if (Test-Path -LiteralPath $link) { Remove-Item -LiteralPath $link -Recurse -Force }
    New-Item -ItemType Junction -Path $link -Target (Get-NodeModulesCacheTarget -CacheRoot $CacheRoot) | Out-Null
}

# Migrates a ready cache from the flat layout into the inner node_modules. Each entry is a
# rename on the same volume, so a 0.86 GB tree moves in tens of seconds (49 s here) instead of a
# 36-minute npm ci. Returns false when there is no ready legacy cache to migrate.
function Move-LegacyNodeModulesCache {
    param([Parameter(Mandatory)][string]$LegacyCacheDir, [Parameter(Mandatory)][string]$CacheRoot)
    if (-not (Test-Path -LiteralPath (Join-Path $LegacyCacheDir '.check-pr-ready') -PathType Leaf)) { return $false }
    $target = Get-NodeModulesCacheTarget -CacheRoot $CacheRoot
    New-Item -ItemType Directory -Force -Path $target | Out-Null
    foreach ($entry in (Get-ChildItem -LiteralPath $LegacyCacheDir -Force)) {
        if ($entry.Name -eq '.check-pr-ready') { continue }
        Move-Item -LiteralPath $entry.FullName -Destination $target
    }
    Remove-Item -LiteralPath $LegacyCacheDir -Recurse -Force -ErrorAction SilentlyContinue
    New-Item -ItemType File -Path (Join-Path $CacheRoot '.check-pr-ready') | Out-Null
    return $true
}

# Installs node_modules into <CacheRoot>/node_modules once per lockfile key and links it into
# WebDir on every run. Returns:
#   cached           the new layout was ready; Install was not called
#   migrated         an old flat cache was renamed into the new layout; Install was not called
#   installed        Install ran, its node_modules was moved into the cache and linked back
#   failed           Install returned a non-zero exit code
#   no-node-modules  Install succeeded but produced no node_modules
# On a miss, Install writes node_modules under WebDir exactly as before; the move into the cache
# is a rename when both live on one volume (they do: both under D:/temp).
function Enable-NodeModulesCache {
    [CmdletBinding()]
    param(
        [Parameter(Mandatory)][string]$WebDir,
        [Parameter(Mandatory)][string]$CacheRoot,
        [string]$LegacyCacheDir,
        # Passed through to Test-NodeModulesCache. Empty keeps the old present-only semantics, which
        # is right for the desktop cache: it has no next/vitest/depcruise, only electron-builder.
        [string[]]$RequiredBinaries = @(),
        [hashtable[]]$RequiredPackages = @(),
        [Parameter(Mandatory)][scriptblock]$Install
    )
    $link = Join-Path $WebDir 'node_modules'
    if (Test-NodeModulesCache -CacheRoot $CacheRoot -RequiredBinaries $RequiredBinaries -RequiredPackages $RequiredPackages) {
        Connect-NodeModulesLink -WebDir $WebDir -CacheRoot $CacheRoot
        # If an old flat cache is still lying around, the new layout supersedes it; drop it so
        # the two do not double the disk use.
        if ($LegacyCacheDir -and (Test-Path -LiteralPath $LegacyCacheDir)) {
            Remove-Item -LiteralPath $LegacyCacheDir -Recurse -Force -ErrorAction SilentlyContinue
        }
        return 'cached'
    }

    if (Test-Path -LiteralPath $CacheRoot) {
        # No ready marker: an earlier run was interrupted. The directory is ours, so replace it.
        Remove-Item -LiteralPath $CacheRoot -Recurse -Force
    }
    # A junction from a previous run must not be mistaken for the install output.
    [void](Remove-DirectoryLink -Path $link)
    if ($LegacyCacheDir -and (Test-Path -LiteralPath $LegacyCacheDir)) {
        if (Move-LegacyNodeModulesCache -LegacyCacheDir $LegacyCacheDir -CacheRoot $CacheRoot) {
            Connect-NodeModulesLink -WebDir $WebDir -CacheRoot $CacheRoot
            return 'migrated'
        }
        # No ready marker: an interrupted old layout. It is ours; drop it and install clean.
        Remove-Item -LiteralPath $LegacyCacheDir -Recurse -Force -ErrorAction SilentlyContinue
    }

    $code = & $Install
    if ($null -ne $code -and [int]$code -ne 0) { return 'failed' }
    if (-not (Test-Path -LiteralPath $link)) { return 'no-node-modules' }

    # The install itself succeeded. Only the move into the cache, or linking it back, can fail
    # here, so a failure is returned as its own result and never reads as a failed npm ci.
    try {
        New-Item -ItemType Directory -Force -Path $CacheRoot -ErrorAction Stop | Out-Null
        Move-Item -LiteralPath $link -Destination (Get-NodeModulesCacheTarget -CacheRoot $CacheRoot) -ErrorAction Stop
        New-Item -ItemType File -Path (Join-Path $CacheRoot '.check-pr-ready') -ErrorAction Stop | Out-Null
        Connect-NodeModulesLink -WebDir $WebDir -CacheRoot $CacheRoot
    }
    catch {
        $script:CacheMoveError = $_.Exception.Message
        return 'cache-move-failed'
    }
    return 'installed'
}

# --- node processes that can hold node_modules open -------------------------------------------

# Pure matcher (unit-tested): a command line that names a protected root, or a loaded module
# (.node binding) under one, means the process may hold files the gate has to unlink.
function Get-ProcessHolderMatch {
    param([string]$CommandLine, [string[]]$ModulePaths = @(), [string[]]$Roots = @())
    foreach ($root in $Roots) {
        if ([string]::IsNullOrWhiteSpace($root)) { continue }
        $normalized = $root.TrimEnd('\')
        if ($CommandLine) {
            # Match only at a path boundary: pr-check-other is not under pr-check.
            $at = 0
            while ($at -lt $CommandLine.Length) {
                $index = $CommandLine.IndexOf($normalized, $at, [StringComparison]::OrdinalIgnoreCase)
                if ($index -lt 0) { break }
                $end = $index + $normalized.Length
                $next = if ($end -lt $CommandLine.Length) { [string]$CommandLine[$end] } else { '' }
                if ($next -eq '' -or $next -eq '\' -or $next -eq '"' -or $next -eq "'" -or [char]::IsWhiteSpace($CommandLine[$end])) {
                    return "command line names $normalized"
                }
                $at = $index + 1
            }
        }
        foreach ($module in $ModulePaths) {
            if ([string]::IsNullOrWhiteSpace($module)) { continue }
            if ($module.Equals($normalized, [StringComparison]::OrdinalIgnoreCase) -or
                $module.StartsWith($normalized + '\', [StringComparison]::OrdinalIgnoreCase)) {
                return "loaded module $module"
            }
        }
    }
    return $null
}

# Node processes whose command line or loaded modules are under one of the roots. It never
# returns, and never kills, a process outside the roots.
function Get-NodeModulesHolder {
    [CmdletBinding()]
    param([Parameter(Mandatory)][string[]]$Roots)
    $holders = [System.Collections.Generic.List[object]]::new()
    foreach ($process in (Get-CimInstance Win32_Process -Filter "Name='node.exe'" -ErrorAction SilentlyContinue)) {
        $modules = @()
        try {
            $live = Get-Process -Id $process.ProcessId -ErrorAction Stop
            $modules = @($live.Modules | ForEach-Object { $_.FileName })
        }
        catch { $modules = @() }
        $reason = Get-ProcessHolderMatch -CommandLine "$($process.CommandLine)" -ModulePaths $modules -Roots $Roots
        if ($reason) {
            $matched = if ($reason -like 'loaded module *') { $reason.Substring('loaded module '.Length) } else { $reason.Substring('command line names '.Length) }
            $holders.Add([pscustomobject]@{
                    Id          = [int]$process.ProcessId
                    MatchedPath = $matched
                    CommandLine = "$($process.CommandLine)"
                    Reason      = $reason
                })
        }
    }
    return $holders
}

# One line per holder, naming pid, path and command line.
function Format-NodeModulesHolder {
    param([object[]]$Holders = @())
    return (@($Holders | ForEach-Object {
                "pid $($_.Id) holds $($_.MatchedPath) (command line: $($_.CommandLine))"
            }) -join '; ')
}

# Fails before the clean or npm ci when a node process still holds a file, instead of letting
# the unlink fail later with EPERM. Nothing is killed.
function Assert-NoNodeModulesHolder {
    param([Parameter(Mandatory)][string[]]$Roots)
    $holders = @(Get-NodeModulesHolder -Roots $Roots)
    if ($holders.Count -gt 0) {
        throw "A node process still holds node_modules: $(Format-NodeModulesHolder -Holders $holders). Stop it and re-run; nothing was killed."
    }
}

# --- Docker -----------------------------------------------------------------------------------

# Returns null when Docker answers, otherwise a sentence naming what is wrong. `docker info`
# is the cheapest command that fails when the engine is stopped; it never starts anything.
function Get-DockerBlockReason {
    [CmdletBinding()]
    param([string]$DockerCommand = 'docker')
    $command = Get-Command $DockerCommand -ErrorAction SilentlyContinue
    if (-not $command) { return 'Docker is not installed or not on PATH' }
    & $command.Source info *> $null
    if ($LASTEXITCODE -ne 0) { return 'Docker is not running' }
    return $null
}
