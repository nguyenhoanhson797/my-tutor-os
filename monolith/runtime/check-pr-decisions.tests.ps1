#!/usr/bin/env pwsh
<#
.SYNOPSIS
Checks for check-pr-decisions.ps1, without Pester and without running a gate.

.DESCRIPTION
Covers the two decisions the fast gate depends on - which half of the gate a diff needs, and
whether a node_modules cache may be reused - plus the verdict rule that keeps a deliberate scope
skip from failing the run, and the Docker check that replaces the raw exit 127.

Run it from anywhere:

    pwsh monolith/runtime/check-pr-decisions.tests.ps1

Scratch files go under %TEMP% (or -ScratchRoot / MTOS_TEST_SCRATCH) and are deleted. Nothing
outside that folder is created, read for writing, or removed. The junction tests need Windows.

Exit code 0 when every check passes, 1 otherwise.
#>
[CmdletBinding()]
param(
    [string]$ScratchRoot = ''
)

$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'check-pr-decisions.ps1')

if (-not $ScratchRoot) {
    $ScratchRoot = if ($env:MTOS_TEST_SCRATCH) { $env:MTOS_TEST_SCRATCH } else { [IO.Path]::GetTempPath() }
}
$root = Join-Path $ScratchRoot ("check-pr-decisions-" + [guid]::NewGuid().ToString('N').Substring(0, 8))
New-Item -ItemType Directory -Force -Path $root | Out-Null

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

function New-Step([string]$Status, [string]$Note) {
    return [pscustomobject]@{ Status = $Status; Note = $Note }
}

function New-FakeTree([string]$Directory) {
    New-Item -ItemType Directory -Force -Path (Join-Path $Directory 'pkg') | Out-Null
    Set-Content -LiteralPath (Join-Path $Directory 'pkg/index.js') -Value 'module.exports = 1;' -NoNewline
}

$oldPath = $env:PATH
$webDir = Join-Path $root 'web'
try {
    # --- cache key: package-lock hash ---------------------------------------------------------
    $lockA = Join-Path $root 'lock-a.json'
    $lockB = Join-Path $root 'lock-b.json'
    Set-Content -LiteralPath $lockA -Value '{"lockfileVersion":3,"packages":{}}' -NoNewline
    Set-Content -LiteralPath $lockB -Value '{"lockfileVersion":3,"packages":{"x":1}}' -NoNewline

    $keyA = Get-NodeModulesKey -LockPath $lockA
    $keyA2 = Get-NodeModulesKey -LockPath $lockA
    $keyB = Get-NodeModulesKey -LockPath $lockB
    Check 'key is 12 lowercase hex characters' ($keyA -match '^[0-9a-f]{12}$')
    Check-Equal 'same lockfile gives the same key' $keyA $keyA2
    Check 'changed lockfile gives a new key' ($keyA -ne $keyB)

    # --- area of one path ---------------------------------------------------------------------
    Check-Equal 'web app path' 'web' (Get-PathArea 'monolith/application/web/app/page.tsx')
    Check-Equal 'web app path with backslashes' 'web' (Get-PathArea 'monolith\application\web\app\page.tsx')
    Check-Equal 'web lockfile' 'web' (Get-PathArea 'monolith/application/web/package-lock.json')
    Check-Equal 'monolith desktop path' 'web' (Get-PathArea 'monolith/desktop/main.js')
    Check-Equal 'legacy desktop path' 'web' (Get-PathArea 'desktop/src/config.js')
    Check-Equal 'docs tree' 'docs' (Get-PathArea 'docs/evidence/lesson/after.png')
    Check-Equal 'root Markdown file' 'docs' (Get-PathArea 'README.md')
    Check-Equal 'backend source' 'backend' (Get-PathArea 'monolith/application/mytutoros/platform/app.py')
    Check-Equal 'backend test' 'backend' (Get-PathArea 'monolith/application/tests/platform/test_app.py')
    Check-Equal 'blank path has no area' '' (Get-PathArea '   ')

    # --- scope of a diff ----------------------------------------------------------------------
    $backendOnly = Get-ScopeDecision -Paths @('monolith/application/mytutoros/platform/app.py', 'monolith/application/tests/platform/test_app.py')
    Check 'backend-only diff runs backend' $backendOnly.RunBackend
    Check 'backend-only diff skips web' (-not $backendOnly.RunWeb)
    Check-Equal 'backend-only diff counts' '2 backend, 0 web, 0 docs' "$($backendOnly.BackendCount) backend, $($backendOnly.WebCount) web, $($backendOnly.DocsCount) docs"

    $webOnly = Get-ScopeDecision -Paths @('monolith/application/web/features/tutor/LessonMap.tsx')
    Check 'web-only diff runs web' $webOnly.RunWeb
    Check 'web-only diff skips backend' (-not $webOnly.RunBackend)

    $docsOnly = Get-ScopeDecision -Paths @('docs/evidence/x/README.md', 'README.md')
    Check 'docs-only diff skips web' (-not $docsOnly.RunWeb)
    Check 'docs-only diff skips backend' (-not $docsOnly.RunBackend)

    $mixed = Get-ScopeDecision -Paths @('monolith/application/mytutoros/api.py', 'monolith/application/web/app/page.tsx', 'docs/a.md')
    Check 'mixed diff runs web' $mixed.RunWeb
    Check 'mixed diff runs backend' $mixed.RunBackend

    $webAndDocs = Get-ScopeDecision -Paths @('monolith/application/web/app/page.tsx', 'docs/a.md')
    Check 'web+docs diff runs web' $webAndDocs.RunWeb
    Check 'web+docs diff skips backend' (-not $webAndDocs.RunBackend)

    $noDiff = Get-ScopeDecision -Paths @()
    Check 'empty diff runs web (never greener by accident)' $noDiff.RunWeb
    Check 'empty diff runs backend (never greener by accident)' $noDiff.RunBackend

    $forced = Get-ScopeDecision -Paths @('docs/a.md') -ForceAll
    Check 'ForceAll runs web' $forced.RunWeb
    Check 'ForceAll runs backend' $forced.RunBackend

    # --- the note printed for a scope skip, and the verdict --------------------------------
    Check-Equal 'web skip note is literal' 'SKIPPED (no changes in web)' (Get-ScopeSkipReason 'web')
    Check-Equal 'backend skip note is literal' 'SKIPPED (no changes in backend)' (Get-ScopeSkipReason 'backend')
    Check 'scope skip is recognised' (Test-ScopeSkip -Note 'SKIPPED (no changes in web)')
    Check 'prerequisite skip is not a scope skip' (-not (Test-ScopeSkip -Note 'skipped: npm ci did not finish'))

    $pass = New-Step 'PASS' ''
    $fail = New-Step 'FAIL' 'exit 1; see log'
    $scopeSkip = New-Step 'SKIP' 'SKIPPED (no changes in web)'
    $needSkip = New-Step 'SKIP' 'skipped: npm ci did not finish'
    Check-Equal 'pass plus scope skip is no failure' 0 (Get-GateFailureCount -Steps @($pass, $scopeSkip))
    Check-Equal 'a FAIL is still a failure' 1 (Get-GateFailureCount -Steps @($pass, $fail))
    Check-Equal 'a prerequisite SKIP still fails' 1 (Get-GateFailureCount -Steps @($pass, $needSkip))
    Check-Equal 'a scope skip does not hide a FAIL' 1 (Get-GateFailureCount -Steps @($pass, $scopeSkip, $fail))

    # --- Docker check -------------------------------------------------------------------------
    $downDir = Join-Path $root 'docker-down'
    $upDir = Join-Path $root 'docker-up'
    New-Item -ItemType Directory -Force -Path $downDir, $upDir | Out-Null
    Set-Content -LiteralPath (Join-Path $downDir 'docker.cmd') -Value "@echo off`r`nexit /b 1" -NoNewline
    Set-Content -LiteralPath (Join-Path $upDir 'docker.cmd') -Value "@echo off`r`nexit /b 0" -NoNewline

    $env:PATH = "$downDir;$oldPath"
    Check-Equal 'engine down says Docker is not running' 'Docker is not running' (Get-DockerBlockReason)
    $env:PATH = "$upDir;$oldPath"
    Check-Equal 'engine up says nothing' '' (Get-DockerBlockReason)
    Check-Equal 'missing CLI is named' 'Docker is not installed or not on PATH' (Get-DockerBlockReason -DockerCommand 'mtos-test-no-such-docker-command')
    $env:PATH = $oldPath

    # --- node_modules cache: populate, reuse, new key ----------------------------------------
    if ([IO.Path]::DirectorySeparatorChar -eq '\') {
        New-Item -ItemType Directory -Force -Path $webDir | Out-Null
        Set-Content -LiteralPath (Join-Path $webDir 'package.json') -Value '{"name":"scratch"}' -NoNewline
        $webLock = Join-Path $webDir 'package-lock.json'
        Set-Content -LiteralPath $webLock -Value '{"lockfileVersion":3,"v":1}' -NoNewline

        $key1 = Get-NodeModulesKey -LockPath $webLock
        $cache1 = Get-NodeModulesCachePath -EnvRoot $root -Key $key1
        $script:installCount = 0
        $install = {
            $script:installCount++
            New-FakeTree -Directory (Join-Path $webDir 'node_modules')
            return 0
        }

        $first = Enable-NodeModulesCache -WebDir $webDir -CacheDir $cache1 -Install $install
        Check-Equal 'first run installs' 'installed' $first
        Check 'cache has the ready marker' (Test-NodeModulesCache -CacheDir $cache1)
        Check 'cache holds the installed tree' (Test-Path -LiteralPath (Join-Path $cache1 'pkg/index.js'))
        Check 'worktree node_modules is a link' ([bool]((Get-Item -LiteralPath (Join-Path $webDir 'node_modules') -Force).Attributes -band [IO.FileAttributes]::ReparsePoint))
        Check-Equal 'install ran once' 1 $script:installCount

        $second = Enable-NodeModulesCache -WebDir $webDir -CacheDir $cache1 -Install { throw 'install must not run on a cache hit' }
        Check-Equal 'second run with the same lockfile is cached' 'cached' $second
        Check-Equal 'second run does not install' 1 $script:installCount
        Check 'cache still intact after reuse' (Test-Path -LiteralPath (Join-Path $cache1 'pkg/index.js'))

        Set-Content -LiteralPath $webLock -Value '{"lockfileVersion":3,"v":2}' -NoNewline
        $key2 = Get-NodeModulesKey -LockPath $webLock
        Check 'changed lockfile produces a new cache key' ($key1 -ne $key2)
        $cache2 = Get-NodeModulesCachePath -EnvRoot $root -Key $key2
        $third = Enable-NodeModulesCache -WebDir $webDir -CacheDir $cache2 -Install $install
        Check-Equal 'changed lockfile installs again' 'installed' $third
        Check-Equal 'install ran twice after the lockfile changed' 2 $script:installCount
        Check 'the new cache has the ready marker' (Test-NodeModulesCache -CacheDir $cache2)

        $removed = Remove-DirectoryLink -Path (Join-Path $webDir 'node_modules')
        Check 'unlinking node_modules removes the link' $removed
        Check 'the cache survives unlinking' (Test-Path -LiteralPath (Join-Path $cache2 'pkg/index.js'))

        $failedInstall = Enable-NodeModulesCache -WebDir $webDir -CacheDir (Join-Path $root 'cache-failed') -Install { return 3 }
        Check-Equal 'non-zero install is reported as failed' 'failed' $failedInstall
        $emptyInstall = Enable-NodeModulesCache -WebDir $webDir -CacheDir (Join-Path $root 'cache-empty') -Install { return 0 }
        Check-Equal 'install with no node_modules is reported' 'no-node-modules' $emptyInstall
    }
    else {
        Write-Host 'skip junction/cache checks: they need Windows'
    }

    # Informational: the key the real web lockfile produces today.
    $realLock = Join-Path (Split-Path $PSScriptRoot -Parent) 'application/web/package-lock.json'
    if (Test-Path -LiteralPath $realLock) {
        Write-Host "info web/package-lock.json key: $(Get-NodeModulesKey -LockPath $realLock)"
    }
}
finally {
    $env:PATH = $oldPath
    [void](Remove-DirectoryLink -Path (Join-Path $webDir 'node_modules'))
    Remove-Item -LiteralPath $root -Recurse -Force -ErrorAction SilentlyContinue
}

Write-Host ''
if ($script:Failed) {
    Write-Host "$($script:Failed) of $($script:Checks) checks failed" -ForegroundColor Red
    exit 1
}
Write-Host "all $($script:Checks) checks passed" -ForegroundColor Green
exit 0
