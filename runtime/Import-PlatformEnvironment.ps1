# Dot-source before invoking product commands. This changes only the current process.
param([switch]$TestDatabase)
$ErrorActionPreference = 'Stop'
foreach ($line in [IO.File]::ReadAllLines((Join-Path $PSScriptRoot 'platform.env'))) {
    if ($line -match '^([A-Z0-9_]+)=(.*)$') {
        [Environment]::SetEnvironmentVariable($Matches[1], $Matches[2], 'Process')
    }
}
if ($TestDatabase) { $env:PLATFORM_DATABASE_URL = $env:PLATFORM_TEST_DATABASE_URL }
