# Lock marker for desktop/scripts/release.ps1.
#
# A release build runs from a worktree that no agent lives in, so "is something building here?"
# cannot be answered by asking which agents are open. One file in the tree answers it: it names
# the pid, the start time, the version and the commit, and every session can read it.
#
# A killed run leaves .release.lock behind on purpose. That is the signal that the tree needs
# cleaning before a retry, so there is no stale-lock reaper here that would hide it.
#
# Imported by release.ps1 and by tests/release-lock.tests.ps1; it never builds anything itself.

$script:ReleaseLockName = '.release.lock'

function Get-ReleaseLockPath {
    param([Parameter(Mandatory)][string]$Desktop)
    return (Join-Path $Desktop $script:ReleaseLockName)
}

function New-ReleaseLock {
    # Write the marker for a build this process is about to run. Returns the path.
    param(
        [Parameter(Mandatory)][string]$Desktop,
        [Parameter(Mandatory)][string]$Version,
        [Parameter(Mandatory)][string]$Commit
    )
    $path = Get-ReleaseLockPath -Desktop $Desktop
    $lock = [ordered]@{
        pid        = $PID
        started_at = [DateTimeOffset]::Now.ToString('o')
        version    = $Version
        commit     = $Commit
    }
    [IO.File]::WriteAllText($path, (($lock | ConvertTo-Json) + "`n"), [Text.UTF8Encoding]::new($false))
    return $path
}

function Read-ReleaseLock {
    # The marker as an object, or $null when there is none. Throws when it exists but is broken.
    param([Parameter(Mandatory)][string]$Desktop)
    $path = Get-ReleaseLockPath -Desktop $Desktop
    if (-not (Test-Path -LiteralPath $path)) { return $null }
    try {
        return (Get-Content -Raw -LiteralPath $path | ConvertFrom-Json)
    }
    catch {
        throw ("$path exists but cannot be read as JSON. " +
            "Confirm nothing is building and remove that file before retrying.")
    }
}

function Test-ReleaseLockProcessAlive {
    param([Parameter(Mandatory)][int]$ProcessId)
    if ($ProcessId -le 0) { return $false }
    return [bool](Get-Process -Id $ProcessId -ErrorAction SilentlyContinue)
}

function Assert-NoReleaseLock {
    # Refuse to start when the tree already carries a marker, naming what it says.
    #
    # A live pid is a build that is still running; a dead pid is a build that was killed and left
    # the marker as the only evidence. Both refuse: one means wait, the other means clean the tree.
    param([Parameter(Mandatory)][string]$Desktop)
    $path = Get-ReleaseLockPath -Desktop $Desktop
    $lock = Read-ReleaseLock -Desktop $Desktop
    if ($null -eq $lock) { return }

    $owner = 0
    $hasPid = $null -ne $lock.pid -and [int]::TryParse([string]$lock.pid, [ref]$owner)
    if (-not $hasPid -or -not $lock.started_at -or -not $lock.version -or -not $lock.commit) {
        throw ("$path exists but does not name the pid, start time, version and commit of a build. " +
            "Confirm nothing is building and remove that file before retrying.")
    }
    $details = "version $($lock.version), commit $($lock.commit), started $($lock.started_at)"

    if (Test-ReleaseLockProcessAlive -ProcessId $owner) {
        throw ("A release build is already running from this tree (pid $owner, $details). " +
            "Wait for pid $owner to finish. If you are certain it is not a release build, remove " +
            "$path yourself.")
    }
    throw ("A previous release build did not finish (pid $owner is no longer running, $details). " +
        "$path is left behind on purpose as the signal that this tree needs cleaning: confirm " +
        "nothing is building, remove that file, then retry.")
}

function Remove-ReleaseLock {
    # Remove the marker. Safe to call when there is none, so the cleanup path needs no guard.
    param([Parameter(Mandatory)][string]$Desktop)
    $path = Get-ReleaseLockPath -Desktop $Desktop
    if (Test-Path -LiteralPath $path) {
        Remove-Item -LiteralPath $path -Force
    }
}


