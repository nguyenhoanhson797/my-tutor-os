# Dot-source before invoking product commands. This changes only the current process.
param([switch]$TestDatabase)
$ErrorActionPreference = 'Stop'
foreach ($line in [IO.File]::ReadAllLines((Join-Path $PSScriptRoot 'platform.env'))) {
    if ($line -match '^([A-Z0-9_]+)=(.*)$') {
        $name = $Matches[1]
        $value = $Matches[2]
        # One matching pair of quotes around a value is the dotenv form. This loader does not
        # strip them, so a quoted URL or key reaches the process with the quote characters in it,
        # and fails later without an error at start-up. Strip the pair, and say so by name only.
        if ($value.Length -ge 2 -and ($value[0] -eq '"' -or $value[0] -eq "'") -and $value[-1] -eq $value[0]) {
            $value = $value.Substring(1, $value.Length - 2)
            Write-Warning "platform.env: quotes around $name were removed; write the value without them."
        }
        [Environment]::SetEnvironmentVariable($name, $value, 'Process')
    }
}
if ($TestDatabase) { $env:PLATFORM_DATABASE_URL = $env:PLATFORM_TEST_DATABASE_URL }
