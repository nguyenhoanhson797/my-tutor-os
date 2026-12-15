#!/usr/bin/env pwsh
<#
.SYNOPSIS
Checks for check-pr-decisions.ps1, without Pester and without running a gate.

.DESCRIPTION
Covers the two decisions the fast gate depends on - which half of the gate a diff needs, and
whether a node_modules cache may be reused - plus the verdict rule that keeps a deliberate scope
skip from failing the run, the Docker check that replaces the raw exit 127, and the bounded backend
steps: the process-tree kill, the JUnit counts, PASS / FAIL / TIMEOUT / INTERRUPTED, and the
INCOMPLETE verdict that a TIMEOUT or INTERRUPTED step makes.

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

# Lays down a runnable .bin for the named binaries, the way npm does. Kept separate from
# New-FakeTree so a test can build the damaged shape (marker, packages, no .bin) on purpose.
function New-FakeBin([string]$Directory, [string[]]$Names) {
    $bin = Join-Path $Directory '.bin'
    New-Item -ItemType Directory -Force -Path $bin | Out-Null
    foreach ($name in $Names) {
        Set-Content -LiteralPath (Join-Path $bin $name) -Value '#!/bin/sh' -NoNewline
    }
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
    Check-Equal 'map shelf' 'static' (Get-PathArea 'map/objects/product/web-app.md')
    Check-Equal 'map tool script' 'static' (Get-PathArea 'map/_tools/links.py')
    Check-Equal 'archive dead material' 'static' (Get-PathArea '_archive/deploy/vn/bootstrap.sh')
    Check-Equal 'archive image' 'static' (Get-PathArea '_archive/monolith/application/artifacts/notes/design-qa.md')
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

    $mapAndArchiveOnly = Get-ScopeDecision -Paths @('map/_tools/links.py', '_archive/README.md', '_archive/deploy/vn/bootstrap.sh')
    Check 'map+archive-only diff skips web' (-not $mapAndArchiveOnly.RunWeb)
    Check 'map+archive-only diff skips backend' (-not $mapAndArchiveOnly.RunBackend)
    Check-Equal 'map+archive-only diff counts' '3 static, 0 web, 0 backend' "$($mapAndArchiveOnly.StaticCount) static, $($mapAndArchiveOnly.WebCount) web, $($mapAndArchiveOnly.BackendCount) backend"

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

    # --- desktop steps: a desktop-only diff must never resolve to "no desktop steps" ------------
    Check 'desktop source is a desktop path' (Test-DesktopPath -Path 'desktop/src/main.js')
    Check 'desktop staging script is a desktop path' (Test-DesktopPath -Path 'desktop/scripts/prepare-runtime.mjs')
    Check 'desktop test is a desktop path' (Test-DesktopPath -Path 'desktop/tests/runtime.test.js')
    Check 'desktop path with backslashes' (Test-DesktopPath -Path 'desktop\src\main.js')
    Check 'web path is not a desktop path' (-not (Test-DesktopPath -Path 'monolith/application/web/app/page.tsx'))
    Check 'docs path is not a desktop path' (-not (Test-DesktopPath -Path 'docs/design/desktop.md'))

    $desktopOnly = Get-DesktopDecision -Paths @('desktop/src/main.js', 'desktop/scripts/prepare-runtime.mjs')
    Check 'desktop-only diff runs desktop steps' $desktopOnly.Run
    Check 'desktop-only diff names the paths' ($desktopOnly.Reason -like 'diff touches the desktop app:*')
    Check-Equal 'desktop-only diff matches both paths' 2 $desktopOnly.Matches.Count

    $webOnlyForDesktop = Get-DesktopDecision -Paths @('monolith/application/web/app/page.tsx')
    Check 'web-only diff skips desktop steps' (-not $webOnlyForDesktop.Run)
    Check 'empty diff runs desktop steps' ((Get-DesktopDecision -Paths @()).Run)

    Check-Equal 'desktop skip note is literal' 'SKIPPED (no changes in desktop)' (Get-ScopeSkipReason 'desktop')
    Check 'desktop scope skip is recognised' (Test-ScopeSkip -Note 'SKIPPED (no changes in desktop)')
    Check 'desktop scope skip is deliberate' (Test-DeliberateSkip -Note 'SKIPPED (no changes in desktop)')

    # PR #244 is the false green this decision fixes: a desktop-only change ran web steps and no
    # desktop step. These exact paths must select the desktop suite.
    $pr244 = Get-DesktopDecision -Paths @(
        'desktop/scripts/prepare-runtime.mjs'
        'desktop/scripts/stage-notices.mjs'
        'desktop/tests/notices.test.js'
        'monolith/application/THIRD_PARTY_NOTICES.md'
    )
    Check 'PR #244 paths run desktop steps' $pr244.Run
    Check-Equal 'PR #244 paths match every desktop file' 3 $pr244.Matches.Count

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
    $timeoutStep = New-Step 'TIMEOUT' 'bounded timeout: vitest run exceeded 1800s and was killed'
    $scopeSkip = New-Step 'SKIP' 'SKIPPED (no changes in web)'
    $needSkip = New-Step 'SKIP' 'skipped: npm ci did not finish'
    Check-Equal 'pass plus scope skip is no failure' 0 (Get-GateFailureCount -Steps @($pass, $scopeSkip))
    Check-Equal 'a FAIL is still a failure' 1 (Get-GateFailureCount -Steps @($pass, $fail))
    # A run killed at its deadline is not a pass, and it is not a failure either: the gate produced
    # no verdict, so the run is INCOMPLETE and exits 1 (Get-GateVerdict). Its row says TIMEOUT, so the
    # row does not claim a test failed.
    Check-Equal 'a TIMEOUT adds no failure' 0 (Get-GateFailureCount -Steps @($pass, $timeoutStep))
    Check-Equal 'a TIMEOUT makes the run INCOMPLETE, not PASS' 'INCOMPLETE' (Get-GateVerdict -Steps @($pass, $timeoutStep))
    Check-Equal 'a prerequisite SKIP still fails' 1 (Get-GateFailureCount -Steps @($pass, $needSkip))
    # The classification itself: a killed step is TIMEOUT whatever its JUnit file says, and an
    # ordinary failure keeps FAIL. A deadlock must never be reported as "1 failed".
    Check-Equal 'a killed step is TIMEOUT' 'TIMEOUT' (Resolve-StepStatus -TimedOut $true -ExitCode $null)
    Check-Equal 'a killed step is TIMEOUT even with failing tests in a partial report' 'TIMEOUT' (Resolve-StepStatus -TimedOut $true -ExitCode 1 -FailedTests 2)
    Check-Equal 'a clean exit is PASS' 'PASS' (Resolve-StepStatus -ExitCode 0)
    Check-Equal 'a nonzero exit is FAIL' 'FAIL' (Resolve-StepStatus -ExitCode 1)
    Check-Equal 'a failing test is FAIL even on a zero exit' 'FAIL' (Resolve-StepStatus -ExitCode 0 -FailedTests 1)
    Check-Equal 'a command with no exit code is FAIL' 'FAIL' (Resolve-StepStatus -ExitCode $null)
    Check-Equal 'a scope skip does not hide a FAIL' 1 (Get-GateFailureCount -Steps @($pass, $scopeSkip, $fail))

    # --- tier: fast for a PR, full for a ref ---------------------------------------------------
    Check-Equal 'auto on a PR is fast' 'fast' (Resolve-GateTier -Tier auto -ParameterSet Pr)
    Check-Equal 'auto on a ref is full' 'full' (Resolve-GateTier -Tier auto -ParameterSet Ref)
    Check-Equal 'explicit fast on a ref is honoured' 'fast' (Resolve-GateTier -Tier fast -ParameterSet Ref)
    Check-Equal 'explicit full on a PR is honoured' 'full' (Resolve-GateTier -Tier full -ParameterSet Pr)
    # --- backend scope: CI's scope by default, the whole tree only when named ------------------
    Check-Equal 'an unnamed backend path is CI scope' 'monolith/application/tests/platform' (Resolve-PytestPath -Explicit $false)
    Check-Equal 'the function default is CI scope' 'monolith/application/tests/platform' (Resolve-PytestPath)
    Check-Equal 'a named path wins' 'monolith/application/tests/courses' (Resolve-PytestPath -PytestPath 'monolith/application/tests/courses' -Explicit $true)
    Check-Equal 'the whole tree runs only when it is named' 'monolith/application/tests' (Resolve-PytestPath -PytestPath 'monolith/application/tests' -Explicit $true)
    Check-Equal 'naming CI scope explicitly is the same scope' 'monolith/application/tests/platform' (Resolve-PytestPath -PytestPath 'monolith/application/tests/platform' -Explicit $true)

    # --- PostgreSQL classifier ----------------------------------------------------------------
    Check 'a migration is a database path' (Test-DatabasePath 'monolith/application/platform_migrations/versions/abc.py')
    Check 'the database module is a database path' (Test-DatabasePath 'monolith/application/mytutoros/platform/database.py')
    Check 'a platform model is a database path' (Test-DatabasePath 'monolith/application/mytutoros/platform/courses/models.py')
    Check 'a model with backslashes is a database path' (Test-DatabasePath 'monolith\application\mytutoros\platform\identity\models.py')
    Check 'a repository module is a database path' (Test-DatabasePath 'monolith/application/mytutoros/platform/operations/repositories/courses.py')
    Check 'a session module is a database path' (Test-DatabasePath 'monolith/application/mytutoros/platform/identity/session.py')
    Check 'the PostgreSQL test fixtures are a database path' (Test-DatabasePath 'monolith/application/tests/platform/conftest.py')
    Check 'a service module is not a database path' (-not (Test-DatabasePath 'monolith/application/mytutoros/platform/courses/service.py'))
    Check 'a schema module is not a database path' (-not (Test-DatabasePath 'monolith/application/mytutoros/platform/courses/schemas.py'))
    Check 'web code is not a database path' (-not (Test-DatabasePath 'monolith/application/web/app/page.tsx'))
    Check 'docs are not a database path' (-not (Test-DatabasePath 'docs/README.md'))
    Check 'a blank path is not a database path' (-not (Test-DatabasePath '   '))
    # PR #247: a model-list module matched **/models.py and pulled the PostgreSQL suite in.
    Check 'a service model catalog is not a database path' (-not (Test-DatabasePath 'monolith/application/mytutoros/services/subagent/models.py'))
    Check 'a provider model catalog is not a database path' (-not (Test-DatabasePath 'monolith/application/mytutoros/services/llm/minimax_models.py'))
    Check 'the service model catalog skips PostgreSQL in the fast tier' (-not (Get-PostgresDecision -Tier fast -Paths @('monolith/application/mytutoros/services/subagent/models.py')).Run)
    Check 'a platform model still runs PostgreSQL in the fast tier' ((Get-PostgresDecision -Tier fast -Paths @('monolith/application/mytutoros/platform/identity/models.py')).Run)

    # PR #288: the job tables, leases and dispatcher live under platform/jobs/, and its own new
    # tests are *_db.py modules. None of the rules above matched, so the fast tier skipped the only
    # suite that proves the change and the PASS said nothing about it.
    $pr288 = Get-PostgresDecision -Tier fast -Paths @(
        'monolith/application/mytutoros/platform/jobs/service.py'
        'monolith/application/mytutoros/platform/jobs/dispatcher.py'
        'monolith/application/tests/platform/agent/test_course_build_db.py'
    )
    Check 'PR #288 paths run PostgreSQL in the fast tier' $pr288.Run
    Check-Equal 'PR #288 paths are all classified as database code' 3 $pr288.Matches.Count
    Check 'the reason names the jobs paths' ("$($pr288.Reason)" -like '*platform/jobs/*')
    Check 'the jobs service is a database path' (Test-DatabasePath 'monolith/application/mytutoros/platform/jobs/service.py')
    Check 'the jobs dispatcher is a database path' (Test-DatabasePath 'monolith/application/mytutoros/platform/jobs/dispatcher.py')
    Check 'a jobs path with backslashes is a database path' (Test-DatabasePath 'monolith\application\mytutoros\platform\jobs\service.py')
    Check 'the jobs package model is a database path' (Test-DatabasePath 'monolith/application/mytutoros/platform/jobs/models.py')
    Check 'a PostgreSQL-only test module is a database path' (Test-DatabasePath 'monolith/application/tests/platform/agent/test_course_build_db.py')
    Check 'the same test module with backslashes is a database path' (Test-DatabasePath 'monolith\application\tests\platform\agent\test_course_build_db.py')
    # The two guards the new rules need. The suite name is a convention inner to the tests tree, so
    # a module that merely ends in _db.py elsewhere must not pull 12-19 minutes of PostgreSQL tests
    # in; and a plain test module alongside the *_db.py ones is not database code by itself.
    Check 'a _db.py outside the tests tree is not a database path' (-not (Test-DatabasePath 'monolith/application/web/lib/web_db.py'))
    Check 'a _db.py-shaped web test is not a database path' (-not (Test-DatabasePath 'monolith/application/web/tests/theme_db.py'))
    Check 'a plain test module is not a database path' (-not (Test-DatabasePath 'monolith/application/tests/platform/jobs/test_dispatcher.py'))
    Check 'a platform router is not a database path' (-not (Test-DatabasePath 'monolith/application/mytutoros/platform/agent/router.py'))
    $webOnlyForPostgres = Get-PostgresDecision -Tier fast -Paths @(
        'monolith/application/web/features/learner-home/useLearnerChat.ts'
        'monolith/application/web/locales/en/app.json'
    )
    Check 'a web-only diff still skips PostgreSQL in the fast tier' (-not $webOnlyForPostgres.Run)
    Check 'the skip still explains itself after the new rules' ("$($webOnlyForPostgres.Reason)" -like 'fast tier: no migration*')

    $dbFast = Get-PostgresDecision -Tier fast -Paths @('monolith/application/mytutoros/platform/courses/service.py')
    Check 'fast tier without a database path skips PostgreSQL' (-not $dbFast.Run)
    Check 'the fast-tier skip says why' ("$($dbFast.Reason)" -like 'fast tier: no migration*')
    $dbHit = Get-PostgresDecision -Tier fast -Paths @('monolith/application/mytutoros/platform/courses/models.py')
    Check 'fast tier with a database path runs PostgreSQL' $dbHit.Run
    Check 'the database-path reason names the file' ("$($dbHit.Reason)" -like '*courses/models.py*')
    $dbFull = Get-PostgresDecision -Tier full -Paths @()
    Check 'full tier always runs PostgreSQL' $dbFull.Run
    $dbEmpty = Get-PostgresDecision -Tier fast -Paths @()
    Check 'fast tier with no diff runs PostgreSQL (never greener by accident)' $dbEmpty.Run
    $dbForced = Get-PostgresDecision -Tier fast -Paths @() -Force
    Check 'a forced PostgreSQL run is honoured' $dbForced.Run

    # --- changed-file ESLint paths ------------------------------------------------------------
    $eslint = @(Get-EslintPaths -Paths @(
            'monolith/application/web/features/tutor/Thread.tsx'
            'monolith/application/web/features/tutor/thread.test.ts'
            'monolith/application/web/app/globals.css'
            'monolith/application/web/.next/types/routes.d.ts'
            'monolith/application/web/node_modules/pkg/index.ts'
            'docs/README.md'
            'desktop/main.js'
        ))
    Check-Equal 'only changed web source files are linted' 2 $eslint.Count
    Check 'a changed web component is linted' ($eslint -contains 'features/tutor/Thread.tsx')
    Check 'a changed web test is linted' ($eslint -contains 'features/tutor/thread.test.ts')
    Check 'generated and vendored web paths are not linted' (-not ($eslint -contains '.next/types/routes.d.ts'))
    Check 'web paths keep their app-relative form' (-not ($eslint | Where-Object { $_ -like 'monolith/*' }))

    # A diff lists deletions too, and ESLint exits 2 with "No files matching the pattern" when it is
    # handed a path that is gone (PR #168 deleted features/studio/outline/OutlineItem.tsx and the
    # fast tier's lint step failed for exactly that). With -Root, only files still in the worktree
    # are named, so a deleted file can never reach the command line.
    $eslintTree = Join-Path $root 'eslint-web'
    New-Item -ItemType Directory -Force -Path (Join-Path $eslintTree 'features/studio/outline') | Out-Null
    Set-Content -LiteralPath (Join-Path $eslintTree 'features/studio/outline/OutlineRows.tsx') -Value 'export const rows = 1;' -NoNewline
    $existing = @(Get-EslintPaths -Root $eslintTree -Paths @(
            'monolith/application/web/features/studio/outline/OutlineRows.tsx'
            'monolith/application/web/features/studio/outline/OutlineItem.tsx'
        ))
    Check-Equal 'a deleted changed file is not handed to eslint' 1 $existing.Count
    Check 'the changed file that still exists is linted' ($existing -contains 'features/studio/outline/OutlineRows.tsx')
    $deletedOnly = @(Get-EslintPaths -Root $eslintTree -Paths @('monolith/application/web/features/studio/outline/OutlineItem.tsx'))
    Check-Equal 'a diff that only deletes web files lints nothing' 0 $deletedOnly.Count
    Check-Equal 'without a root the list is unchanged' 2 (@(Get-EslintPaths -Paths @(
                'monolith/application/web/features/tutor/Thread.tsx'
                'monolith/application/web/features/tutor/thread.test.ts'
            ))).Count

    # --- the gate venv installer ------------------------------------------------------------------
    # The pytest step runs -n 4 (#246) and pytest-xdist is not in full/platform/platform-dev, so a
    # venv built here without it answered "unrecognized arguments: -n" and exited 4. The pin lists
    # are the installer's contract with the steps: the product lock installs hash-checked (the
    # Windows compile, since the manylinux lock cannot install on this host), and the test tools
    # install from the exact-pinned files, so these checks keep both ends named (item 215).
    Check 'the gate venv installs the hashed lock' (((Get-VenvPins) -contains '--require-hashes') -and (((Get-VenvPins) -join ' ') -match 'windows-x64\.lock\.txt'))
    Check 'the gate venv installs the exact-pinned test tools' (((Get-TestToolPins) -join ' ') -match '-r platform-dev\.txt -r test-tools\.txt')
    $testTools = Get-Content -LiteralPath (Join-Path $PSScriptRoot '..\application\requirements\test-tools.txt') -Raw
    Check 'the test tools are exact-pinned, pytest-xdist included' (($testTools -match 'pytest==') -and ($testTools -match 'pytest-asyncio==') -and ($testTools -match 'pytest-xdist=='))

    # --- the changed-file ESLint cache --------------------------------------------------------
    # The step lints only the changed files, so the cache is keyed by the lockfile (ESLint and its
    # plugins) and by the exact changed-file set: a repeat run of the same head must find its own
    # file, and a different diff must not inherit this one's verdicts.
    $eslintSet = @('features/tutor/Thread.tsx', 'features/tutor/thread.test.ts')
    $eslintCache = Get-EslintCacheFile -EnvRoot 'D:/env' -LockKey 'abc123' -Paths $eslintSet
    Check 'the eslint cache path is stable for the same lock and set' ($eslintCache -ceq (Get-EslintCacheFile -EnvRoot 'D:/env' -LockKey 'abc123' -Paths $eslintSet))
    Check 'the eslint cache ignores the order of the changed files' ($eslintCache -ceq (Get-EslintCacheFile -EnvRoot 'D:/env' -LockKey 'abc123' -Paths @($eslintSet[1], $eslintSet[0])))
    Check 'a different changed-file set gets its own cache' ($eslintCache -cne (Get-EslintCacheFile -EnvRoot 'D:/env' -LockKey 'abc123' -Paths @($eslintSet[0])))
    Check 'a different lockfile gets its own cache' ($eslintCache -cne (Get-EslintCacheFile -EnvRoot 'D:/env' -LockKey 'def456' -Paths $eslintSet))
    Check 'the eslint cache lives under EnvRoot and is named eslint.cache' (($eslintCache.Replace('\', '/').StartsWith('D:/env/eslint-abc123/')) -and $eslintCache.EndsWith('eslint.cache'))

    # --- worker and parallel counts from free RAM ---------------------------------------------
    # Get-VitestWorkerCount never returns 1: a full-suite run at one worker has not produced a
    # verdict on this host (a full-tier gate sat in the step for 36+ minutes on 173 selected files
    # with a static log and ~0.004 CPU-seconds per second), while the same suite at 2+ workers runs
    # to completion. The old floor of 1 came from the free RAM a gate normally sees on this 16 GB
    # machine (~3.7 GB, which the formula turns into exactly 1), so the case below pins that exact
    # reading, and the rest pin the 2 floor as well as the caps.
    Check-Equal 'the about 3.7 GB free a gate sees gives two workers, not the one that stalls' 2 (Get-VitestWorkerCount -FreeMemoryMB 3700 -LogicalProcessors 8)
    Check-Equal '790 MB free gives two workers, the floor, not one' 2 (Get-VitestWorkerCount -FreeMemoryMB 790 -LogicalProcessors 8)
    Check-Equal 'zero free RAM still gives two workers, never one' 2 (Get-VitestWorkerCount -FreeMemoryMB 0 -LogicalProcessors 8)
    Check-Equal '4 GB free gives two workers' 2 (Get-VitestWorkerCount -FreeMemoryMB 4096 -LogicalProcessors 8)
    Check-Equal '16 GB free is capped at four workers' 4 (Get-VitestWorkerCount -FreeMemoryMB 16384 -LogicalProcessors 8)
    Check-Equal 'two logical processors cap at two workers, never one' 2 (Get-VitestWorkerCount -FreeMemoryMB 16384 -LogicalProcessors 2)
    Check ('the worker count is never one, at any free RAM') ((@(0, 790, 1024, 2048, 2439, 3839, 4096, 8192, 16384, 65536) | Where-Object { (Get-VitestWorkerCount -FreeMemoryMB $_ -LogicalProcessors 8) -le 1 }).Count -eq 0)
    Check ('the worker count stays at least two for every processor count') ((@(1, 2, 3, 4, 8, 16, 64) | Where-Object { (Get-VitestWorkerCount -FreeMemoryMB 16384 -LogicalProcessors $_) -lt 2 }).Count -eq 0)
    Check ('the worker count never exceeds its caps') ((@(0, 2048, 4096, 16384) | Where-Object { (Get-VitestWorkerCount -FreeMemoryMB $_ -LogicalProcessors 8) -gt 4 }).Count -eq 0)
    Check 'four workers are still reachable on a large machine' ((Get-VitestWorkerCount -FreeMemoryMB 16384 -LogicalProcessors 16) -eq 4)
    Check-Equal '790 MB free gives a width of one' 1 (Get-ParallelWidth -FreeMemoryMB 790 -LogicalProcessors 8)
    Check-Equal '4 GB free gives a width of four' 4 (Get-ParallelWidth -FreeMemoryMB 4096 -LogicalProcessors 8)
    Check 'the parallel width is never below one' ((Get-ParallelWidth -FreeMemoryMB 0 -LogicalProcessors 8) -ge 1)

    # --- tier skips do not fail the run, prerequisite skips still do ---------------------------
    Check 'a fast-tier skip is deliberate' (Test-DeliberateSkip -Note 'SKIPPED (fast tier: no database path)')
    Check 'a full-tier skip is deliberate' (Test-DeliberateSkip -Note 'SKIPPED (full tier: nothing)')
    Check 'a scope skip is deliberate' (Test-DeliberateSkip -Note 'SKIPPED (no changes in web)')
    Check 'a prerequisite skip is not deliberate' (-not (Test-DeliberateSkip -Note 'skipped: npm ci did not finish'))
    $tierSkip = New-Step 'SKIP' 'SKIPPED (fast tier: no migration, model, repository, job, db/session or *_db.py test path in the diff)'
    Check-Equal 'a tier skip is not a failure' 0 (Get-GateFailureCount -Steps @($pass, $tierSkip))

    # --- cache keys ---------------------------------------------------------------------------
    $tsconfigA = Join-Path $root 'tsconfig-a.json'
    $tsconfigB = Join-Path $root 'tsconfig-b.json'
    Set-Content -LiteralPath $tsconfigA -Value '{"include":["app"]}' -NoNewline
    Set-Content -LiteralPath $tsconfigB -Value '{"include":["app","tests"]}' -NoNewline
    $fileKeyA = Get-FileCacheKey -Path $tsconfigA
    Check 'a file cache key is 12 lowercase hex characters' ($fileKeyA -match '^[0-9a-f]{12}$')
    Check 'the same file gives the same key' ($fileKeyA -eq (Get-FileCacheKey -Path $tsconfigA))
    Check 'a changed file gives a new key' ($fileKeyA -ne (Get-FileCacheKey -Path $tsconfigB))
    $typeKey = Get-TypecheckCacheKey -LockPath $lockA -TsconfigPath $tsconfigA
    Check-Equal 'the typecheck key combines lockfile and tsconfig' "$(Get-FileCacheKey -Path $lockA)-$fileKeyA" $typeKey
    Check 'the Next cache lives under EnvRoot per lockfile' ((Get-NextCacheRoot -EnvRoot $root -Key $keyA) -eq (Join-Path $root "next-$keyA"))

    # --- selected vs run spec count -----------------------------------------------------------
    Check-Equal 'absolute list path reduces to tests/...' 'tests/studio/tabs.spec.tsx' (ConvertTo-SpecKey 'D:/temp/pr-check/monolith/application/web/tests/studio/tabs.spec.tsx')
    Check-Equal 'backslash list path reduces to tests/...' 'tests/studio/tabs.spec.tsx' (ConvertTo-SpecKey 'D:\temp\pr-check\monolith\application\web\tests\studio\tabs.spec.tsx')
    Check-Equal 'an already relative path is unchanged' 'tests/a.spec.ts' (ConvertTo-SpecKey 'tests/a.spec.ts')
    Check-Equal 'a leading ./ is removed' 'tests/a.spec.ts' (ConvertTo-SpecKey './tests/a.spec.ts')

    $complete = Compare-SpecSelection -Selected @('D:/w/tests/a.spec.ts', 'D:/w/tests/b.spec.ts') -Ran @('tests/a.spec.ts', 'tests/b.spec.ts')
    Check 'a fully run selection is complete' $complete.Complete
    Check-Equal 'selected count is reported' 2 $complete.SelectedCount
    Check-Equal 'ran count is reported' 2 $complete.RanCount
    $dropped = Compare-SpecSelection -Selected @('D:/w/tests/a.spec.ts', 'D:/w/tests/b.spec.ts') -Ran @('tests/a.spec.ts')
    Check 'a dropped spec makes the run incomplete' (-not $dropped.Complete)
    Check-Equal 'the dropped spec is named' 'tests/b.spec.ts' ($dropped.Missing -join ',')
    $extra = Compare-SpecSelection -Selected @('D:/w/tests/a.spec.ts') -Ran @('tests/a.spec.ts', 'tests/other.spec.ts')
    Check-Equal 'an unexpected suite is extra, not missing' 'tests/other.spec.ts' ($extra.Extra -join ',')
    Check 'an extra suite does not make the selection incomplete' $extra.Complete

    # --- a zero selection is not a pass -------------------------------------------------------
    Check-Equal 'a non-empty selection runs as selected' 'run' (Get-VitestSelectionVerdict -Selected 3 -ChangedSources @('tests/a.spec.ts')).Action
    Check-Equal 'an empty selection with no changed web source is a skip' 'skip' (Get-VitestSelectionVerdict -Selected 0 -ChangedSources @()).Action
    $evidence168 = @('tests/tutor/outline-rows.spec.tsx', 'shared/ui/index.ts', 'shared/ui/OutlineRow.tsx')
    $fallbackVerdict = Get-VitestSelectionVerdict -Selected 0 -ChangedSources $evidence168
    Check-Equal 'a zero selection with a changed spec falls back' 'fallback' $fallbackVerdict.Action
    Check-Equal 'the fallback runs exactly the spec the diff names' 'tests/tutor/outline-rows.spec.tsx' (@($fallbackVerdict.Specs) -join ',')
    Check 'the fallback reason names the case' ($fallbackVerdict.Reason -like 'vitest selected 0 spec file*')
    $sourceOnly = Get-VitestSelectionVerdict -Selected 0 -ChangedSources @('shared/ui/Button.tsx')
    Check-Equal 'a zero selection with source but no spec fails' 'fail' $sourceOnly.Action
    Check 'the failure names the changed file' ($sourceOnly.Reason -like '*shared/ui/Button.tsx*')
    Check 'the failure says the selection is broken, not empty' ($sourceOnly.Reason -like '*broken, not empty*')
    Check-Equal 'a changed test helper is not a spec to run' 'fail' (Get-VitestSelectionVerdict -Selected 0 -ChangedSources @('tests/helpers/setup.ts')).Action

    # --- bounded selection: a hang is not a verdict ------------------------------------------
    # `vitest list` has deadlocked here with no output and no exit. The list runs under a deadline
    # now: past it the command is killed and the decision falls back to the specs the diff names,
    # and the step's verdict comes from running those, never from the list. These checks drive the
    # same helper with a tiny sleep instead of vitest, so they are fast and need no browser.
    $self = (Get-Process -Id $PID).Path
    $slow = Invoke-BoundedCommand -FilePath $self `
        -Arguments @('-NoProfile', '-NonInteractive', '-Command', 'Start-Sleep -Seconds 30; Write-Output the-slow-command-survived') `
        -TimeoutSeconds 2
    Check 'a command past the deadline is reported as timed out' $slow.TimedOut
    Check 'a killed command has no exit code to blame' ($null -eq $slow.ExitCode)
    Check 'the kill happens at the deadline, not after the command' ($slow.ElapsedSeconds -lt 15)
    Check 'the slow command never reached its own output' (-not (($slow.Output -join ' ') -like '*the-slow-command-survived*'))
    $survivors = @(Get-CimInstance Win32_Process -Filter "Name='$([IO.Path]::GetFileNameWithoutExtension($self)).exe'" -ErrorAction SilentlyContinue |
            Where-Object { $_.CommandLine -like '*the-slow-command-survived*' })
    Check-Equal 'no process from the killed command survives' 0 $survivors.Count

    # --- bounded RUN: the deadline fires and the result is a timeout, not a failure ---
    # The vitest RUN is the call that actually runs the suite; on 2026-12-04 it deadlocked after two
    # of three worker processes died, and with no deadline it held the gate's lock until a person
    # killed it. Drive the same helper the run uses with a stub that never exits, at the smallest
    # deadline that still proves the kill, then classify its result the way the step does.
    $hungStart = [DateTime]::UtcNow
    $hung = Invoke-BoundedCommand -FilePath $self `
        -Arguments @('-NoProfile', '-NonInteractive', '-Command', 'Start-Sleep -Seconds 60; Write-Output the-run-never-finished') `
        -TimeoutSeconds 2
    $hungElapsed = ([DateTime]::UtcNow - $hungStart).TotalSeconds
    Check 'a run past its deadline is killed' $hung.TimedOut
    Check 'the kill happens at the deadline, not after the command' ($hungElapsed -lt 20)
    Check 'a killed run has no exit code to report as a failure' ($null -eq $hung.ExitCode)
    Check 'a killed run never reaches its own output' (-not (($hung.Output -join ' ') -like '*the-run-never-finished*'))
    # The classification the step applies: TIMEOUT, whatever exit code or JUnit counts a kill left.
    Check-Equal 'the killed run classifies as TIMEOUT, never FAIL' 'TIMEOUT' (Resolve-StepStatus -TimedOut $hung.TimedOut -ExitCode $hung.ExitCode -FailedTests 0)
    Check-Equal 'a killed run is not PASS even if a partial report looked clean' 'TIMEOUT' (Resolve-StepStatus -TimedOut $hung.TimedOut -ExitCode 0 -FailedTests 0)
    # And the row it writes says so in words, so the summary cannot be read as "the PR broke a test".
    $hungNote = Get-VitestRunTimeoutNote -TimeoutSeconds 2 -RanSpecs 0 -SelectedSpecs 4
    Check 'the timeout row says it is not a test result' ($hungNote -like 'bounded timeout:*not a test result*')
    Check 'the timeout row names the deadline' ($hungNote -like '*exceeded 2s and was killed*')
    $hungSurvivors = @(Get-CimInstance Win32_Process -Filter "Name='$([IO.Path]::GetFileNameWithoutExtension($self)).exe'" -ErrorAction SilentlyContinue |
            Where-Object { $_.CommandLine -like '*the-run-never-finished*' })
    Check-Equal 'no process from the killed run survives' 0 $hungSurvivors.Count

    # --- bounded backend steps: the whole tree dies, the counts come from the report ---
    # The old kill took only the direct children, so a grandchild kept running. This command is a cmd
    # that starts a second cmd that starts ping: three levels, and all of them must die at the deadline.
    $treeCommand = 'cmd.exe /d /c ping -n 62 127.0.0.1 >NUL'
    $tree = Invoke-BoundedCommand -FilePath 'cmd.exe' -Arguments @('/d', '/c', $treeCommand) -TimeoutSeconds 3
    Check 'a command with grandchildren is killed at its deadline' $tree.TimedOut
    Check 'the tree kill returns promptly' ($tree.ElapsedSeconds -lt 20)
    $treeSurvivors = @()
    $treeEnd = [DateTime]::UtcNow.AddSeconds(5)
    do {
        $treeSurvivors = @(Get-CimInstance Win32_Process -ErrorAction SilentlyContinue | Where-Object { $_.CommandLine -like '*-n 62 127.0.0.1*' })
        if ($treeSurvivors.Count -eq 0) { break }
        Start-Sleep -Milliseconds 200
    } while ([DateTime]::UtcNow -lt $treeEnd)
    Check-Equal 'no grandchild of the killed command survives' 0 $treeSurvivors.Count

    # Get-ProcessTreeIds lists a live tree deepest first, and never its root or this script.
    # The root also owns a conhost child, so the inner command is the root's child that is cmd.exe, and
    # the ping is one level further down, the child of that cmd.exe.
    $treeRoot = Start-Process -FilePath 'cmd.exe' -ArgumentList '/d', '/c', '"cmd.exe /d /c ping -n 61 127.0.0.1 >NUL"' -WindowStyle Hidden -PassThru
    $innerId = 0
    $pingId = 0
    $listEnd = [DateTime]::UtcNow.AddSeconds(15)
    while ($pingId -eq 0 -and [DateTime]::UtcNow -lt $listEnd) {
        Start-Sleep -Milliseconds 200
        $inner = @(Get-CimInstance Win32_Process -Filter "ParentProcessId=$($treeRoot.Id)" -ErrorAction SilentlyContinue) |
            Where-Object { $_.Name -eq 'cmd.exe' } | Select-Object -First 1
        if ($inner) {
            $innerId = [int]$inner.ProcessId
            $ping = @(Get-CimInstance Win32_Process -Filter "ParentProcessId=$innerId" -ErrorAction SilentlyContinue) |
                Where-Object { $_.Name -eq 'PING.EXE' } | Select-Object -First 1
            if ($ping) { $pingId = [int]$ping.ProcessId }
        }
    }
    $treeIds = @(Get-ProcessTreeIds -RootId $treeRoot.Id)
    $pingAt = [Array]::IndexOf($treeIds, $pingId)
    $innerAt = [Array]::IndexOf($treeIds, $innerId)
    Check 'the test tree has an inner command and a ping below it' ($innerId -gt 0 -and $pingId -gt 0)
    Check 'the tree lists the inner command and the ping' (($pingAt -ge 0) -and ($innerAt -ge 0))
    Check 'the ping comes before its parent, so the deepest dies first' (($pingAt -ge 0) -and ($innerAt -ge 0) -and ($pingAt -lt $innerAt))
    Check 'the root is not in its own tree' (-not ($treeIds -contains $treeRoot.Id))
    $scriptParent = [int](Get-CimInstance Win32_Process -Filter "ProcessId=$PID").ParentProcessId
    Check 'this script is never listed, even under its own parent' (-not (@(Get-ProcessTreeIds -RootId $scriptParent) -contains $PID))
    foreach ($id in @($pingId, $innerId, $treeRoot.Id)) {
        if ($id) { Stop-Process -Id $id -Force -ErrorAction SilentlyContinue }
    }

    # --- pytest step classification: counts from the report, the kill, the exit code ---
    # The counts are the suite attributes, the numbers pytest prints: 149 tests with 4 skipped is 145 passed.
    $junitRoot = Join-Path $root 'junit'
    New-Item -ItemType Directory -Force -Path $junitRoot | Out-Null
    function New-JUnitFile([string]$Name, [string]$Body) {
        $path = Join-Path $junitRoot $Name
        Set-Content -LiteralPath $path -Value $Body -NoNewline -Encoding utf8
        return $path
    }
    $suiteClean = '<?xml version="1.0" encoding="utf-8"?><testsuites><testsuite name="pytest" errors="0" failures="0" skipped="4" tests="153" time="9.1"><testcase classname="tests.platform.test_a" name="test_one"/><testcase classname="tests.platform.test_a" name="test_two"/></testsuite></testsuites>'
    $suiteFailed = $suiteClean -replace 'failures="0"', 'failures="1"'
    $cleanTotals = Get-JUnitTotals -Path (New-JUnitFile 'clean.xml' $suiteClean)
    $failedTotals = Get-JUnitTotals -Path (New-JUnitFile 'failed.xml' $suiteFailed)
    $noTests = [pscustomobject]@{ Tests = 0; Passed = 0; Failures = 0; Errors = 0; Skipped = 0 }
    $errored = [pscustomobject]@{ Tests = 153; Passed = 148; Failures = 0; Errors = 1; Skipped = 4 }
    Check-Equal 'the suite attributes give 153 tests, not the 2 testcase nodes' 153 $cleanTotals.Tests
    Check-Equal 'passed is tests minus failures, errors and skipped: 149' 149 $cleanTotals.Passed
    Check-Equal 'the skipped count comes from the suite' 4 $cleanTotals.Skipped
    Check-Equal 'the count phrase of a clean report' '149 passed, 0 failed, 4 skipped' (Get-JUnitCountText -Totals $cleanTotals)
    Check-Equal 'one failure comes off the passed count: 148' 148 $failedTotals.Passed
    Check-Equal 'the count phrase of a report with a failure' '148 passed, 1 failed, 4 skipped' (Get-JUnitCountText -Totals $failedTotals)
    Check 'a missing report gives no counts, not a zero' ($null -eq (Get-JUnitTotals -Path (Join-Path $junitRoot 'absent.xml')))
    Check 'a report cut short by a kill gives no counts, not a clean zero' ($null -eq (Get-JUnitTotals -Path (New-JUnitFile 'cut.xml' '<?xml version="1.0"?><testsuites><testsuite tests="153" failures="0"><testcase name="a"')))
    Check 'a count that is not a whole number gives no counts' ($null -eq (Get-JUnitTotals -Path (New-JUnitFile 'garbled.xml' ($suiteClean -replace 'tests="153"', 'tests="15x"'))))
    $nodesOnly = Get-JUnitTotals -Path (New-JUnitFile 'nodes.xml' '<testsuites><testsuite name="pytest"><testcase name="a"/><testcase name="b"><failure message="x"/></testcase><testcase name="c"><skipped message="s"/></testcase></testsuite></testsuites>')
    Check-Equal 'with no suite counts, the testcase nodes are counted: 3 tests' 3 $nodesOnly.Tests
    Check-Equal 'a node with a failure is failed' 1 $nodesOnly.Failures
    Check-Equal 'a skipped node is skipped' 1 $nodesOnly.Skipped
    Check-Equal 'and the rest passed' 1 $nodesOnly.Passed
    # Reports of the shape the gate reads: a PostgreSQL report of 149 tests with 4 skipped, and an offline one
    # of 1845 tests with 619 skipped. Their suite attributes and their testcase nodes give the same counts.
    $pgNodes = -join ((1..145 | ForEach-Object { '<testcase classname="tests.platform.test_pg" name="test_' + $_ + '"/>' }) + (1..4 | ForEach-Object { '<testcase classname="tests.platform.test_pg" name="test_skip_' + $_ + '"><skipped message="s"/></testcase>' }))
    $pgAttributes = Get-JUnitTotals -Path (New-JUnitFile 'pg-attributes.xml' ('<testsuites><testsuite name="pytest" errors="0" failures="0" skipped="4" tests="149">' + $pgNodes + '</testsuite></testsuites>'))
    $pgNodesOnly = Get-JUnitTotals -Path (New-JUnitFile 'pg-nodes.xml' ('<testsuites><testsuite name="pytest">' + $pgNodes + '</testsuite></testsuites>'))
    Check-Equal 'the PostgreSQL report has 145 passed from its suite attributes' 145 $pgAttributes.Passed
    Check-Equal 'the same report has 145 passed from its testcase nodes' 145 $pgNodesOnly.Passed
    Check-Equal 'and 149 tests from its testcase nodes, as from its attributes' 149 $pgNodesOnly.Tests
    $offlineTotals = Get-JUnitTotals -Path (New-JUnitFile 'offline-attributes.xml' '<testsuites><testsuite name="pytest" errors="0" failures="0" skipped="619" tests="1845" time="93.7"/></testsuites>')
    Check-Equal 'the offline report has 1226 passed from its suite attributes' 1226 $offlineTotals.Passed
    # A report cut short by a kill: no totals, so no evidence either way.
    $cutTotals = Get-JUnitTotals -Path (New-JUnitFile 'cut-by-kill.xml' '<?xml version="1.0"?><testsuites><testsuite tests="149" failures="0" errors="0"><testcase name="a"')
    Check 'a report cut short by a kill gives no totals' ($null -eq $cutTotals)

    # Resolve-PytestStepStatus, in the order its comment gives.
    Check-Equal 'a clean report with a non-zero exit is INTERRUPTED' 'INTERRUPTED' (Resolve-PytestStepStatus -ExitCode 1 -Totals $cleanTotals)
    Check-Equal 'a clean report with exit 0 is PASS' 'PASS' (Resolve-PytestStepStatus -ExitCode 0 -Totals $cleanTotals)
    Check-Equal 'a report that names a failure is FAIL, whatever the exit' 'FAIL' (Resolve-PytestStepStatus -ExitCode 1 -Totals $failedTotals)
    Check-Equal 'a failure in the report is FAIL even after a deadline kill' 'FAIL' (Resolve-PytestStepStatus -TimedOut $true -ExitCode $null -Totals $failedTotals)
    Check-Equal 'an error in the report is FAIL even on exit 0' 'FAIL' (Resolve-PytestStepStatus -ExitCode 0 -Totals $errored)
    Check-Equal 'a deadline kill with a complete clean report is INTERRUPTED, with its counts' 'INTERRUPTED' (Resolve-PytestStepStatus -TimedOut $true -ExitCode $null -Totals $cleanTotals)
    Check-Equal 'the same kill is INTERRUPTED whatever exit code the killed command leaves' 'INTERRUPTED' (Resolve-PytestStepStatus -TimedOut $true -ExitCode 1 -Totals $cleanTotals)
    Check-Equal 'an error in the report is FAIL even after a deadline kill' 'FAIL' (Resolve-PytestStepStatus -TimedOut $true -ExitCode $null -Totals $errored)
    Check-Equal 'a deadline kill with a report cut short by the kill is TIMEOUT' 'TIMEOUT' (Resolve-PytestStepStatus -TimedOut $true -ExitCode 1 -Totals $cutTotals)
    Check-Equal 'a deadline kill with a report that holds no test is TIMEOUT' 'TIMEOUT' (Resolve-PytestStepStatus -TimedOut $true -ExitCode 1 -Totals $noTests)
    Check-Equal 'a deadline kill with no report is TIMEOUT' 'TIMEOUT' (Resolve-PytestStepStatus -TimedOut $true -ExitCode $null -Totals $null)
    Check-Equal 'a non-zero exit with no report is FAIL' 'FAIL' (Resolve-PytestStepStatus -ExitCode 1 -Totals $null)
    Check-Equal 'a non-zero exit with a report that holds no test is FAIL' 'FAIL' (Resolve-PytestStepStatus -ExitCode 5 -Totals $noTests)

    # The notes the summary prints: a pytest row carries its counts; a kill says what it left behind.
    Check-Equal 'the INTERRUPTED note names the counts and the exit' 'JUnit 149 passed, 0 failed, 4 skipped; process exited with code 1 after the tests finished' (Get-PytestStepNote -Status 'INTERRUPTED' -Totals $cleanTotals -ExitCode 1)
    Check-Equal 'the INTERRUPTED note of a killed step names the counts and the deadline' 'JUnit 149 passed, 0 failed, 4 skipped; killed at the 2700s deadline after the tests finished' (Get-PytestStepNote -Status 'INTERRUPTED' -Totals $cleanTotals -ExitCode 1 -TimeoutSeconds 2700)
    Check-Equal 'a FAIL note is the counts' '148 passed, 1 failed, 4 skipped' (Get-PytestStepNote -Status 'FAIL' -Totals $failedTotals -ExitCode 1)
    Check-Equal 'a PASS note with no tests is empty' '' (Get-PytestStepNote -Status 'PASS' -Totals $noTests -ExitCode 0)
    Check-Equal 'a TIMEOUT note names the deadline and the counts written before the kill' 'bounded timeout: killed at the 2700s deadline and its process tree was killed; JUnit 149 passed, 0 failed, 4 skipped was written before the kill' (Get-PytestStepNote -Status 'TIMEOUT' -Totals $cleanTotals -TimeoutSeconds 2700)
    Check-Equal 'a TIMEOUT with no readable report says it left no evidence' 'bounded timeout: killed at the 1800s deadline and its process tree was killed; no readable JUnit report was written, so the run left no test evidence' (Get-PytestStepNote -Status 'TIMEOUT' -Totals $null -TimeoutSeconds 1800)
    Check-Equal 'the plain bounded note names the deadline' 'bounded timeout: killed at the 300s deadline and its process tree was killed' (Get-BoundedStepTimeoutNote -TimeoutSeconds 300)
    Check-Equal 'an exit-window kill names the observed shape, not a deadline' 'JUnit 149 passed, 0 failed, 4 skipped; the report was complete and clean, the process was still alive 60s later, so its process tree was killed' (Get-PytestStepNote -Status 'INTERRUPTED' -Totals $cleanTotals -ExitCode $null -ExitAfterReport -ExitGraceSeconds 60)

    # --- exit window after a complete JUnit: a hang at exit is cut at the grace, not the deadline ---
    # The stub writes a clean report (one test, no failure) and then sleeps far past both bounds. With a
    # 2-second grace and a 120-second deadline, the kill must come from the grace: the report is clean, the
    # process is alive, so it is ExitAfterReport and not a deadline kill.
    $reportPath = Join-Path $junitRoot 'exit-window.xml'
    Remove-Item -LiteralPath $reportPath -Force -ErrorAction SilentlyContinue
    $writeAndHang = "Set-Content -LiteralPath '$reportPath' -Value '<testsuites><testsuite name=""pytest"" errors=""0"" failures=""0"" skipped=""0"" tests=""1""><testcase classname=""t"" name=""a""/></testsuite></testsuites>' -NoNewline; Start-Sleep -Seconds 120"
    $exitWindowStart = [DateTime]::UtcNow
    $window = Invoke-BoundedCommand -FilePath $self `
        -Arguments @('-NoProfile', '-NonInteractive', '-Command', $writeAndHang) `
        -TimeoutSeconds 120 -ReportPath $reportPath -ExitGraceSeconds 2
    $windowElapsed = ([DateTime]::UtcNow - $exitWindowStart).TotalSeconds
    Check 'a clean report then a hang is killed by the exit window' $window.ExitAfterReport
    Check 'the exit window kill is also a tree kill, not a clean exit' $window.TimedOut
    Check 'the exit-window kill happens well before the 120 s deadline' ($windowElapsed -lt 60)
    Check-Equal 'the exit-window result classifies as INTERRUPTED with its counts' 'INTERRUPTED' (Resolve-PytestStepStatus -TimedOut $window.TimedOut -ExitCode $null -Totals (Get-JUnitTotals -Path $reportPath))
    $windowSurvivors = @(Get-CimInstance Win32_Process -Filter "Name='$([IO.Path]::GetFileNameWithoutExtension($self)).exe'" -ErrorAction SilentlyContinue |
            Where-Object { $_.CommandLine -like '*exit-window.xml*' })
    Check-Equal 'no process from the exit-window kill survives' 0 $windowSurvivors.Count
    # A hang with no report is still bounded by the deadline alone, and is not an exit-window kill.
    $noReport = Invoke-BoundedCommand -FilePath $self `
        -Arguments @('-NoProfile', '-NonInteractive', '-Command', 'Start-Sleep -Seconds 60') `
        -TimeoutSeconds 2 -ReportPath (Join-Path $junitRoot 'never-written.xml') -ExitGraceSeconds 1
    Check 'a hang with no report is a deadline kill, not an exit-window kill' ($noReport.TimedOut -and -not $noReport.ExitAfterReport)
    # A report still being written (empty, then cut short) must not throw out of the wait or skip the kill.
    $emptyReport = Join-Path $junitRoot 'empty-while-writing.xml'
    Set-Content -LiteralPath $emptyReport -Value '' -NoNewline
    Check 'an empty report gives no totals, not an exception' ($null -eq (Get-JUnitTotals -Path $emptyReport))
    $writing = Invoke-BoundedCommand -FilePath $self `
        -Arguments @('-NoProfile', '-NonInteractive', '-Command', "Start-Sleep -Seconds 60") `
        -TimeoutSeconds 3 -ReportPath $emptyReport -ExitGraceSeconds 1
    Check 'an empty report while the command runs is a deadline kill, not an error' ($writing.TimedOut -and -not $writing.ExitAfterReport)

    # The defaults the docs cite, read from check-pr.ps1's parameter block, so a changed default fails here
    # before a doc is left with the old number.
    $gateTokens = $null
    $gateErrors = $null
    $gateAst = [System.Management.Automation.Language.Parser]::ParseFile((Join-Path $PSScriptRoot 'check-pr.ps1'), [ref]$gateTokens, [ref]$gateErrors)
    $gateParseErrorCount = @($gateErrors).Count
    function Get-GateParameter([string]$Name) {
        return @($gateAst.ParamBlock.Parameters | Where-Object { $_.Name.VariablePath.UserPath -eq $Name })[0]
    }
    $offlineParam = Get-GateParameter 'OfflinePytestTimeoutSeconds'
    $postgresParam = Get-GateParameter 'PostgresPytestTimeoutSeconds'
    $offlineRange = @($offlineParam.Attributes | Where-Object { $_.TypeName.Name -eq 'ValidateRange' })[0]
    Check-Equal 'check-pr.ps1 parses without errors' 0 $gateParseErrorCount
    Check-Equal 'the offline pytest deadline defaults to 2700 s' '2700' $offlineParam.DefaultValue.SafeGetValue()
    Check-Equal 'the offline pytest deadline is bounded from 1 to 3600 s' '1..3600' "$($offlineRange.PositionalArguments[0].SafeGetValue())..$($offlineRange.PositionalArguments[1].SafeGetValue())"
    Check-Equal 'the PostgreSQL pytest deadline defaults to the 3600 s cap' '3600' $postgresParam.DefaultValue.SafeGetValue()
    $gateText = Get-Content (Join-Path $PSScriptRoot 'check-pr.ps1') -Raw
    Check 'the throwaway PostgreSQL keeps its data on tmpfs with durability off' (($gateText.Contains('--tmpfs /var/lib/postgresql/data:rw,size=3g')) -and $gateText.Contains('-c max_wal_size=256MB') -and $gateText.Contains('-c idle_in_transaction_session_timeout=60s') -and $gateText.Contains('-c fsync=off -c synchronous_commit=off -c full_page_writes=off'))
    $runtimeReadme = Get-Content (Join-Path $PSScriptRoot 'README.md') -Raw
    Check 'the README cites the PostgreSQL deadline default it ships with' ($runtimeReadme.Contains('-PostgresPytestTimeoutSeconds` (3600'))
    Check 'the README cites the offline deadline default it ships with' ($runtimeReadme.Contains('-OfflinePytestTimeoutSeconds` (2700'))

    # Verdicts: a deadline or an interrupted run is INCOMPLETE, never a pass, and a real FAIL still wins.
    function New-NamedStep([string]$Name, [string]$Status, [string]$Note) {
        return [pscustomobject]@{ Name = $Name; Status = $Status; Note = $Note; Failing = @() }
    }
    $passStep = New-NamedStep 'import check' 'PASS' 'this worktree'
    $killedStep = New-NamedStep 'pytest, offline' 'TIMEOUT' 'bounded timeout: killed at the 1800s deadline and its process tree was killed; see backend-pytest-offline.log'
    $interruptedStep = New-NamedStep 'pytest, postgres' 'INTERRUPTED' 'JUnit 149 passed, 0 failed, 4 skipped; process exited with code 1 after the tests finished; see backend-pytest-postgres.log'
    $failedStep = New-NamedStep 'ruff check' 'FAIL' 'exit 1; see backend-ruff-check.log'
    $scopeStep = New-NamedStep 'web lint' 'SKIP' 'SKIPPED (no changes in web)'
    $installKilled = New-NamedStep 'Python dependencies' 'TIMEOUT' 'bounded timeout: killed at the 1800s deadline and its process tree was killed; see backend-install.log'
    $installSkip = New-NamedStep 'alembic heads' 'SKIP' (Get-PythonSkipReason -InstallStatus 'TIMEOUT')
    $installFailed = New-NamedStep 'Python dependencies' 'FAIL' 'exit 1; see backend-install.log'
    $installFailedSkip = New-NamedStep 'alembic heads' 'SKIP' (Get-PythonSkipReason -InstallStatus 'FAIL')
    Check-Equal 'a TIMEOUT alone makes the run INCOMPLETE' 'INCOMPLETE' (Get-GateVerdict -Steps @($passStep, $killedStep))
    Check-Equal 'an INTERRUPTED step alone makes the run INCOMPLETE' 'INCOMPLETE' (Get-GateVerdict -Steps @($passStep, $interruptedStep))
    Check-Equal 'a real FAIL beats a TIMEOUT' 'FAIL' (Get-GateVerdict -Steps @($passStep, $killedStep, $failedStep))
    Check-Equal 'a deliberate scope skip alone still passes' 'PASS' (Get-GateVerdict -Steps @($passStep, $scopeStep))
    Check-Equal 'a timed-out install is INCOMPLETE, not a FAIL of the PR' 'INCOMPLETE' (Get-GateVerdict -Steps @($installKilled, $installSkip))
    Check-Equal 'a failed install is still a FAIL' 'FAIL' (Get-GateVerdict -Steps @($installFailed, $installFailedSkip))
    Check-Equal 'an INTERRUPTED step adds no failure' 0 (Get-GateFailureCount -Steps @($interruptedStep))
    Check-Equal 'a skip behind a timed-out install adds no failure' 0 (Get-GateFailureCount -Steps @($installKilled, $installSkip))
    Check-Equal 'a skip behind a failed install still adds a failure' 2 (Get-GateFailureCount -Steps @($installFailed, $installFailedSkip))
    Check-Equal 'the verdict detail names the steps that did not finish, and the failure' '1 of 5 steps passed, 1 skipped by scope or tier, did not finish: pytest, offline [TIMEOUT]; pytest, postgres [INTERRUPTED], failed: ruff check' (Get-VerdictDetail -Steps @($passStep, $scopeStep, $killedStep, $interruptedStep, $failedStep))
    Check-Equal 'the install skip note for a timeout says it did not finish' 'skipped: Python dependencies did not finish (TIMEOUT)' (Get-PythonSkipReason -InstallStatus 'TIMEOUT')
    Check-Equal 'the install skip note for a failure is unchanged' 'skipped: Python dependencies did not install' (Get-PythonSkipReason -InstallStatus 'FAIL')
    Check 'the unfinished install skip is recognised' (Test-UnfinishedPrerequisiteSkip -Note (Get-PythonSkipReason -InstallStatus 'TIMEOUT'))
    Check 'a failed-install skip is not an unfinished one' (-not (Test-UnfinishedPrerequisiteSkip -Note (Get-PythonSkipReason -InstallStatus 'FAIL')))

    # The budget a step has left inside the install deadline: whole seconds, never zero.
    $clock = [DateTime]::new(2026, 12, 6, 12, 0, 0, [DateTimeKind]::Utc)
    Check-Equal 'the budget left is the whole seconds to the deadline' 90 (Get-RemainingSeconds -Deadline $clock.AddSeconds(90) -Now $clock)
    Check-Equal 'a fraction of a second left rounds up to one' 1 (Get-RemainingSeconds -Deadline $clock.AddMilliseconds(200) -Now $clock)
    Check-Equal 'a spent budget is one second, never zero' 1 (Get-RemainingSeconds -Deadline $clock.AddSeconds(-30) -Now $clock)

    $selectionFile = Join-Path $root 'selection.json'
    $writer = Join-Path $root 'write-selection.ps1'
    Set-Content -LiteralPath $writer -Value @'
param([string]$Path)
Set-Content -LiteralPath $Path -Value '[{"file":"D:/w/tests/a.spec.ts"},{"file":"D:/w/tests/b.spec.ts"}]' -NoNewline
'@
    $fast = Invoke-BoundedCommand -FilePath $self -Arguments @('-NoProfile', '-NonInteractive', '-File', $writer, $selectionFile) -TimeoutSeconds 60
    Check 'a fast command is not reported as timed out' (-not $fast.TimedOut)
    Check-Equal 'a fast command keeps its exit code' 0 $fast.ExitCode
    $fastSelected = @((Get-Content -LiteralPath $selectionFile -Raw | ConvertFrom-Json) | ForEach-Object { "$($_.file)" } | Where-Object { $_ })
    Check-Equal 'the JSON a fast selection wrote is read as two specs' 2 $fastSelected.Count
    Check-Equal 'a real selection keeps the run action' 'run' (Get-VitestSelectionVerdict -Selected $fastSelected.Count).Action

    Check-Equal 'the timeout note names the deadline' 'vitest list exceeded 120s and was killed' (Get-VitestTimeoutNote -TimeoutSeconds 120)
    Check-Equal 'the timeout note counts the fallback specs' 'vitest list exceeded 120s and was killed; ran the 2 spec file(s) the diff names instead' (Get-VitestTimeoutNote -TimeoutSeconds 120 -FallbackCount 2)

    # --- bounded RUN: a killed run is a timeout, not a failed test -------------------
    # The run is the expensive call and it deadlocked too. Its note must lead with the fact that the
    # row is a deadline, not a verdict, and must state any JUnit evidence as partial.
    $runTimeoutNote = Get-VitestRunTimeoutNote -TimeoutSeconds 1800 -RanSpecs 0 -SelectedSpecs 0
    Check 'a run timeout says it is not a test result' ($runTimeoutNote -like 'bounded timeout:*not a test result*')
    Check 'a run timeout names the deadline' ($runTimeoutNote -like '*exceeded 1800s and was killed*')
    Check 'a run timeout with no evidence says so' ($runTimeoutNote -like '*no spec file had produced a JUnit suite*')
    $partialNote = Get-VitestRunTimeoutNote -TimeoutSeconds 1800 -RanSpecs 3 -SelectedSpecs 12
    Check 'a run timeout counts the specs that did finish' ($partialNote -like '*3 of 12 selected spec file(s)*')
    Check 'a run timeout calls its evidence partial' ($partialNote -like '*partial evidence, not a verdict*')
    $retryNote = Get-VitestRunTimeoutNote -TimeoutSeconds 900 -RanSpecs 1 -SelectedSpecs 4 -Attempt 'the vitest retry'
    Check 'a retry timeout names the retry' ($retryNote -like '*the vitest retry exceeded 900s*')

    $timeoutFallback = Get-VitestSelectionVerdict -Selected 0 -ChangedSources @('tests/tutor/outline-rows.spec.tsx', 'shared/ui/OutlineRow.tsx')
    Check-Equal 'a timed-out selection falls back rather than failing' 'fallback' $timeoutFallback.Action
    Check-Equal 'the fallback set is the spec the diff names' 'tests/tutor/outline-rows.spec.tsx' (@($timeoutFallback.Specs) -join ',')
    $timeoutFail = Get-VitestSelectionVerdict -Selected 0 -ChangedSources @('shared/ui/Button.tsx')
    Check-Equal 'a timed-out selection with no diff-named spec still fails' 'fail' $timeoutFail.Action

    $timeout = Get-VitestFailureSignals -Text "Error: [vitest-pool]: Failed to start forks worker for test files tests/x.spec.ts.`nCaused by: Error: Timeout waiting for worker to respond"
    Check 'a worker start-up timeout is recognised' $timeout.WorkerStartTimeout
    Check 'a worker start-up timeout alone is not an unhandled error' (-not $timeout.UnhandledErrors)
    $unhandled = Get-VitestFailureSignals -Text 'Vitest caught 1 unhandled error during the test run.'
    Check 'unhandled errors are recognised' $unhandled.UnhandledErrors
    $cleanLog = Get-VitestFailureSignals -Text 'Test Files 34 passed (34)'
    Check 'a clean run has no drop signals' (-not $cleanLog.UnhandledErrors -and -not $cleanLog.WorkerStartTimeout)

    # --- threads-pool fallback decision ---------------------------------------------------------
    # The forks retry stays first; the threads pool is only the last attempt, and only for files
    # the forks retry still left unstarted. The pool is named either way for the row note.
    $noRetry = Get-VitestPoolFallbackDecision -Retried:$false -MissingCount 3
    Check 'no threads fallback before the forks retry has run' (-not $noRetry.Run)
    Check-Equal 'the pool before any retry is forks' 'forks' $noRetry.Pool
    $stillMissing = Get-VitestPoolFallbackDecision -Retried:$true -MissingCount 2
    Check 'files the forks retry left unstarted fall back to threads' $stillMissing.Run
    Check-Equal 'the fallback pool is threads' 'threads' $stillMissing.Pool
    $allRan = Get-VitestPoolFallbackDecision -Retried:$true -MissingCount 0
    Check 'a forks retry that ran everything needs no fallback' (-not $allRan.Run)
    Check-Equal 'a complete forks retry names forks' 'forks' $allRan.Pool

    $specRoot = Join-Path $root 'web/tests'
    New-Item -ItemType Directory -Force -Path (Join-Path $specRoot 'studio') | Out-Null
    Set-Content -LiteralPath (Join-Path $specRoot 'a.spec.ts') -Value ''
    Set-Content -LiteralPath (Join-Path $specRoot 'studio/b.spec.tsx') -Value ''
    Set-Content -LiteralPath (Join-Path $specRoot 'helper.ts') -Value ''
    $specs = @(Get-SpecFiles -TestsRoot $specRoot)
    Check-Equal 'spec enumeration sees both spec files' 2 $specs.Count
    Check 'spec enumeration keeps the tests/ prefix' ($specs -contains 'tests/studio/b.spec.tsx')
    Check 'spec enumeration ignores a helper file' (-not ($specs -contains 'tests/helper.ts'))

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
    # --- private gate cache root and the fixed lock ------------------------------------
    # The gate's roots now come from D:/temp/gate-env. A workspace that junctions into the
    # shared D: cache must not be a holder of the gate, while a module of the gate's own cache must be.
    $gateRoots = @($wt, (Get-NodeModulesCacheRoot -EnvRoot 'D:/temp/gate-env' -Key 'k1'))
    $sharedDModule = 'D:\temp\pr-check-env\web-adea7887be42\node_modules\vitest\dist\index.js'
    Check 'a workspace vitest module under the shared D: cache is not a gate holder' (-not (Get-ProcessHolderMatch -CommandLine 'node worker.js' -ModulePaths @($sharedDModule) -Roots $gateRoots))
    Check 'a workspace command line under the shared D: cache is not a gate holder' (-not (Get-ProcessHolderMatch -CommandLine "node $sharedDModule" -Roots $gateRoots))
    Check 'a module of the gate private cache is still a holder (positive control)' ((Get-ProcessHolderMatch -CommandLine 'node worker.js' -ModulePaths @('D:\temp\gate-env\web-k1\node_modules\x\x.node') -Roots $gateRoots) -like 'loaded module *')
    Check 'the one-run lock is one fixed path whatever -EnvRoot is' ((Get-GateLockFile) -ceq 'D:/temp/pr-check-env/check-pr.lock')
    $checkPrAst = [System.Management.Automation.Language.Parser]::ParseFile((Join-Path $PSScriptRoot 'check-pr.ps1'), [ref]$null, [ref]$null)
    $envRootParam = @($checkPrAst.ParamBlock.Parameters | Where-Object { $_.Name.VariablePath.UserPath -eq 'EnvRoot' })
    Check 'the default -EnvRoot is the gate-only D: root, not the shared D: cache' (($envRootParam.Count -eq 1) -and ($envRootParam[0].DefaultValue.Value -ceq 'D:/temp/gate-env'))
    # The default -EnvRoot and -WorktreePath must share a drive; the #345 regression broke that.
    $wtParam = @($checkPrAst.ParamBlock.Parameters | Where-Object { $_.Name.VariablePath.UserPath -eq 'WorktreePath' })
    Check 'the default -WorktreePath is on the drive of the default -EnvRoot' (($wtParam.Count -eq 1) -and (Test-GateRootsOnOneDrive -EnvRoot $envRootParam[0].DefaultValue.Value -WorktreePath $wtParam[0].DefaultValue.Value))
    Check 'an -EnvRoot on another drive than -WorktreePath is refused' (-not (Test-GateRootsOnOneDrive -EnvRoot 'C:/gate-wt/env' -WorktreePath 'D:/temp/pr-check'))
    Check 'an -EnvRoot on the worktree drive is accepted' (Test-GateRootsOnOneDrive -EnvRoot 'D:/temp/gate-env' -WorktreePath 'D:/temp/pr-check-349')
    Check 'the drive comparison ignores case' (Test-GateRootsOnOneDrive -EnvRoot 'd:/temp/gate-env' -WorktreePath 'D:/TEMP/pr-check')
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

        # --- a cache that exists but cannot run must not count as ready ----------------------
        # The damage this guards against: .check-pr-ready present, packages present, .bin gone.
        # It cost a full npm ci and produced three false FAIL rows that read as a PR's fault.
        $brokenRoot = Join-Path $root 'web-broken'
        $brokenTarget = Get-NodeModulesCacheTarget -CacheRoot $brokenRoot
        New-Item -ItemType Directory -Force -Path $brokenTarget | Out-Null
        New-FakeTree -Directory $brokenTarget
        New-Item -ItemType File -Force -Path (Join-Path $brokenRoot '.check-pr-ready') | Out-Null
        Check 'marker and packages but no .bin is not ready' (-not (Test-NodeModulesCache -CacheRoot $brokenRoot -RequiredBinaries @('depcruise', 'vitest')))
        New-FakeBin -Directory $brokenTarget -Names @()
        Check 'an empty .bin is not ready either' (-not (Test-NodeModulesCache -CacheRoot $brokenRoot -RequiredBinaries @('depcruise')))
        New-FakeBin -Directory $brokenTarget -Names @('depcruise')
        Check 'a .bin missing one required binary is not ready' (-not (Test-NodeModulesCache -CacheRoot $brokenRoot -RequiredBinaries @('depcruise', 'vitest')))
        New-FakeBin -Directory $brokenTarget -Names @('depcruise', 'vitest')
        Check 'a complete .bin is ready' (Test-NodeModulesCache -CacheRoot $brokenRoot -RequiredBinaries @('depcruise', 'vitest'))
        Check 'the web list is a non-empty, de-duplicated set' (
            ($script:WebRequiredBinaries.Count -gt 0) -and
            ($script:WebRequiredBinaries.Count -eq (@($script:WebRequiredBinaries | Sort-Object -Unique).Count))
        )
        # Pinned literally. The uniqueness check above would pass a list narrowed to one name,
        # which would silently stop checking the other four.
        Check-Equal 'the web binary list is exactly the five the gate runs' 'depcruise,eslint,next,tsc,vitest' (@($script:WebRequiredBinaries | Sort-Object) -join ',')
        # Every shim the rule checks must also have a package behind it, or the package half of
        # the guard quietly covers fewer names than the shim half.
        Check-Equal 'every required binary has a required package' (@($script:WebRequiredBinaries | Sort-Object) -join ',') (@($script:WebRequiredPackages | ForEach-Object { $_.Binary } | Sort-Object) -join ',')
        # A shim with no package behind it: the shape left by the incident's 92 missing packages
        # with .bin intact. The shim check alone passes this; the package check must not.
        New-FakeBin -Directory $brokenTarget -Names @('depcruise', 'eslint', 'next', 'vitest', 'tsc')
        Check 'shims with no packages behind them are not ready' (-not (Test-NodeModulesCache -CacheRoot $brokenRoot -RequiredBinaries $script:WebRequiredBinaries -RequiredPackages $script:WebRequiredPackages))
        # A 0-byte shim is not runnable; -PathType Leaf alone accepts it.
        New-Item -ItemType Directory -Force -Path (Join-Path $brokenTarget 'dependency-cruiser') | Out-Null
        Set-Content -LiteralPath (Join-Path $brokenTarget 'dependency-cruiser/package.json') -Value '{}' -NoNewline
        Set-Content -LiteralPath (Join-Path $brokenTarget '.bin/vitest') -Value '' -NoNewline
        Check 'a zero-length shim is not ready' (-not (Test-NodeModulesCache -CacheRoot $brokenRoot -RequiredBinaries @('vitest')))
        # The desktop cache never gets the web list: with no required binaries it keeps the old
        # present-only rule, so a healthy desktop cache is not invalidated on every run.
        Check 'no required binaries keeps the old present-only rule' (Test-NodeModulesCache -CacheRoot $brokenRoot)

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
        # A cache root that is a file blocks the move after a good install. It must come back as a
        # cache-move failure, not as a failed npm ci (the skip note used to say "npm ci did not finish").
        $blockerFile = Join-Path $root 'web-blocker'
        Set-Content -LiteralPath $blockerFile -Value 'not a directory' -Encoding utf8
        $blockedRoot = Join-Path $blockerFile 'web-blocked'
        $blockedMove = Enable-NodeModulesCache -WebDir $webDir -CacheRoot $blockedRoot -Install { New-FakeTree -Directory (Join-Path $webDir 'node_modules') | Out-Null; return 0 }
        Check-Equal 'a failed move after a good install is named as the cache step' 'cache-move-failed' $blockedMove
        $blockedNm = Join-Path $webDir 'node_modules'
        [void](Remove-DirectoryLink -Path $blockedNm)
        if (Test-Path -LiteralPath $blockedNm) { Remove-Item -LiteralPath $blockedNm -Recurse -Force }

        # Enable must actually hand the requirements to the test. Without this case a regression
        # that dropped the parameter from its Test-NodeModulesCache call would keep every other
        # check in this file green while the gate went back to trusting a hollow cache.
        $hollowRoot = Join-Path $root 'web-hollow'
        $hollowTarget = Get-NodeModulesCacheTarget -CacheRoot $hollowRoot
        New-Item -ItemType Directory -Force -Path $hollowTarget | Out-Null
        New-FakeTree -Directory $hollowTarget
        New-Item -ItemType File -Force -Path (Join-Path $hollowRoot '.check-pr-ready') | Out-Null
        $script:hollowInstalls = 0
        $hollowResult = Enable-NodeModulesCache -WebDir $webDir -CacheRoot $hollowRoot `
            -RequiredBinaries $script:WebRequiredBinaries -RequiredPackages $script:WebRequiredPackages `
            -Install {
                $script:hollowInstalls++
                New-FakeTree -Directory (Join-Path $webDir 'node_modules')
                New-FakeBin -Directory (Join-Path $webDir 'node_modules') -Names @('depcruise', 'eslint', 'next', 'vitest', 'tsc')
                foreach ($pkg in @('dependency-cruiser', 'eslint', 'next', 'vitest', 'typescript')) {
                    New-Item -ItemType Directory -Force -Path (Join-Path $webDir "node_modules/$pkg") | Out-Null
                    Set-Content -LiteralPath (Join-Path $webDir "node_modules/$pkg/package.json") -Value '{}' -NoNewline
                }
                return 0
            }
        Check-Equal 'a hollow cache is reinstalled, not trusted' 'installed' $hollowResult
        Check-Equal 'the reinstall ran exactly once' 1 $script:hollowInstalls
        Check 'the cache is runnable after that reinstall' (Test-NodeModulesCache -CacheRoot $hollowRoot -RequiredBinaries $script:WebRequiredBinaries -RequiredPackages $script:WebRequiredPackages)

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
