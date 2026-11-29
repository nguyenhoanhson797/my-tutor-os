#requires -Version 7.0
<#
.SYNOPSIS
Exit-code checks for mtos.ps1 start, without Docker, a database or a real stack.

.DESCRIPTION
mtos.ps1 used to print a failed step and then reach a normal exit, so `start` exited 0 with
the product down. These checks load the shipped start pipeline out of mtos.ps1's syntax tree
(the file's main body, which resolves ports and starts the stack, never executes) and drive
it in a child pwsh:

  * a forced migration failure (the real migration step with a stub python that exits 7)
    must exit 1 and name "database migrations" on the last line;
  * an API step that reports failure must exit 1 and name "API", with the worker skipped;
  * a web step that reports failure must exit 1 and name "web";
  * a successful pipeline (the real migration step with a stub python that exits 0, the
    other steps faked) must still exit 0;
  * status reports the resolved port for every container-backed service (Postgres, Redis,
    Mailpit, MinIO), even when the loose port variables are stale.

The migration step and Show-Status are the real shipped functions; only the interpreter and
the port checks are stubs. No Docker, no Postgres, no web tree and no network. Run it from anywhere:

    pwsh -NoProfile -Command "Import-Module Pester -Force; Invoke-Pester -Path monolith/runtime/mtos.tests.ps1"
#>
$ErrorActionPreference = 'Stop'

$mtosPath = Join-Path $PSScriptRoot 'mtos.ps1'

# Load only the functions the checks drive: the shipped source is what runs, but mtos.ps1's
# top-level body is never executed.
$parseTokens = $null
$parseErrors = $null
$mtosAst = [System.Management.Automation.Language.Parser]::ParseFile($mtosPath, [ref]$parseTokens, [ref]$parseErrors)
if ($parseErrors.Count -gt 0) { throw "mtos.ps1 does not parse: $($parseErrors[0].Message)" }

$neededFunctions = @('Invoke-MtosStart', 'Invoke-MtosMigrate', 'Stop-MtosFailure')
$functionText = @{}
$statusFunction = $null
foreach ($node in $mtosAst.FindAll({ param($candidate) $candidate -is [System.Management.Automation.Language.FunctionDefinitionAst] }, $true)) {
    if ($neededFunctions -contains $node.Name) { $functionText[$node.Name] = $node.Extent.Text }
    if ($node.Name -eq 'Show-Status') { $statusFunction = $node.Extent.Text }
}
$missingFunctions = @($neededFunctions | Where-Object { -not $functionText.ContainsKey($_) })
if ($missingFunctions.Count -gt 0) { throw "mtos.ps1 no longer defines: $($missingFunctions -join ', ')" }
if (-not $statusFunction) { throw 'mtos.ps1 no longer defines: Show-Status' }
$functions = ($neededFunctions | ForEach-Object { $functionText[$_] }) -join "`n`n"

$driverTemplate = @'
param([string]$Scenario)
$ErrorActionPreference = 'Stop'
function Show-Status { }

##FUNCTIONS##

$root = Split-Path -Parent $PSCommandPath
$app = Join-Path $root 'application'
$rt = Join-Path $root 'runtime'
New-Item -ItemType Directory -Force -Path $app, $rt | Out-Null
Set-Content -LiteralPath (Join-Path $rt 'Import-PlatformEnvironment.ps1') -Value '# stub: the migration step only dot-sources this' -NoNewline
$logs = Join-Path $root 'logs'
$api = 1
$web = 2

function New-FakePython([int]$Code) {
    $path = Join-Path $root "fake-python-$Code.cmd"
    Set-Content -LiteralPath $path -Value "@exit /b $Code" -NoNewline
    $path
}

switch ($Scenario) {
    'migration-failure' {
        $python = New-FakePython 7
        Invoke-MtosStart -Steps ([ordered]@{ migrations = { Invoke-MtosMigrate } })
    }
    'api-failure' {
        Invoke-MtosStart -Steps ([ordered]@{
            docker     = { $true }
            compose    = { $true }
            migrations = { $true }
            api        = { $false }
            worker     = { $true }
            web        = { $true }
        })
    }
    'web-failure' {
        Invoke-MtosStart -Steps ([ordered]@{
            docker     = { $true }
            compose    = { $true }
            migrations = { $true }
            api        = { $true }
            worker     = { $true }
            web        = { $false }
        })
    }
    'success' {
        $python = New-FakePython 0
        Invoke-MtosStart -Steps ([ordered]@{
            docker     = { $true }
            compose    = { $true }
            migrations = { Invoke-MtosMigrate }
            api        = { $true }
            worker     = { $true }
            web        = { $true }
        })
    }
    'status' {
        # The loose port variables are deliberately stale. Show-Status must report the resolved
        # map (the same one Save-PortState writes and compose uses), not these values.
        $web = 53000
        $api = 58000
        $pg = 3
        $redis = 4
        $mail = 5
        $minio = 59300
        $minioConsole = 59301
        $logs = Join-Path $root 'logs'
        $rt = Join-Path $root 'runtime'
        $requiredEnv = @('PLATFORM_AGENT_ENABLED')
        $optionalEnv = @()
        $script:configuredPorts = [ordered]@{ pg = 55432; redis = 56379; mail = 58025; mailSmtp = 51025; api = 58000; web = 53000; minio = 59300; minioConsole = 59301 }
        $script:portChoices = [ordered]@{
            pg           = [pscustomobject]@{ Key = 'pg'; Port = 55432; Configured = 55432; Source = 'configured'; Note = '' }
            redis        = [pscustomobject]@{ Key = 'redis'; Port = 56379; Configured = 56379; Source = 'configured'; Note = '' }
            mail         = [pscustomobject]@{ Key = 'mail'; Port = 58025; Configured = 58025; Source = 'configured'; Note = '' }
            mailSmtp     = [pscustomobject]@{ Key = 'mailSmtp'; Port = 51025; Configured = 51025; Source = 'configured'; Note = '' }
            api          = [pscustomobject]@{ Key = 'api'; Port = 58000; Configured = 58000; Source = 'configured'; Note = '' }
            web          = [pscustomobject]@{ Key = 'web'; Port = 53000; Configured = 53000; Source = 'configured'; Note = '' }
            minio        = [pscustomobject]@{ Key = 'minio'; Port = 59575; Configured = 59300; Source = 'fallback'; Note = 'in Windows excluded range' }
            minioConsole = [pscustomobject]@{ Key = 'minioConsole'; Port = 59576; Configured = 59301; Source = 'fallback'; Note = 'in Windows excluded range' }
        }
        function Test-Port([int]$Port) { $true }
        function Get-Worker { $true }
        function Get-EnvNames { @{ PLATFORM_AGENT_ENABLED = $true; PLATFORM_S3_ENDPOINT_URL = $true } }
        . (Join-Path $root 'status-function.ps1')
        Show-Status
    }
    default { throw "unknown scenario: $Scenario" }
}
'@

$root = Join-Path ([IO.Path]::GetTempPath()) ("mtos-tests-" + [guid]::NewGuid().ToString('N').Substring(0, 8))
New-Item -ItemType Directory -Force -Path $root | Out-Null
$driverPath = Join-Path $root 'driver.ps1'
Set-Content -LiteralPath $driverPath -Value $driverTemplate.Replace('##FUNCTIONS##', $functions) -NoNewline
$statusFunctionPath = Join-Path $root 'status-function.ps1'
Set-Content -LiteralPath $statusFunctionPath -Value $statusFunction -NoNewline
$pwsh = (Get-Process -Id $PID).Path

# The last non-empty line of a child run, with the colour codes Write-Host may add.
function Get-LastLine([string]$Output) {
    $clean = $Output -replace "`e\[[0-9;]*m", ''
    @($clean -split "`r?`n" | Where-Object { $_.Trim() })[-1]
}

Describe 'mtos start exit codes' {
    It 'a forced migration failure exits 1 and names database migrations' {
        $output = & $pwsh -NoProfile -File $driverPath -Scenario migration-failure 2>&1 | Out-String
        $LASTEXITCODE | Should Be 1
        Get-LastLine $output | Should Match 'FAILED at database migrations'
    }

    It 'an API that reports failure exits 1 and names the API' {
        $output = & $pwsh -NoProfile -File $driverPath -Scenario api-failure 2>&1 | Out-String
        $LASTEXITCODE | Should Be 1
        Get-LastLine $output | Should Match 'FAILED at API'
        $output | Should Match 'the worker was not started'
    }

    It 'a web server that reports failure exits 1 and names the web' {
        $output = & $pwsh -NoProfile -File $driverPath -Scenario web-failure 2>&1 | Out-String
        $LASTEXITCODE | Should Be 1
        Get-LastLine $output | Should Match 'FAILED at web'
    }

    It 'a successful start still exits 0' {
        & $pwsh -NoProfile -File $driverPath -Scenario success 2>&1 | Out-Null
        $LASTEXITCODE | Should Be 0
    }

    It 'status reports the resolved port for every container-backed service' {
        $output = & $pwsh -NoProfile -File $driverPath -Scenario status 2>&1 | Out-String
        $LASTEXITCODE | Should Be 0
        $clean = $output -replace "`e\[[0-9;]*m", ''
        $rows = @{}
        foreach ($line in ($clean -split "`r?`n")) {
            if ($line -match '^\s+(?:UP|DOWN)\s+(.+?)\s+:(\d+)\s*$') { $rows[$Matches[1].Trim()] = [int]$Matches[2] }
        }
        $rows['Postgres'] | Should Be 55432
        $rows['Redis'] | Should Be 56379
        $rows['Mailpit (emails)'] | Should Be 58025
        $rows['MinIO (uploads)'] | Should Be 59575
    }
}

Remove-Item -LiteralPath $root -Recurse -Force -ErrorAction SilentlyContinue
