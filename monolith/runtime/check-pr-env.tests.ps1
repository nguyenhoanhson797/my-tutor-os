#!/usr/bin/env pwsh
<#
.SYNOPSIS
Regression test for web/desktop step environment scrubbing (audit #93, K22).

.DESCRIPTION
Backend steps build their environment with Get-BackendEnvironment, which clears
PLATFORM_/MYTUTOROS_/LANGFUSE_/TEST_DATABASE_URL. The web steps set only
CI/NEXT_TELEMETRY_DISABLED and the desktop steps set nothing, and Invoke-Step
only overrides listed keys - so the operator's full inherited environment
(gh/cloud/npm tokens, API keys) stayed visible to PR web `npm ci` and JS tests
running on this host. The fix builds web/desktop step environments from an
allowlist (Get-AllowlistedStepEnvironment): every inherited variable not named
in the allowlist is cleared ($null) before the step runs.

This test does not dot-source check-pr.ps1 (running it runs a whole gate). It
reads the file's syntax tree and loads only the two environment builders, the
same pattern as check-pr-vitest.tests.ps1. It then plants sentinel secrets in
this process, applies the built table the way Invoke-Step does, and dumps a
child pwsh's environment: no sentinel may survive, while PATH/TEMP/CI/telemetry
must. No Node, no web tree, no gate, no network.

    pwsh monolith/runtime/check-pr-env.tests.ps1

Exit code 0 when every check passes, 1 otherwise.
#>
[CmdletBinding()]
param()

$ErrorActionPreference = 'Stop'

$checkPrPath = Join-Path $PSScriptRoot 'check-pr.ps1'
$parseTokens = $null
$parseErrors = $null
$checkPrAst = [System.Management.Automation.Language.Parser]::ParseFile($checkPrPath, [ref]$parseTokens, [ref]$parseErrors)
if ($parseErrors.Count -gt 0) {
    Write-Host "FAIL check-pr.ps1 does not parse: $($parseErrors[0].Message)" -ForegroundColor Red
    exit 1
}
$neededFunctions = @('Get-AllowlistedStepEnvironment', 'Get-BackendEnvironment')
$loadedFunctions = @()
foreach ($node in $checkPrAst.FindAll({ param($candidate) $candidate -is [System.Management.Automation.Language.FunctionDefinitionAst] }, $true)) {
    if ($neededFunctions -contains $node.Name) {
        . ([scriptblock]::Create($node.Extent.Text))
        $loadedFunctions += $node.Name
    }
}
$notFound = @($neededFunctions | Where-Object { $loadedFunctions -notcontains $_ })
if ($notFound.Count -gt 0) {
    Write-Host "FAIL check-pr.ps1 no longer defines: $($notFound -join ', ')" -ForegroundColor Red
    exit 1
}

$script:Checks = 0
$script:Failed = 0

function Check([string]$Name, [bool]$Condition) {
    $script:Checks++
    if ($Condition) { Write-Host "ok   $Name" }
    else { $script:Failed++; Write-Host "FAIL $Name" -ForegroundColor Red }
}

function Check-Equal([string]$Name, $Expected, $Actual) {
    $script:Checks++
    if ("$Expected" -ceq "$Actual") { Write-Host "ok   $Name" }
    else {
        $script:Failed++
        Write-Host "FAIL $Name`: expected [$Expected], got [$Actual]" -ForegroundColor Red
    }
}

# Plant sentinel secrets across the shapes a launching shell can carry.
$sentinels = [ordered]@{
    GH_TOKEN                     = 'sentinel-gh'
    GITHUB_TOKEN                 = 'sentinel-github'
    AWS_SECRET_ACCESS_KEY        = 'sentinel-aws'
    AWS_SESSION_TOKEN            = 'sentinel-aws-session'
    NPM_TOKEN                    = 'sentinel-npm'
    OPENAI_API_KEY               = 'sentinel-openai'
    SENTINEL_API_KEY             = 'sentinel-api'
    PLATFORM_SECRET_SENTINEL     = 'sentinel-platform'
    MYTUTOROS_SECRET_SENTINEL    = 'sentinel-mytutoros'
    LANGFUSE_SECRET_KEY          = 'sentinel-langfuse'
    TEST_DATABASE_URL            = 'sentinel-db-url'
    SOME_RANDOM_CREDENTIAL       = 'sentinel-random'
}
$savedSentinels = @{}
foreach ($key in $sentinels.Keys) {
    $savedSentinels[$key] = [Environment]::GetEnvironmentVariable($key, 'Process')
    [Environment]::SetEnvironmentVariable($key, $sentinels[$key], 'Process')
}
# Tooling variables the allowlist must keep, planted with known values.
[Environment]::SetEnvironmentVariable('MTOS_TEST_TEMP_SENTINEL', 'keep-me-out', 'Process')
$savedTempSentinel = 'keep-me-out'

function Get-ChildEnvironment([hashtable]$Table) {
    # Mirrors Invoke-Step's apply/restore exactly: $null deletes (Remove-Item),
    # because a PowerShell $null passed to SetEnvironmentVariable becomes ''.
    $saved = @{}
    foreach ($key in $Table.Keys) {
        $saved[$key] = [Environment]::GetEnvironmentVariable($key, 'Process')
        if ($null -eq $Table[$key]) { Remove-Item -LiteralPath "Env:$key" -ErrorAction SilentlyContinue }
        else { [Environment]::SetEnvironmentVariable($key, $Table[$key], 'Process') }
    }
    try {
        $pwsh = (Get-Process -Id $PID).Path
        $json = & $pwsh -NoProfile -Command '[Environment]::GetEnvironmentVariables("Process") | ConvertTo-Json -Compress'
        if ($LASTEXITCODE -ne 0) { throw "child env dump exited $LASTEXITCODE" }
        return ($json | ConvertFrom-Json -AsHashtable)
    }
    finally {
        foreach ($key in $saved.Keys) {
            if ($null -eq $saved[$key]) { Remove-Item -LiteralPath "Env:$key" -ErrorAction SilentlyContinue }
            else { [Environment]::SetEnvironmentVariable($key, $saved[$key], 'Process') }
        }
    }
}

function Get-EnvValue([hashtable]$EnvTable, [string]$Name) {
    foreach ($key in $EnvTable.Keys) {
        if ($key -ieq $Name) { return $EnvTable[$key] }
    }
    return $null
}

try {
    $webTable = Get-AllowlistedStepEnvironment -Explicit @{ CI = 'true'; NEXT_TELEMETRY_DISABLED = '1' }
    $child = Get-ChildEnvironment -Table $webTable

    foreach ($key in $sentinels.Keys) {
        Check "web step env clears sentinel $key" (-not $child.Contains($key))
    }
    Check 'web step env clears an arbitrary non-allowlisted variable' (-not $child.Contains('MTOS_TEST_TEMP_SENTINEL'))
    Check 'web step env keeps PATH' (-not [string]::IsNullOrEmpty("$(Get-EnvValue $child 'PATH')"))
    Check 'web step env keeps TEMP or TMP' ((-not [string]::IsNullOrEmpty("$($child['TEMP'])")) -or (-not [string]::IsNullOrEmpty("$($child['TMP'])")))
    Check-Equal 'web step env sets CI' 'true' $child['CI']
    Check-Equal 'web step env sets NEXT_TELEMETRY_DISABLED' '1' $child['NEXT_TELEMETRY_DISABLED']

    # Desktop-prepare style: explicit step variables survive on top of the allowlist.
    $desktopTable = Get-AllowlistedStepEnvironment -Explicit @{ CI = 'true'; MYTUTOROS_RUNTIME_DIR = 'sentinel-runtime-dir' }
    $desktopChild = Get-ChildEnvironment -Table $desktopTable
    Check-Equal 'desktop step env keeps its explicit MYTUTOROS_RUNTIME_DIR' 'sentinel-runtime-dir' $desktopChild['MYTUTOROS_RUNTIME_DIR']
    Check 'desktop step env clears sentinel GH_TOKEN' (-not $desktopChild.Contains('GH_TOKEN'))
    Check 'desktop step env clears sentinel TEST_DATABASE_URL' (-not $desktopChild.Contains('TEST_DATABASE_URL'))

    # Backend behaviour is preserved: blocklist clears + explicit CI block.
    $backendTable = Get-BackendEnvironment -App $PSScriptRoot -StateDir $env:TEMP
    Check 'backend env still clears PLATFORM_* inherited values' ($backendTable.ContainsKey('PLATFORM_SECRET_SENTINEL') -and $null -eq $backendTable['PLATFORM_SECRET_SENTINEL'])
    Check 'backend env still clears MYTUTOROS_* inherited values' ($backendTable.ContainsKey('MYTUTOROS_SECRET_SENTINEL') -and $null -eq $backendTable['MYTUTOROS_SECRET_SENTINEL'])
    Check 'backend env still clears LANGFUSE_* inherited values' ($backendTable.ContainsKey('LANGFUSE_SECRET_KEY') -and $null -eq $backendTable['LANGFUSE_SECRET_KEY'])
    Check 'backend env still clears TEST_DATABASE_URL' ($backendTable.ContainsKey('TEST_DATABASE_URL') -and $null -eq $backendTable['TEST_DATABASE_URL'])
    Check-Equal 'backend env still sets CI' 'true' $backendTable['CI']
}
finally {
    foreach ($key in $sentinels.Keys) { [Environment]::SetEnvironmentVariable($key, $savedSentinels[$key], 'Process') }
    [Environment]::SetEnvironmentVariable('MTOS_TEST_TEMP_SENTINEL', $null, 'Process')
}

Write-Host ''
if ($script:Failed -gt 0) {
    Write-Host "$($script:Failed) of $($script:Checks) checks FAILED" -ForegroundColor Red
    exit 1
}
Write-Host "all $($script:Checks) checks passed"
exit 0
