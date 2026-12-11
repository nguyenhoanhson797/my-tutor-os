#!/usr/bin/env pwsh
<#
.SYNOPSIS
Regression test for the vitest step's retry: a retry that runs every missing file passes.

.DESCRIPTION
check-pr.ps1 runs a whole gate when it is executed, so this test does not dot-source it. It reads
the file's syntax tree, loads only the two functions the vitest step is built from, and drives
Invoke-VitestGate with a fake vitest: a PowerShell script run through the current pwsh, standing in
for node. No Node, no web tree, no gate, no network.

The first scenario is the one PR #141 hit. The first vitest run prints a worker start-up timeout and
four selected spec files never start; the retry starts all four and exits 0. The step used to return
the first run's nonzero exit code and report FAIL. When the forks retry still leaves files
unstarted, the threads pool gets the last attempt on those files and the row note names the pool.
Guards keep the fix from swallowing real failures: a run whose every attempt times out fails, and a
run with failing tests fails.

    pwsh monolith/runtime/check-pr-vitest.tests.ps1

Scratch files go under %TEMP% (or -ScratchRoot / MTOS_TEST_SCRATCH) and are deleted.
Exit code 0 when every check passes, 1 otherwise.
#>
[CmdletBinding()]
param(
    [string]$ScratchRoot = ''
)

$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'check-pr-decisions.ps1')

# Load the step functions from check-pr.ps1's syntax tree: the shipped source is what runs here,
# but the file's main body (which checks out a PR and runs the gate) never executes.
$checkPrPath = Join-Path $PSScriptRoot 'check-pr.ps1'
$parseTokens = $null
$parseErrors = $null
$checkPrAst = [System.Management.Automation.Language.Parser]::ParseFile($checkPrPath, [ref]$parseTokens, [ref]$parseErrors)
if ($parseErrors.Count -gt 0) {
    Write-Host "FAIL check-pr.ps1 does not parse: $($parseErrors[0].Message)" -ForegroundColor Red
    exit 1
}
$neededFunctions = @('Invoke-VitestGate', 'Get-JUnitSuiteNames')
$loadedFunctions = @()
foreach ($node in $checkPrAst.FindAll({ param($candidate) $candidate -is [System.Management.Automation.Language.FunctionDefinitionAst] }, $true)) {
    if ($neededFunctions -contains $node.Name) {
        . ([scriptblock]::Create($node.Extent.Text))
        $loadedFunctions += $node.Name
    }
}
$notFound = @($neededFunctions | Where-Object { $loadedFunctions -notcontains $_ })
if ($notFound.Count -gt 0) {
    Write-Host "FAIL check-pr.ps1 no longer defines: $($notFound -join ', ')" -ForegroundColor Red
    exit 1
}

$script:Checks = 0
$script:Failed = 0

function Check([string]$Name, [bool]$Condition) {
    $script:Checks++
    if ($Condition) { Write-Host "ok   $Name" }
    else { $script:Failed++; Write-Host "FAIL $Name" -ForegroundColor Red }
}

function Check-Equal([string]$Name, $Expected, $Actual) {
    $script:Checks++
    if ("$Expected" -ceq "$Actual") { Write-Host "ok   $Name" }
    else {
        $script:Failed++
        Write-Host "FAIL $Name`: expected [$Expected], got [$Actual]" -ForegroundColor Red
    }
}

if (-not $ScratchRoot) {
    $ScratchRoot = if ($env:MTOS_TEST_SCRATCH) { $env:MTOS_TEST_SCRATCH } else { [IO.Path]::GetTempPath() }
}
$root = Join-Path $ScratchRoot ("check-pr-vitest-" + [guid]::NewGuid().ToString('N').Substring(0, 8))
New-Item -ItemType Directory -Force -Path $root | Out-Null

# The fake vitest reads its spec list and its mode from the environment so one script covers all
# the scenarios: a timeout that the forks retry fixes, a timeout only the threads-pool fallback
# fixes, a timeout that survives every attempt, and a plain test failure.
$fakeSource = @'
param()
$specs = @($env:MTOS_FAKE_SPECS -split "`n" | Where-Object { $_ })
$junit = ''
$junitIndex = -1
for ($i = 0; $i -lt $args.Count; $i++) {
    if ("$($args[$i])" -like '--outputFile.junit=*') { $junitIndex = $i; break }
}
if ($junitIndex -ge 0) {
    $junit = "$($args[$junitIndex])".Substring('--outputFile.junit='.Length)
    # Starting this script through pwsh re-parses `--flag=D:\path` and splits the drive colon into
    # a second argument; put it back so the report lands where the gate reads it.
    if ($junit -match '^[A-Za-z]$' -and $junitIndex + 1 -lt $args.Count -and "$($args[$junitIndex + 1])" -match '^[\\/]') {
        $junit = "$junit`:$([string]$args[$junitIndex + 1])"
    }
}

function Write-Report([string[]]$Names) {
    $suites = @($Names | ForEach-Object {
            $name = [System.Security.SecurityElement]::Escape($_)
            "<testsuite name=`"$name`" tests=`"1`"><testcase name=`"case`" classname=`"$name`" /></testsuite>"
        }) -join ''
    "<?xml version=`"1.0`" encoding=`"UTF-8`"?><testsuites>$suites</testsuites>" |
        Set-Content -LiteralPath $junit -NoNewline
}

if ($args -contains 'list') {
    $jsonIndex = [array]::IndexOf($args, '--json')
    $jsonPath = $args[$jsonIndex + 1]
    @($specs | ForEach-Object { [pscustomobject]@{ file = $_ } }) |
        ConvertTo-Json -Compress | Set-Content -LiteralPath $jsonPath -NoNewline
    exit 0
}

if ($env:MTOS_FAKE_TEST_FAILURE -eq '1') {
    Write-Report $specs
    'Test Files  1 failed (1)'
    exit 1
}

# The hang shape: the run starts, writes the suites that finished before the hang, then never
# exits. The gate must kill it at the deadline and call the step a timeout, not a test failure.
if ($env:MTOS_FAKE_RUN_HANG -eq '1') {
    Write-Report @($specs | Select-Object -First 1)
    'Test Files  1 passed (4)'
    Start-Sleep -Seconds 600
    exit 0
}

# The threads-pool fallback shape: forks workers never start, threads workers do.
if ($env:MTOS_FAKE_THREADS_RESCUE -eq '1' -and $args -contains '--pool=threads') {
    Write-Report @($args | Where-Object { $_ -like '*.spec.ts' })
    exit 0
}

$firstRun = -not (Test-Path -LiteralPath $env:MTOS_FAKE_STATE)
if ($firstRun) { Set-Content -LiteralPath $env:MTOS_FAKE_STATE -Value 'first run' }
if ($firstRun -or $env:MTOS_FAKE_RETRY_TIMEOUT -eq '1') {
    Write-Report @()
    'Error: Failed to start threads worker: Timeout waiting for worker to respond'
    exit 1
}

Write-Report @($args | Where-Object { $_ -like '*.spec.ts' })
exit 0
'@
$fakeVitest = Join-Path $root 'fake-vitest.ps1'
Set-Content -LiteralPath $fakeVitest -Value $fakeSource -NoNewline

# The step runs `& $Node $VitestBin @args`, so the current pwsh is a faithful stand-in for node.
$fakeNode = (Get-Process -Id $PID).Path
if (-not $fakeNode) {
    Write-Host 'FAIL could not resolve the current pwsh executable' -ForegroundColor Red
    exit 1
}

$specs = @(
    'application/web/tests/features/a.spec.ts'
    'application/web/tests/features/b.spec.ts'
    'application/web/tests/features/c.spec.ts'
    'application/web/tests/features/d.spec.ts'
)

function Invoke-Scenario {
    param(
        [Parameter(Mandatory)][string]$Name,
        [switch]$RetryTimeout,
        [switch]$ThreadsRescue,
        [switch]$TestFailure,
        [switch]$RunHang,
        [int]$RunTimeoutSeconds = 0
    )
    $dir = Join-Path $root $Name
    New-Item -ItemType Directory -Force -Path $dir | Out-Null
    $env:MTOS_FAKE_SPECS = $specs -join "`n"
    $env:MTOS_FAKE_STATE = Join-Path $dir 'fake-state.txt'
    $env:MTOS_FAKE_RETRY_TIMEOUT = if ($RetryTimeout) { '1' } else { '' }
    $env:MTOS_FAKE_THREADS_RESCUE = if ($ThreadsRescue) { '1' } else { '' }
    $env:MTOS_FAKE_TEST_FAILURE = if ($TestFailure) { '1' } else { '' }
    $env:MTOS_FAKE_RUN_HANG = if ($RunHang) { '1' } else { '' }
    $script:RunDir = $dir
    $script:StepNote = ''
    $script:StepTimedOut = $false
    $log = Join-Path $dir 'vitest.log'
    $gateParams = @{
        Log       = $log
        Node      = $fakeNode
        VitestBin = $fakeVitest
        JUnitPath = (Join-Path $dir 'junit.xml')
        Workers   = 2
    }
    if ($RunTimeoutSeconds -gt 0) { $gateParams.RunTimeoutSeconds = $RunTimeoutSeconds }
    $code = Invoke-VitestGate @gateParams
    return [pscustomobject]@{
        Code     = $code
        Note     = $script:StepNote
        TimedOut = $script:StepTimedOut
        Log      = (Get-Content -LiteralPath $log -Raw)
    }
}

try {
    $retryPassed = Invoke-Scenario -Name 'retry-passes'
    Check-Equal 'a retry that starts every missing file exits 0' 0 $retryPassed.Code
    Check 'the step note reports the four files the retry started' ($retryPassed.Note -match 'retried 4 file\(s\) that did not start, all ran')
    Check 'the log counts the four files the retry ran' ($retryPassed.Log -match 'retry ran 4 of 4')

    $threadsRescued = Invoke-Scenario -Name 'threads-rescue' -RetryTimeout -ThreadsRescue
    Check-Equal 'a threads fallback that starts every file the forks retry missed exits 0' 0 $threadsRescued.Code
    Check 'the step note names the threads pool and the files it ran' ($threadsRescued.Note -match 'threads-pool fallback \(pool threads\) ran the 4 file\(s\) the forks retry left unstarted, all ran')
    Check 'the log counts the files the threads fallback ran' ($threadsRescued.Log -match 'threads-pool fallback ran 4 of 4')

    $retryTimedOut = Invoke-Scenario -Name 'retry-times-out' -RetryTimeout
    Check-Equal 'a run whose every attempt times out exits 1' 1 $retryTimedOut.Code
    Check 'the step note says the threads fallback also timed out' ($retryTimedOut.Note -match 'the threads-pool fallback also hit a worker start-up timeout')
    Check 'the failed step note still names the threads pool' ($retryTimedOut.Note -match 'pool threads')

    $testsFailed = Invoke-Scenario -Name 'tests-fail' -TestFailure
    Check-Equal 'a run with failing tests exits 1' 1 $testsFailed.Code

    # --- a run that never exits is killed at its deadline ---------------------------
    # PR #288's fast-tier gate entered the vitest RUN, lost two of three worker processes to low
    # free RAM, and then sat at 0.3-0.6 CPU-seconds per minute with no output and no exit. The
    # run call had no deadline, so it held the gate's lock until a person killed it and the gate
    # produced no verdict. The stub below is that shape: it writes one suite and then never exits.
    $hung = Invoke-Scenario -Name 'run-hangs' -RunHang -RunTimeoutSeconds 3
    Check 'a run past RunTimeoutSeconds is killed and reported' ($hung.Code -eq 1)
    Check 'the killed run is classified as a timeout, not a test failure' ($hung.TimedOut -eq $true)
    Check 'the note says it is a bounded timeout' ($hung.Note -like 'bounded timeout:*')
    Check 'the note says it is not a test result' ($hung.Note -like '*not a test result*')
    Check 'the note names the deadline that fired' ($hung.Note -like '*exceeded 3s and was killed*')
    Check 'the note states the partial evidence as partial' ($hung.Note -like '*1 of 4 selected spec file(s)*partial evidence, not a verdict*')
    Check 'the log records the kill' ($hung.Log -match 'exceeded 3s and was killed')
    Check-Equal 'the hung stub really had not exited when the deadline fired' 1 $hung.Code

    # Resolve-StepStatus is what turns the flag above into the row's status; pinned here too so the
    # gate's own use of it cannot drift from the tested classification.
    Check-Equal 'the killed run resolves to TIMEOUT, never FAIL' 'TIMEOUT' (Resolve-StepStatus -TimedOut $hung.TimedOut -ExitCode 1 -FailedTests 0)
    Check-Equal 'a completed failing run still resolves to FAIL' 'FAIL' (Resolve-StepStatus -TimedOut $testsFailed.TimedOut -ExitCode $testsFailed.Code)
}
finally {
    foreach ($name in 'MTOS_FAKE_SPECS', 'MTOS_FAKE_STATE', 'MTOS_FAKE_RETRY_TIMEOUT', 'MTOS_FAKE_THREADS_RESCUE', 'MTOS_FAKE_TEST_FAILURE', 'MTOS_FAKE_RUN_HANG') {
        Remove-Item -LiteralPath "Env:$name" -ErrorAction SilentlyContinue
    }
    Remove-Item -LiteralPath $root -Recurse -Force -ErrorAction SilentlyContinue
}

Write-Host ''
if ($script:Failed) {
    Write-Host "$($script:Failed) of $($script:Checks) checks failed" -ForegroundColor Red
    exit 1
}
Write-Host "all $($script:Checks) checks passed" -ForegroundColor Green
exit 0
