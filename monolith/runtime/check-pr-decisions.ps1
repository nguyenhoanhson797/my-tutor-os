# Decisions and caches for check-pr.ps1, kept in their own file so they can be dot-sourced and
# tested without running a check:
#
#   . ./check-pr-decisions.ps1
#
# Nothing here starts a service, reads platform.env, or touches the network. The functions are
# pure except Enable-NodeModulesCache, which only creates the cache directory it is given.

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

# True when the path is static: no gate step builds or tests it. That is the docs tree, any
# Markdown file, and the top-level landing/ site (plain HTML/CSS for mytutoros.com). landing/
# is static today; if it ever becomes part of a build, re-classify it (for example into
# Test-WebPath) instead of widening this no-step class.
function Test-StaticPath {
    param([Parameter(Mandatory)][string]$Path)
    $p = $Path.Replace('\', '/')
    if ($p.StartsWith('docs/', [StringComparison]::OrdinalIgnoreCase)) { return $true }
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
    param([Parameter(Mandatory)][ValidateSet('web', 'backend')][string]$Area)
    return "SKIPPED (no changes in $Area)"
}

# True for a deliberate scope skip; those do not fail the run. A SKIP caused by a failed
# prerequisite (npm ci, venv install) is not one of these and still fails.
function Test-ScopeSkip {
    param([string]$Note)
    return "$Note".StartsWith('SKIPPED (no changes in ', [StringComparison]::OrdinalIgnoreCase)
}

# Number of steps that make the verdict FAIL. Kept next to Test-ScopeSkip so the summary and
# the exit code cannot disagree.
function Get-GateFailureCount {
    param([object[]]$Steps = @())
    return @($Steps | Where-Object {
            $_.Status -ne 'PASS' -and -not (Test-ScopeSkip -Note "$($_.Note)")
        }).Count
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
    return @('-m', 'pytest', '-q', '-p', 'no:cacheprovider', '-m', $MarkerExpression, "--junitxml=$JUnitPath", $PytestPath)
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

# Cache layout: <EnvRoot>/web-<key>/node_modules. The inner directory MUST be named
# node_modules: Node resolves a junction to its real path, and its walk-up looks for
# directories literally named node_modules. The first layout
# (<EnvRoot>/web-node_modules-<key>/<package>) put packages beside a directory not named
# node_modules, so an importer of a hoisted sibling failed with ERR_MODULE_NOT_FOUND.
function Get-NodeModulesCacheRoot {
    param([Parameter(Mandatory)][string]$EnvRoot, [Parameter(Mandatory)][string]$Key)
    return (Join-Path $EnvRoot "web-$Key")
}

function Get-NodeModulesCacheTarget {
    param([Parameter(Mandatory)][string]$CacheRoot)
    return (Join-Path $CacheRoot 'node_modules')
}

# The first (broken) layout, kept only so an existing cache can be migrated in place.
function Get-LegacyNodeModulesCachePath {
    param([Parameter(Mandatory)][string]$EnvRoot, [Parameter(Mandatory)][string]$Key)
    return (Join-Path $EnvRoot "web-node_modules-$Key")
}

function Test-NodeModulesCache {
    param([Parameter(Mandatory)][string]$CacheRoot)
    $marker = Join-Path $CacheRoot '.check-pr-ready'
    $target = Get-NodeModulesCacheTarget -CacheRoot $CacheRoot
    return ((Test-Path -LiteralPath $marker -PathType Leaf) -and (Test-Path -LiteralPath $target -PathType Container))
}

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
        [Parameter(Mandatory)][scriptblock]$Install
    )
    $link = Join-Path $WebDir 'node_modules'
    if (Test-NodeModulesCache -CacheRoot $CacheRoot) {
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

    New-Item -ItemType Directory -Force -Path $CacheRoot | Out-Null
    Move-Item -LiteralPath $link -Destination (Get-NodeModulesCacheTarget -CacheRoot $CacheRoot)
    New-Item -ItemType File -Path (Join-Path $CacheRoot '.check-pr-ready') | Out-Null
    Connect-NodeModulesLink -WebDir $WebDir -CacheRoot $CacheRoot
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
