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
else {
    # mtos chooses the host ports. When Windows excluded the configured one, the fallback is passed
    # as MTOS_DATABASE_PORT / MTOS_REDIS_PORT, so the URL the owner wrote in platform.env keeps
    # working without editing that file. Only the port changes; credentials stay as they are.
    function Set-UrlPort([string]$Url, [string]$Port) {
        if (-not $Url) { return $Url }
        # The path is optional: an object-store endpoint such as http://127.0.0.1:59300 has none,
        # while a database URL always ends in /database. Only the port changes.
        [regex]::Replace($Url, '^(?<head>[^:]+://(?:[^/]*@)?[^/:]+:)\d+(?<tail>(?:/.*)?)$', '${head}' + $Port + '${tail}')
    }
    if ($env:MTOS_DATABASE_PORT) { $env:PLATFORM_DATABASE_URL = Set-UrlPort $env:PLATFORM_DATABASE_URL $env:MTOS_DATABASE_PORT }
    if ($env:MTOS_REDIS_PORT) { $env:PLATFORM_REDIS_URL = Set-UrlPort $env:PLATFORM_REDIS_URL $env:MTOS_REDIS_PORT }
    # Same rule for the local object store: mtos may have moved MinIO off an excluded port.
    if ($env:MTOS_S3_PORT) { $env:PLATFORM_S3_ENDPOINT_URL = Set-UrlPort $env:PLATFORM_S3_ENDPOINT_URL $env:MTOS_S3_PORT }
}
