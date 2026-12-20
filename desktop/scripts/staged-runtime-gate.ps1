# Entry-module gate for step 2b of desktop/scripts/release.ps1.
#
# prepare-runtime gates the loose runtime tree (python.exe imports every module in
# runtime-entry-modules.txt), then stageArchive writes runtime.7z and deletes the staged folders.
# So a fresh full build has no loose python tree left when release.ps1 reaches step 2b:
#   - a staged python tree (a reused extracted runtime, -SkipRuntime) is gated here;
#   - an archive-only runtime is accepted: prepare-runtime gated it before archiving, and the
#     step says so instead of failing or pretending it ran;
#   - a runtime with neither is refused, so a missing runtime cannot pass silently.
#
# Imported by release.ps1 and exercised directly by tests/runtime-modules.test.js; it never
# builds anything itself.

function Invoke-StagedRuntimeGate {
    param(
        [Parameter(Mandatory)][string]$RuntimeRoot,
        [Parameter(Mandatory)][string]$Desktop,
        [Parameter(Mandatory)][string]$Checker
    )
    $stagedPython = Join-Path $RuntimeRoot 'python\python.exe'
    $stagedArchive = Join-Path $RuntimeRoot 'runtime.7z'
    if (Test-Path -LiteralPath $stagedPython) {
        Write-Host '==> checking the staged runtime imports the product entry modules' -ForegroundColor Cyan
        Push-Location $Desktop
        try {
            & node $Checker $RuntimeRoot
            if ($LASTEXITCODE -ne 0) {
                throw 'the staged runtime cannot import a product entry module (see the check above); the release is blocked'
            }
        }
        finally { Pop-Location }
        return
    }
    if (Test-Path -LiteralPath $stagedArchive) {
        Write-Host '==> staged runtime entry-module check skipped' -ForegroundColor Cyan
        Write-Host '    runtime.7z is already staged and there is no loose python tree: prepare-runtime gated the entry modules before archiving, so the check is skipped'
        return
    }
    throw "the staged runtime is missing: neither $stagedPython nor $stagedArchive exists. Run prepare-runtime first."
}
