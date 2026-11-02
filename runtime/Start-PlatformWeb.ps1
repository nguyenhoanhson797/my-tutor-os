param([int]$Port = 53000, [int]$ApiPort = 58000)
$ErrorActionPreference = 'Stop'
# Reuse upstream same-origin /api/* proxy; product backend owns authorization.
$env:DEEPTUTOR_API_BASE_URL = "http://127.0.0.1:$ApiPort"
$env:DEEPTUTOR_AUTH_ENABLED = 'false'
$env:NEXT_PUBLIC_AUTH_ENABLED = 'false'
$env:DEEPTUTOR_NEXT_DIST_DIR = '.next-platform-dev'
& (Join-Path $PSScriptRoot 'Invoke-Npm.ps1') -NpmArguments @('run', 'dev', '--', '--hostname', '127.0.0.1', '--port', "$Port")
exit $LASTEXITCODE
