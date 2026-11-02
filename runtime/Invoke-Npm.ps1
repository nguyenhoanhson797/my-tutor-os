[CmdletBinding(PositionalBinding = $false)]
param(
    [string]$WorkingDirectory = (Join-Path $PSScriptRoot '../application/web'),
    [Parameter(ValueFromRemainingArguments = $true)] [string[]]$NpmArguments
)
$ErrorActionPreference = 'Stop'
$nodeDirectory = Join-Path $PSScriptRoot 'tools/node-v22.23.4-win-x64'
$node = Join-Path $nodeDirectory 'node.exe'
if (!(Test-Path -LiteralPath $node)) { throw 'Portable Node 22.23.4 has not been installed under runtime/tools.' }
$originalPath = $env:PATH
try {
    $env:PATH = "$nodeDirectory;$originalPath"
    Push-Location -LiteralPath $WorkingDirectory
    try { & $node (Join-Path $nodeDirectory 'node_modules/npm/bin/npm-cli.js') @NpmArguments; $code = $LASTEXITCODE }
    finally { Pop-Location }
} finally { $env:PATH = $originalPath }
exit $code
