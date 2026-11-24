# Platform worker WITH the agent gateway (see Run-PlatformWorker.py). Normally started by mtos.ps1.
$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'Import-PlatformEnvironment.ps1')
$app = (Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '../application')).Path
$env:PYTHONPATH = $app
Push-Location -LiteralPath $app
try {
    # Absolute paths keep this repo's worker identifiable by command line (mtos.ps1 stop).
    & (Join-Path $app '.venv/Scripts/python.exe') (Join-Path $PSScriptRoot 'Run-PlatformWorker.py')
    $code = $LASTEXITCODE
}
finally { Pop-Location }
exit $code
