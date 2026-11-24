# Build a MyTutorOS desktop release: bump the version, stage the runtime, build the NSIS installer,
# check it against its manifest and write the checksums. Nothing is published unless -Publish is
# given; then only the installer and its manifest files are uploaded, to the releases repository.
#
#   pwsh desktop/scripts/release.ps1 -Version 0.0.2                 build and check, no upload
#   pwsh desktop/scripts/release.ps1 -Version 0.0.2 -SkipRuntime    reuse the staged runtime
#   pwsh desktop/scripts/release.ps1 -Version 0.0.2 -Publish        create the GitHub release
#
# Output: desktop/dist/release/<version>/ with the installer, latest.yml, its blockmap and
# SHA256SUMS.txt. The update client checks the installer's SHA-512 from latest.yml before install.
param(
    [Parameter(Mandatory)][string]$Version,
    [switch]$SkipRuntime,
    [switch]$SkipWeb,
    [switch]$Publish,
    [string]$Repo = 'nguyenhoanhson797/my-tutor-os-releases'
)

$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest

if ($Version -notmatch '^\d+\.\d+\.\d+$') { throw "Version must look like 0.0.2, got '$Version'." }
$desktop = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
# Each version builds into its own folder. electron-builder deletes its output folder first, and a
# folder that another process still holds open (Windows keeps a handle on it) makes that fail.
$buildSubdir = "dist-$Version"
$buildDir = Join-Path $desktop $buildSubdir
$out = Join-Path $desktop "dist\release\$Version"
$installerName = "MyTutorOS-Setup-$Version.exe"

function Write-Step([string]$Text) { Write-Host "==> $Text" -ForegroundColor Cyan }

# 1. Version: change only the top-level "version" field of package.json, nothing else.
Write-Step "version $Version"
$pkgPath = Join-Path $desktop 'package.json'
$pkgText = [IO.File]::ReadAllText($pkgPath)
$updated = [regex]::Replace($pkgText, '(?m)^  "version": "[^"]*"', "  `"version`": `"$Version`"", 1)
if ($updated -ne $pkgText) { [IO.File]::WriteAllText($pkgPath, $updated) }

# 2. Runtime: Python, the monolith sources, PostgreSQL, mailpit and the web build.
if (-not $SkipRuntime) {
    Write-Step 'staging the runtime (npm run prepare-runtime)'
    $prepare = @('run', 'prepare-runtime', '--')
    if ($SkipWeb) { $prepare += '--skip-web' }
    Push-Location $desktop
    try { & npm @prepare; if ($LASTEXITCODE -ne 0) { throw "prepare-runtime failed ($LASTEXITCODE)" } }
    finally { Pop-Location }
}

# 3. Installer: NSIS, unsigned, no publishing by electron-builder itself.
Write-Step 'building the installer (electron-builder, unsigned, --publish never)'
Push-Location $desktop
try {
    & npm exec -- electron-builder --win nsis --publish never "--config.directories.output=$buildSubdir"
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

# 5. Collect exactly the release files and write the SHA-256 list for people to compare.
New-Item -ItemType Directory -Force -Path $out | Out-Null
$release = @()
foreach ($file in @($built, $latest, $blockmap)) {
    $target = Join-Path $out (Split-Path -Leaf $file)
    Copy-Item -LiteralPath $file -Destination $target -Force
    $release += $target
}
$sums = foreach ($file in $release) {
    $hash = (Get-FileHash -Algorithm SHA256 -LiteralPath $file).Hash.ToLowerInvariant()
    "$hash  $(Split-Path -Leaf $file)"
}
Set-Content -LiteralPath (Join-Path $out 'SHA256SUMS.txt') -Value $sums -Encoding ascii
$release += (Join-Path $out 'SHA256SUMS.txt')

$sizeMb = [math]::Round((Get-Item -LiteralPath $built).Length / 1MB, 1)
Write-Host "    installer: $installerName ($sizeMb MB)"
Write-Host "    release folder: $out"

# 6. Publish only when asked. Uploads the installer, latest.yml, the blockmap and SHA256SUMS.txt.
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
