param([Parameter(ValueFromRemainingArguments = $true)] [string[]]$ComposeArguments)
$ErrorActionPreference = 'Stop'
if (!(Test-Path -LiteralPath (Join-Path $PSScriptRoot '.env'))) { throw 'Run Initialize-LocalEnvironment.ps1 first.' }
& docker compose --env-file (Join-Path $PSScriptRoot '.env') -f (Join-Path $PSScriptRoot 'compose.yaml') @ComposeArguments
exit $LASTEXITCODE
