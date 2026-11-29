#!/usr/bin/env pwsh
<#
.SYNOPSIS
Checks for release-lock.ps1 without running a release.

.DESCRIPTION
Covers the marker desktop/scripts/release.ps1 leaves in the tree: write, read and remove it,
removal when there is nothing to remove, and the two cases the next run must report - a live pid
(a build is still running) and a dead pid (a killed build left the marker behind). The marker is
the only way a session can tell that a build runs from a worktree no agent lives in, so a leak
has to be loud rather than silent.

Run it from anywhere:

    pwsh desktop/tests/release-lock.tests.ps1

Scratch files go under %TEMP% (or -ScratchRoot) and are deleted. Exit code 0 when every check
passes, 1 otherwise.
#>
[CmdletBinding()]
param(
    [string]$ScratchRoot = ''
)

$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot '../scripts/release-lock.ps1')

if (-not $ScratchRoot) {
    $ScratchRoot = if ($env:MTOS_TEST_SCRATCH) { $env:MTOS_TEST_SCRATCH } else { [IO.Path]::GetTempPath() }
}
$scratch = Join-Path $ScratchRoot ("release-lock-test-" + [guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Force -Path $scratch | Out-Null
$script:failures = 0

function Check([string]$Name, [scriptblock]$Body) {
    try {
        & $Body
        Write-Host "ok   $Name" -ForegroundColor Green
    }
    catch {
        $script:failures++
        Write-Host "FAIL $Name" -ForegroundColor Red
        Write-Host "     $($_.Exception.Message)" -ForegroundColor Red
    }
}

function New-CaseDir([string]$Name) {
    $dir = Join-Path $scratch $Name
    New-Item -ItemType Directory -Force -Path $dir | Out-Null
    return $dir
}

function Write-LockFile([string]$Dir, [object]$Lock) {
    $path = Join-Path $Dir '.release.lock'
    Set-Content -LiteralPath $path -Value ($Lock | ConvertTo-Json) -Encoding utf8
    return $path
}

function Assert-Throws([scriptblock]$Body, [string]$Pattern) {
    try {
        & $Body
    }
    catch {
        if ($_.Exception.Message -notmatch $Pattern) {
            throw "message did not match '$Pattern': $($_.Exception.Message)"
        }
        return
    }
    throw "expected a refusal matching '$Pattern', nothing was thrown"
}

try {
    Check 'writes pid, start time, version and commit, then removes the file' {
        $dir = New-CaseDir 'round-trip'
        $path = New-ReleaseLock -Desktop $dir -Version '0.0.4' -Commit 'abcdef1234567'
        if (-not (Test-Path -LiteralPath $path)) { throw 'no marker was written' }
        $lock = Get-Content -Raw -LiteralPath $path | ConvertFrom-Json
        if ($lock.pid -ne $PID) { throw "pid is $($lock.pid), not $PID" }
        if (-not $lock.started_at) { throw 'started_at is empty' }
        if ($lock.version -ne '0.0.4') { throw "version is $($lock.version)" }
        if ($lock.commit -ne 'abcdef1234567') { throw "commit is $($lock.commit)" }
        Remove-ReleaseLock -Desktop $dir
        if (Test-Path -LiteralPath $path) { throw 'the marker survived its removal' }
    }

    Check 'removing a marker that is not there is a no-op' {
        $dir = New-CaseDir 'no-marker'
        Remove-ReleaseLock -Desktop $dir
        if (Test-Path -LiteralPath (Join-Path $dir '.release.lock')) { throw 'a marker appeared' }
    }

    Check 'nothing is written by the check when the tree is clean' {
        $dir = New-CaseDir 'clean-check'
        Assert-NoReleaseLock -Desktop $dir
        if (Test-Path -LiteralPath (Join-Path $dir '.release.lock')) { throw 'the check wrote a marker' }
    }

    Check 'a live pid is reported as a build that is already running' {
        $dir = New-CaseDir 'live'
        Write-LockFile $dir ([ordered]@{ pid = $PID; started_at = '2026-11-28T13:33:00+07:00'; version = '0.0.4'; commit = 'deadbeef' }) | Out-Null
        Assert-Throws { Assert-NoReleaseLock -Desktop $dir } 'already running from this tree'
        Assert-Throws { Assert-NoReleaseLock -Desktop $dir } 'Wait for pid'
        Assert-Throws { Assert-NoReleaseLock -Desktop $dir } 'remove .*\.release\.lock yourself'
    }

    Check 'a dead pid is reported as a build that did not finish, with its details' {
        $dir = New-CaseDir 'stale'
        $gone = Start-Process -FilePath (Get-Process -Id $PID).Path -ArgumentList '-NoProfile', '-Command', 'exit 0' -PassThru -WindowStyle Hidden
        $gone.WaitForExit()
        $deadPid = $gone.Id
        Write-LockFile $dir ([ordered]@{ pid = $deadPid; started_at = '2026-11-28T13:33:00+07:00'; version = '0.0.4'; commit = 'deadbeef' }) | Out-Null
        Assert-Throws { Assert-NoReleaseLock -Desktop $dir } 'did not finish'
        Assert-Throws { Assert-NoReleaseLock -Desktop $dir } "pid $deadPid is no longer running"
        Assert-Throws { Assert-NoReleaseLock -Desktop $dir } 'version 0.0.4, commit deadbeef'
        Assert-Throws { Assert-NoReleaseLock -Desktop $dir } 'left behind on purpose'
    }

    Check 'a marker that is not JSON is refused with a readable message' {
        $dir = New-CaseDir 'broken'
        Set-Content -LiteralPath (Join-Path $dir '.release.lock') -Value '{not json' -Encoding utf8
        Assert-Throws { Assert-NoReleaseLock -Desktop $dir } 'cannot be read as JSON'
    }

    Check 'a marker without pid, start time, version and commit is refused' {
        $dir = New-CaseDir 'partial'
        Write-LockFile $dir ([ordered]@{ pid = 1234 }) | Out-Null
        Assert-Throws { Assert-NoReleaseLock -Desktop $dir } 'does not name the pid, start time, version and commit'
    }
}
finally {
    Remove-Item -LiteralPath $scratch -Recurse -Force -ErrorAction SilentlyContinue
}

Write-Host ''
if ($script:failures) {
    Write-Host "$($script:failures) check(s) failed" -ForegroundColor Red
    exit 1
}
Write-Host 'all release-lock checks passed' -ForegroundColor Green
exit 0
