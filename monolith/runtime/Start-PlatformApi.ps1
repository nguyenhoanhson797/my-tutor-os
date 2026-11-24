param([int]$Port = 58000)
$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'Import-PlatformEnvironment.ps1')
$env:PLATFORM_FRONTEND_ORIGINS = 'http://127.0.0.1:53000,http://localhost:53000'
$env:PLATFORM_INSECURE_LOOPBACK_COOKIES = 'true'
Push-Location -LiteralPath (Join-Path $PSScriptRoot '../application')
try { & (Join-Path (Get-Location).Path '.venv/Scripts/python.exe') -m uvicorn mytutoros.app.platform_agent:create_app --factory --host 127.0.0.1 --port $Port; $code = $LASTEXITCODE }
finally { Pop-Location }
exit $code
