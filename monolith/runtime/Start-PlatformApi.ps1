param([int]$Port = 58000)
$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'Import-PlatformEnvironment.ps1')
# The web dev server can be on a fallback port (Windows excluded 53000), so allow the one mtos
# chose instead of pinning 53000.
$webPort = 53000
if ("$env:MTOS_WEB_PORT" -match '^\d+$') { $webPort = [int]$env:MTOS_WEB_PORT }
$env:PLATFORM_FRONTEND_ORIGINS = "http://127.0.0.1:$webPort,http://localhost:$webPort"
$env:PLATFORM_INSECURE_LOOPBACK_COOKIES = 'true'
Push-Location -LiteralPath (Join-Path $PSScriptRoot '../application')
try { & (Join-Path (Get-Location).Path '.venv/Scripts/python.exe') -m uvicorn mytutoros.app.platform_agent:create_app --factory --host 127.0.0.1 --port $Port; $code = $LASTEXITCODE }
finally { Pop-Location }
exit $code
