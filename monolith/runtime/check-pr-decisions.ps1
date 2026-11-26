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

# True when the path is documentation: the docs tree or a Markdown file anywhere.
function Test-DocsPath {
    param([Parameter(Mandatory)][string]$Path)
    $p = $Path.Replace('\', '/')
    if ($p.StartsWith('docs/', [StringComparison]::OrdinalIgnoreCase)) { return $true }
    return $p.EndsWith('.md', [StringComparison]::OrdinalIgnoreCase)
}

# One of web, docs, backend. Anything that is neither web nor docs is backend.
function Get-PathArea {
    param([Parameter(Mandatory)][string]$Path)
    if ([string]::IsNullOrWhiteSpace($Path)) { return $null }
    $p = $Path.Trim()
    if (Test-WebPath -Path $p) { return 'web' }
    if (Test-DocsPath -Path $p) { return 'docs' }
    return 'backend'
}

# Decides the two halves from the paths a PR changes against its base.
#
#   web steps run when any path is web/desktop/lockfile;
#   backend steps run when any path is neither web nor docs (so a web-only or docs-only diff
#   skips them). An empty diff (or -ForceAll) runs everything, because the gate must not go
#   green merely because the base could not be read.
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
            DocsCount     = 0
            RunWeb        = $true
            RunBackend    = $true
            WebReason     = 'no diff against the base; every step runs'
            BackendReason = 'no diff against the base; every step runs'
        }
    }

    $web = [System.Collections.Generic.List[string]]::new()
    $backend = [System.Collections.Generic.List[string]]::new()
    $docs = [System.Collections.Generic.List[string]]::new()
    foreach ($path in $paths) {
        $area = Get-PathArea -Path $path
        if ($area -eq 'web') { $web.Add($path) }
        elseif ($area -eq 'docs') { $docs.Add($path) }
        else { $backend.Add($path) }
    }

    $runWeb = $web.Count -gt 0
    $runBackend = $backend.Count -gt 0
    return [pscustomobject]@{
        ChangedCount  = $paths.Count
        WebCount      = $web.Count
        BackendCount  = $backend.Count
        DocsCount     = $docs.Count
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

function Get-NodeModulesCachePath {
    param([Parameter(Mandatory)][string]$EnvRoot, [Parameter(Mandatory)][string]$Key)
    return (Join-Path $EnvRoot "web-node_modules-$Key")
}

function Test-NodeModulesCache {
    param([Parameter(Mandatory)][string]$CacheDir)
    return (Test-Path -LiteralPath (Join-Path $CacheDir '.check-pr-ready') -PathType Leaf)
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

# Installs node_modules into CacheDir once per lockfile key and links it into WebDir on every
# run. Returns:
#   cached        the cache was ready; Install was not called
#   installed     Install ran, its node_modules was moved into the cache and linked back
#   failed        Install returned a non-zero exit code
#   no-node-modules  Install succeeded but produced no node_modules
# On a miss, Install writes node_modules under WebDir exactly as before; the move into CacheDir
# is a rename when both live on one volume (they do: both under D:/temp).
function Enable-NodeModulesCache {
    [CmdletBinding()]
    param(
        [Parameter(Mandatory)][string]$WebDir,
        [Parameter(Mandatory)][string]$CacheDir,
        [Parameter(Mandatory)][scriptblock]$Install
    )
    $target = Join-Path $WebDir 'node_modules'
    if (Test-NodeModulesCache -CacheDir $CacheDir) {
        if (-not (Remove-DirectoryLink -Path $target) -and (Test-Path -LiteralPath $target)) {
            Remove-Item -LiteralPath $target -Recurse -Force
        }
        New-Item -ItemType Junction -Path $target -Target $CacheDir | Out-Null
        return 'cached'
    }

    if (Test-Path -LiteralPath $CacheDir) {
        # No ready marker: an earlier run was interrupted. The directory is ours, so replace it.
        Remove-Item -LiteralPath $CacheDir -Recurse -Force
    }
    # A junction from a previous run must not be mistaken for the install output.
    [void](Remove-DirectoryLink -Path $target)
    $code = & $Install
    if ($null -ne $code -and [int]$code -ne 0) { return 'failed' }
    if (-not (Test-Path -LiteralPath $target)) { return 'no-node-modules' }

    Move-Item -LiteralPath $target -Destination $CacheDir
    New-Item -ItemType Junction -Path $target -Target $CacheDir | Out-Null
    New-Item -ItemType File -Path (Join-Path $CacheDir '.check-pr-ready') | Out-Null
    return 'installed'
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
