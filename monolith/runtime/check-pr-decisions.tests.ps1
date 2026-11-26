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

# The portable Node the gate uses, from the main checkout (git worktree list reports it first).
# Only the real-resolution check needs it; without it that check is skipped with a message.
function Find-PortableNode {
    try {
        $first = (& git -C $PSScriptRoot worktree list --porcelain 2>$null | Where-Object { $_ -like 'worktree *' } | Select-Object -First 1)
        if (-not $first) { return $null }
        $main = [IO.Path]::GetFullPath((($first -replace '^worktree ', '').Trim()))
        $dir = Join-Path $main 'monolith/runtime/tools/node-v22.23.4-win-x64'
        $node = Join-Path $dir 'node.exe'
        $npm = Join-Path $dir 'node_modules/npm/bin/npm-cli.js'
        if ((Test-Path -LiteralPath $node) -and (Test-Path -LiteralPath $npm)) {
            return [pscustomobject]@{ Node = $node; Npm = $npm }
        }
    }
    catch { }
    return $null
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
    Check-Equal 'docs tree' 'static' (Get-PathArea 'docs/evidence/lesson/after.png')
    Check-Equal 'root Markdown file' 'static' (Get-PathArea 'README.md')
    Check-Equal 'landing HTML' 'static' (Get-PathArea 'landing/index.html')
    Check-Equal 'landing CSS' 'static' (Get-PathArea 'landing/styles.css')
    Check-Equal 'landing README' 'static' (Get-PathArea 'landing/README.md')
    Check-Equal 'backend source' 'backend' (Get-PathArea 'monolith/application/mytutoros/platform/app.py')
    Check-Equal 'backend test' 'backend' (Get-PathArea 'monolith/application/tests/platform/test_app.py')
    Check-Equal 'blank path has no area' '' (Get-PathArea '   ')

    # --- scope of a diff ----------------------------------------------------------------------
    $backendOnly = Get-ScopeDecision -Paths @('monolith/application/mytutoros/platform/app.py', 'monolith/application/tests/platform/test_app.py')
    Check 'backend-only diff runs backend' $backendOnly.RunBackend
    Check 'backend-only diff skips web' (-not $backendOnly.RunWeb)
    Check-Equal 'backend-only diff counts' '2 backend, 0 web, 0 static' "$($backendOnly.BackendCount) backend, $($backendOnly.WebCount) web, $($backendOnly.StaticCount) static"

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

    $landingOnly = Get-ScopeDecision -Paths @('landing/index.html', 'landing/styles.css')
    Check 'landing-only diff skips web' (-not $landingOnly.RunWeb)
    Check 'landing-only diff skips backend' (-not $landingOnly.RunBackend)

    $landingAndDocs = Get-ScopeDecision -Paths @('landing/index.html', 'docs/landing/screenshots/index-1440-light.png')
    Check 'landing+docs diff skips web' (-not $landingAndDocs.RunWeb)
    Check 'landing+docs diff skips backend' (-not $landingAndDocs.RunBackend)

    $landingAndBackend = Get-ScopeDecision -Paths @('landing/index.html', 'monolith/application/mytutoros/api.py')
    Check 'landing+backend diff runs backend' $landingAndBackend.RunBackend
    Check 'landing+backend diff skips web' (-not $landingAndBackend.RunWeb)

    $landingAndWeb = Get-ScopeDecision -Paths @('landing/index.html', 'monolith/application/web/app/page.tsx')
    Check 'landing+web diff runs web' $landingAndWeb.RunWeb
    Check 'landing+web diff skips backend' (-not $landingAndWeb.RunBackend)

    # The exact changed paths of PR #154: a docs+landing change must run no steps at all.
    $pr154 = Get-ScopeDecision -Paths @(
        'docs/landing/screenshots/focus-github-button.png'
        'docs/landing/screenshots/index-1440-dark.png'
        'docs/landing/screenshots/index-1440-light.png'
        'docs/landing/screenshots/index-390-dark.png'
        'docs/landing/screenshots/index-390-light.png'
        'landing/README.md'
        'landing/index.html'
        'landing/privacy.html'
        'landing/styles.css'
        'landing/terms.html'
    )
    Check 'PR #154 file list skips web' (-not $pr154.RunWeb)
    Check 'PR #154 file list skips backend' (-not $pr154.RunBackend)
    Check-Equal 'PR #154 file list has no backend path' 0 $pr154.BackendCount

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

    # --- node process holder matcher (the EPERM case) -----------------------------------------
    $wt = 'D:\temp\pr-check'
    $cacheRoot = 'D:\temp\pr-check-env\web-abc123'
    Check-Equal 'command line under the worktree matches' "command line names $wt" (Get-ProcessHolderMatch -CommandLine 'node "D:\temp\pr-check\monolith\application\web\node_modules\vitest\vitest.mjs"' -Roots @($wt))
    Check-Equal 'loaded module under the worktree matches' 'loaded module D:\temp\pr-check\monolith\application\web\node_modules\@rolldown\binding-win32-x64-msvc\rolldown-binding.win32-x64-msvc.node' (Get-ProcessHolderMatch -CommandLine 'node worker.js' -ModulePaths @('D:\temp\pr-check\monolith\application\web\node_modules\@rolldown\binding-win32-x64-msvc\rolldown-binding.win32-x64-msvc.node') -Roots @($wt))
    Check-Equal 'loaded module under the cache root matches' 'loaded module D:\temp\pr-check-env\web-abc123\node_modules\x\x.node' (Get-ProcessHolderMatch -CommandLine 'node worker.js' -ModulePaths @('D:\temp\pr-check-env\web-abc123\node_modules\x\x.node') -Roots @($cacheRoot))
    Check-Equal 'command line match is case-insensitive' "command line names $wt" (Get-ProcessHolderMatch -CommandLine 'NODE D:\TEMP\PR-CHECK\X.JS' -Roots @($wt))
    Check-Equal 'a sibling path like pr-check-other does not match' '' (Get-ProcessHolderMatch -CommandLine 'node D:\temp\pr-check-other\x.js' -Roots @($wt))
    Check-Equal 'unrelated node process does not match' '' (Get-ProcessHolderMatch -CommandLine 'node C:\other\app.js' -ModulePaths @('C:\other\x.node') -Roots @($wt, $cacheRoot))
    $holder = [pscustomobject]@{ Id = 1234; MatchedPath = 'D:\temp\pr-check\x.node'; CommandLine = 'node worker.js' }
    $holderText = Format-NodeModulesHolder -Holders @($holder)
    Check 'holder message names the pid' ($holderText -like 'pid 1234 *')
    Check 'holder message names the path' ($holderText -like '*D:\temp\pr-check\x.node*')
    Check 'holder message names the command line' ($holderText -like '*node worker.js*')

    # --- pytest step arguments: the interpreter must not be in the list -----------------------
    $offlineArgs = New-PytestArguments -PytestPath 'monolith/application/tests/platform' -JUnitPath 'D:\x\offline.xml' -MarkerExpression 'not integration and not redis_integration'
    $postgresArgs = New-PytestArguments -PytestPath 'monolith/application/tests/platform' -JUnitPath 'D:\x\postgres.xml' -MarkerExpression 'integration and not redis_integration'
    Check-Equal 'offline pytest arguments start with -m' '-m' $offlineArgs[0]
    Check 'offline pytest arguments pass the interpreter check' ($null -eq (Test-PytestArguments -Arguments $offlineArgs))
    Check-Equal 'postgres pytest arguments start with -m' '-m' $postgresArgs[0]
    Check 'postgres pytest arguments pass the interpreter check' ($null -eq (Test-PytestArguments -Arguments $postgresArgs))
    Check-Equal 'postgres arguments keep the integration marker' 'integration and not redis_integration' $postgresArgs[6]
    Check 'offline arguments name the JUnit file' ($offlineArgs -contains '--junitxml=D:\x\offline.xml')
    Check 'the old python.exe python.exe shape is rejected' ((Test-PytestArguments -Arguments @('C:\venv\Scripts\python.exe', '-m', 'pytest')) -like 'the first argument*')
    Check 'a later interpreter argument is rejected too' ((Test-PytestArguments -Arguments @('-m', 'pytest', 'C:\venv\Scripts\python.exe')) -like 'the argument list contains*')

    # --- node_modules cache: new layout, migration, real resolution ---------------------------
    if ([IO.Path]::DirectorySeparatorChar -eq '\') {
        New-Item -ItemType Directory -Force -Path $webDir | Out-Null
        Set-Content -LiteralPath (Join-Path $webDir 'package.json') -Value '{"name":"scratch"}' -NoNewline
        $webLock = Join-Path $webDir 'package-lock.json'
        Set-Content -LiteralPath $webLock -Value '{"lockfileVersion":3,"v":1}' -NoNewline

        $key1 = Get-NodeModulesKey -LockPath $webLock
        $cacheRoot1 = Get-NodeModulesCacheRoot -EnvRoot $root -Key $key1
        $cacheTarget1 = Get-NodeModulesCacheTarget -CacheRoot $cacheRoot1
        Check-Equal 'cache root is web-<key>' "web-$key1" (Split-Path $cacheRoot1 -Leaf)
        Check-Equal 'cache target is the inner node_modules' 'node_modules' (Split-Path $cacheTarget1 -Leaf)

        $script:installCount = 0
        $install = {
            $script:installCount++
            New-FakeTree -Directory (Join-Path $webDir 'node_modules')
            return 0
        }

        $first = Enable-NodeModulesCache -WebDir $webDir -CacheRoot $cacheRoot1 -Install $install
        Check-Equal 'first run installs' 'installed' $first
        Check 'cache has the ready marker' (Test-NodeModulesCache -CacheRoot $cacheRoot1)
        Check 'cache holds the installed tree under the inner node_modules' (Test-Path -LiteralPath (Join-Path $cacheTarget1 'pkg/index.js'))
        $link1 = Get-Item -LiteralPath (Join-Path $webDir 'node_modules') -Force
        Check 'worktree node_modules is a link' ([bool]($link1.Attributes -band [IO.FileAttributes]::ReparsePoint))
        Check-Equal 'the link target is the inner node_modules' $cacheTarget1 (@($link1.Target)[0])
        Check-Equal 'install ran once' 1 $script:installCount

        $second = Enable-NodeModulesCache -WebDir $webDir -CacheRoot $cacheRoot1 -Install { throw 'install must not run on a cache hit' }
        Check-Equal 'second run with the same lockfile is cached' 'cached' $second
        Check-Equal 'second run does not install' 1 $script:installCount

        $staleLegacy = Get-LegacyNodeModulesCachePath -EnvRoot $root -Key $key1
        New-Item -ItemType Directory -Force -Path $staleLegacy | Out-Null
        New-Item -ItemType File -Force -Path (Join-Path $staleLegacy '.check-pr-ready') | Out-Null
        $stale = Enable-NodeModulesCache -WebDir $webDir -CacheRoot $cacheRoot1 -LegacyCacheDir $staleLegacy -Install { throw 'install must not run' }
        Check-Equal 'a ready new cache wins over a stale flat cache' 'cached' $stale
        Check 'the stale flat cache is removed' (-not (Test-Path -LiteralPath $staleLegacy))

        $removed = Remove-DirectoryLink -Path (Join-Path $webDir 'node_modules')
        Check 'unlinking node_modules removes the link' $removed
        Check 'the cache survives unlinking' (Test-Path -LiteralPath (Join-Path $cacheTarget1 'pkg/index.js'))

        # Migration from the first flat layout: rename entries, do not reinstall.
        $migKey = 'legacy' + $key1.Substring(0, 6)
        $migRoot = Get-NodeModulesCacheRoot -EnvRoot $root -Key $migKey
        $legacy = Get-LegacyNodeModulesCachePath -EnvRoot $root -Key $migKey
        New-FakeTree -Directory $legacy
        New-Item -ItemType File -Force -Path (Join-Path $legacy '.check-pr-ready') | Out-Null
        $migrated = Enable-NodeModulesCache -WebDir $webDir -CacheRoot $migRoot -LegacyCacheDir $legacy -Install { throw 'install must not run during migration' }
        Check-Equal 'old flat cache migrates without installing' 'migrated' $migrated
        Check 'the flat cache path is gone' (-not (Test-Path -LiteralPath $legacy))
        Check 'the migrated tree is under web-<key>/node_modules' (Test-Path -LiteralPath (Join-Path (Get-NodeModulesCacheTarget -CacheRoot $migRoot) 'pkg/index.js'))
        Check 'the migrated cache has the ready marker' (Test-NodeModulesCache -CacheRoot $migRoot)
        $migLink = Get-Item -LiteralPath (Join-Path $webDir 'node_modules') -Force
        Check-Equal 'the migrated cache links to the inner node_modules' (Get-NodeModulesCacheTarget -CacheRoot $migRoot) (@($migLink.Target)[0])

        Set-Content -LiteralPath $webLock -Value '{"lockfileVersion":3,"v":2}' -NoNewline
        $key2 = Get-NodeModulesKey -LockPath $webLock
        Check 'changed lockfile produces a new cache key' ($key1 -ne $key2)
        $cacheRoot2 = Get-NodeModulesCacheRoot -EnvRoot $root -Key $key2
        $third = Enable-NodeModulesCache -WebDir $webDir -CacheRoot $cacheRoot2 -Install $install
        Check-Equal 'changed lockfile installs again' 'installed' $third
        Check-Equal 'install ran twice after the lockfile changed' 2 $script:installCount

        $failedInstall = Enable-NodeModulesCache -WebDir $webDir -CacheRoot (Join-Path $root 'web-failed') -Install { return 3 }
        Check-Equal 'non-zero install is reported as failed' 'failed' $failedInstall
        $emptyInstall = Enable-NodeModulesCache -WebDir $webDir -CacheRoot (Join-Path $root 'web-empty') -Install { return 0 }
        Check-Equal 'install with no node_modules is reported' 'no-node-modules' $emptyInstall

        # Real module resolution through the junction: is-odd requires the hoisted is-number
        # sibling. Under the old flat layout this is ERR_MODULE_NOT_FOUND, the b330b60 regression.
        $tool = Find-PortableNode
        if (-not $tool) {
            Write-Host 'skip real resolution check: portable Node not found'
        }
        else {
            $resRoot = Join-Path $root 'resolution'
            $resWeb = Join-Path $resRoot 'web'
            New-Item -ItemType Directory -Force -Path $resWeb | Out-Null
            Set-Content -LiteralPath (Join-Path $resWeb 'package.json') -Value '{"name":"mtos-resolution-proof","version":"1.0.0","private":true,"dependencies":{"is-odd":"3.0.1"}}' -NoNewline
            $resLock = Join-Path $resWeb 'package-lock.json'
            $lockLog = Join-Path $resRoot 'lock.log'
            Push-Location $resWeb
            & $tool.Node $tool.Npm install --package-lock-only --ignore-scripts --no-audit --no-fund --prefer-offline *> $lockLog
            $lockCode = $LASTEXITCODE
            Pop-Location
            if ($lockCode -ne 0) {
                Write-Host 'skip real resolution check: npm could not create a lockfile (offline?)'
            }
            else {
                $resKey = Get-NodeModulesKey -LockPath $resLock
                $resCache = Get-NodeModulesCacheRoot -EnvRoot $resRoot -Key $resKey
                $resLog = Join-Path $resRoot 'ci.log'
                $realInstall = {
                    Push-Location $resWeb
                    & $tool.Node $tool.Npm ci --legacy-peer-deps --ignore-scripts --no-audit --no-fund --prefer-offline *> $resLog
                    $code = $LASTEXITCODE
                    Pop-Location
                    return $code
                }
                $realResult = Enable-NodeModulesCache -WebDir $resWeb -CacheRoot $resCache -Install $realInstall
                Check-Equal 'real npm ci populates the new cache' 'installed' $realResult
                $probe = Join-Path $resWeb 'probe.cjs'
                @'
const { createRequire } = require('module');
const { realpathSync } = require('fs');
const oddEntry = require.resolve('is-odd');
const oddRequire = createRequire(oddEntry);
const numberEntry = oddRequire.resolve('is-number');
console.log(JSON.stringify({
  odd: realpathSync(oddEntry),
  number: realpathSync(numberEntry),
  answer: require('is-odd')(3),
}));
'@ | Set-Content -LiteralPath $probe -NoNewline
                $probeOut = & $tool.Node $probe 2>&1
                $probeCode = $LASTEXITCODE
                Check-Equal 'real resolution probe exits 0' 0 $probeCode
                if ($probeCode -eq 0) {
                    $resolved = (@($probeOut) | Select-Object -Last 1) | ConvertFrom-Json
                    $resTarget = Get-NodeModulesCacheTarget -CacheRoot $resCache
                    Check 'hoisted sibling resolves through the junction (is-odd -> is-number)' ($resolved.answer -eq $true)
                    Check 'is-odd real path contains \node_modules\' ($resolved.odd -like '*\node_modules\is-odd\*')
                    Check 'is-number real path contains \node_modules\' ($resolved.number -like '*\node_modules\is-number\*')
                    Check 'is-odd real path is the cache inner node_modules' ($resolved.odd.StartsWith($resTarget, [StringComparison]::OrdinalIgnoreCase))
                    Check-Equal 'is-number is the hoisted sibling in the cache' (Join-Path $resTarget 'is-number') (Split-Path $resolved.number -Parent)
                }
            }
        }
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
