# Build a MyTutorOS desktop release: bump the version, stage the runtime, build the NSIS installer,
# check it against its manifest and write the checksums. Nothing is published unless -Publish is
# given; then only the installer (under its versioned name and the stable MyTutorOS-Setup.exe alias)
# and its manifest files are uploaded, to the releases repository.
#
# The tree must be committed first: a release is built from a commit, not from uncommitted work.
# -Publish also refuses a version that is not newer than the latest published release, because an
# installed app never updates to an older or repeated version.
#
#   pwsh desktop/scripts/release.ps1 -Version 0.0.2                 build and check, no upload
#   pwsh desktop/scripts/release.ps1 -Version 0.0.2 -SkipRuntime    reuse the staged runtime
#   pwsh desktop/scripts/release.ps1 -Version 0.0.2 -CheckStartup   also run the 5-run startup budget
#   pwsh desktop/scripts/release.ps1 -Version 0.0.2 -Publish        create the GitHub release
#
# Output: desktop/dist/release/<version>/ with the installer, its stable MyTutorOS-Setup.exe alias,
# latest.yml, its blockmap and SHA256SUMS.txt. The update client checks the installer's SHA-512
# from latest.yml before install.
param(
    [Parameter(Mandatory)][string]$Version,
    [switch]$SkipRuntime,
    [switch]$SkipWeb,
    [switch]$CheckStartup,
    [switch]$Publish,
    [string]$Repo = 'nguyenhoanhson797/my-tutor-os-releases'
)

$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest

. (Join-Path $PSScriptRoot 'release-lock.ps1')
. (Join-Path $PSScriptRoot 'staged-runtime-gate.ps1')

if ($Version -notmatch '^\d+\.\d+\.\d+$') { throw "Version must look like 0.0.2, got '$Version'." }
$desktop = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$repoRoot = (Resolve-Path (Join-Path $desktop '..')).Path
# Each version builds into its own folder. electron-builder deletes its output folder first, and a
# folder that another process still holds open (Windows keeps a handle on it) makes that fail.
$buildSubdir = "dist-$Version"
$buildDir = Join-Path $desktop $buildSubdir
$out = Join-Path $desktop "dist\release\$Version"
$installerName = "MyTutorOS-Setup-$Version.exe"

function Write-Step([string]$Text) { Write-Host "==> $Text" -ForegroundColor Cyan }

# 0. One build per tree. A marker left by a killed run stops the next run with its details
# instead of letting two builds rewrite package.json and dist-<version> at the same time.
Assert-NoReleaseLock -Desktop $desktop
$commit = (& git -C $repoRoot rev-parse HEAD 2>$null | Out-String).Trim()
if ($LASTEXITCODE -ne 0 -or -not $commit) {
    throw 'could not resolve HEAD: a release is built from a commit.'
}
New-ReleaseLock -Desktop $desktop -Version $Version -Commit $commit | Out-Null
try {
    # 0a. The installer must correspond to a commit. This script changes exactly one tracked file - the
    # version in package.json - so a change to that is expected; anything else means the build would
    # carry code that is not in git, and nobody could reproduce the release from its tag.
    $dirty = @(& git -C $repoRoot status --porcelain)
    if ($LASTEXITCODE -ne 0) { throw "git status failed ($LASTEXITCODE)" }
    $unexpected = @($dirty | Where-Object { $_ -and $_.Substring(3).Trim('"') -ne 'desktop/package.json' })
    if ($unexpected.Count) {
        throw ("The working tree has changes that are not committed:`n" +
            (($unexpected | ForEach-Object { "  $_" }) -join "`n") +
            "`nCommit or stash them first: a release is built from a commit.")
    }

    # 0b. Publishing: sign in and refuse a version the feed already has or that is older than it. An
    # installed app has allowDowngrade=false, so a stale or repeated version is published but never
    # taken; both checks run before the long build so a mistake costs a second, not an hour.
    if ($Publish) {
        Write-Step "checking the published release in $Repo"
        & gh auth status *> $null
        if ($LASTEXITCODE -ne 0) { throw 'gh is not signed in; run gh auth login first.' }
        $latestTag = (& gh release list --repo $Repo --limit 1 --json tagName --jq '.[0].tagName' 2>$null | Out-String).Trim()
        if ($latestTag) {
            $previous = [version]($latestTag -replace '^[vV]', '')
            if ([version]$Version -le $previous) {
                throw "Version $Version is not newer than the latest published release $latestTag. An installed app never updates to it; bump the version first."
            }
            Write-Host "    latest published: $latestTag"
        }
        else {
            Write-Host '    the feed has no published release yet'
        }
    }

    # 1. Version: change only the top-level "version" field of package.json, nothing else.
    Write-Step "version $Version"
    $pkgPath = Join-Path $desktop 'package.json'
    $pkgText = [IO.File]::ReadAllText($pkgPath)
    $updated = [regex]::Replace($pkgText, '(?m)^  "version": "[^"]*"', "  `"version`": `"$Version`"", 1)
    if ($updated -ne $pkgText) { [IO.File]::WriteAllText($pkgPath, $updated) }

    try {
        # 2. Runtime: Python, the monolith sources, PostgreSQL, mailpit and the web build.
        if (-not $SkipRuntime) {
            Write-Step 'staging the runtime (npm run prepare-runtime)'
            $prepare = @('run', 'prepare-runtime', '--')
            if ($SkipWeb) { $prepare += '--skip-web' }
            Push-Location $desktop
            try { & npm @prepare; if ($LASTEXITCODE -ne 0) { throw "prepare-runtime failed ($LASTEXITCODE)" } }
            finally { Pop-Location }
        }

        # 2b. Entry-module gate: the staged runtime must import every product entry module
        # listed in scripts/runtime-entry-modules.txt. Optional features import lazily
        # (course build, deepagents), so a lock that drops one ships green and fails only on
        # the owner's machine. A fresh build was already gated by prepare-runtime before it
        # wrote runtime.7z and deleted the staged trees; a reused extracted runtime
        # (-SkipRuntime) is gated here, and an archive-only runtime says the check is skipped.
        $runtimeRoot = if (-not $env:MYTUTOROS_RUNTIME_DIR) { Join-Path $desktop 'runtime' }
        elseif ([IO.Path]::IsPathRooted($env:MYTUTOROS_RUNTIME_DIR)) { $env:MYTUTOROS_RUNTIME_DIR }
        else { Join-Path $desktop $env:MYTUTOROS_RUNTIME_DIR }
        Invoke-StagedRuntimeGate -RuntimeRoot $runtimeRoot -Desktop $desktop `
            -Checker (Join-Path $PSScriptRoot 'check-runtime-modules.mjs')

        # 3. Installer: NSIS, unsigned, no publishing by electron-builder itself.
        # The local binary is called directly, not through `npm exec --`: npm 10.9.2 answers flags
        # meant for the package itself (its own --version printed 10.9.2 instead of 26.18.0) and
        # electron-builder then saw `nsis` and `never` as unknown arguments.
        Write-Step 'building the installer (electron-builder, unsigned, --publish never)'
        Push-Location $desktop
        try {
            & (Join-Path $desktop 'node_modules\.bin\electron-builder.cmd') --win nsis --publish never "--config.directories.output=$buildSubdir"
            if ($LASTEXITCODE -ne 0) { throw "electron-builder failed ($LASTEXITCODE)" }
        }
        finally { Pop-Location }

        $built = Join-Path $buildDir $installerName
        $latest = Join-Path $buildDir 'latest.yml'
        $blockmap = Join-Path $buildDir "$installerName.blockmap"
        foreach ($file in @($built, $latest, $blockmap)) {
            if (-not (Test-Path -LiteralPath $file)) { throw "expected build output is missing: $file" }
        }

        # 4. Check the manifest against the installer: version, file name and SHA-512.
        Write-Step 'checking latest.yml against the installer'
        $manifest = Get-Content -Raw -LiteralPath $latest
        if ($manifest -notmatch "(?m)^version:\s*$([regex]::Escape($Version))\s*$") { throw "latest.yml does not name version $Version" }
        if ($manifest -notmatch [regex]::Escape($installerName)) { throw "latest.yml does not name $installerName" }
        $sha512 = [Convert]::ToBase64String([System.Security.Cryptography.SHA512]::HashData([IO.File]::ReadAllBytes($built)))
        if ($manifest -notmatch [regex]::Escape($sha512)) { throw 'latest.yml sha512 does not match the installer' }

        # 4b. Startup budget on this machine. It is opt-in because it measures wall-clock time and
        # a busy build agent would make the gate flaky; the median is the gate, not one run.
        if ($CheckStartup) {
            Write-Step 'measuring the startup budget (5 warm launches)'
            $unpacked = Join-Path $buildDir 'win-unpacked\MyTutorOS.exe'
            if (-not (Test-Path -LiteralPath $unpacked)) { throw "the unpacked build is missing: $unpacked" }
            & pwsh -NoProfile -File (Join-Path $PSScriptRoot 'startup-budget.ps1') -App $unpacked -Runs 5
            if ($LASTEXITCODE -ne 0) { throw 'the startup budget failed; the installer is built but not released' }
        }

        # 5. Collect exactly the release files and write the SHA-256 list for people to compare.
        New-Item -ItemType Directory -Force -Path $out | Out-Null
        $release = @()
        foreach ($file in @($built, $latest, $blockmap)) {
            $target = Join-Path $out (Split-Path -Leaf $file)
            Copy-Item -LiteralPath $file -Destination $target -Force
            $release += $target
        }
        # The stable alias: releases/latest/download/MyTutorOS-Setup.exe always names the newest
        # installer, so a download link does not have to know the version. It is the same bytes as
        # the versioned file, and SHA256SUMS.txt lists both with the same hash.
        $aliasInstaller = Join-Path $out 'MyTutorOS-Setup.exe'
        Copy-Item -LiteralPath $built -Destination $aliasInstaller -Force
        $release += $aliasInstaller
        $sums = foreach ($file in $release) {
            $hash = (Get-FileHash -Algorithm SHA256 -LiteralPath $file).Hash.ToLowerInvariant()
            "$hash  $(Split-Path -Leaf $file)"
        }
        Set-Content -LiteralPath (Join-Path $out 'SHA256SUMS.txt') -Value $sums -Encoding ascii
        $release += (Join-Path $out 'SHA256SUMS.txt')

        $sizeMb = [math]::Round((Get-Item -LiteralPath $built).Length / 1MB, 1)
        Write-Host "    installer: $installerName ($sizeMb MB)"
        Write-Host "    release folder: $out"
    }
    catch {
        # A failed build must not leave the package claiming a version that was never released.
        [IO.File]::WriteAllText($pkgPath, $pkgText)
        throw
    }

    # 6. Publish only when asked. Uploads the installer and its stable alias, latest.yml, the
    # blockmap and SHA256SUMS.txt.
    if (-not $Publish) {
        Write-Host ''
        Write-Host 'Not published. Re-run with -Publish to create the GitHub release.' -ForegroundColor Yellow
        return
    }
    Write-Step "publishing v$Version to $Repo"
    & gh auth status *> $null
    if ($LASTEXITCODE -ne 0) { throw 'gh is not signed in; run gh auth login first.' }
    $notes = @(
        "MyTutorOS $Version (Windows, x64). Unsigned: Windows SmartScreen may warn on first run.",
        'Verify the installer with SHA256SUMS.txt. The app also checks its SHA-512 from latest.yml.'
    ) -join "`n"
    & gh release create "v$Version" @release --repo $Repo --title "MyTutorOS $Version" --notes $notes
    if ($LASTEXITCODE -ne 0) { throw "gh release create failed ($LASTEXITCODE)" }
    Write-Host "published v$Version to $Repo" -ForegroundColor Green
}
finally {
    # One cleanup path: on success, on failure and on return. Only a killed process leaves the
    # marker behind, and that is the signal the next run reports instead of building twice.
    Remove-ReleaseLock -Desktop $desktop
}
