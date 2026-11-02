$ErrorActionPreference = 'Stop'
$directory = Join-Path $PSScriptRoot 'tools'
$node = Join-Path $directory 'node-v22.23.4-win-x64/node.exe'
if (Test-Path -LiteralPath $node) { & $node --version; exit $LASTEXITCODE }
New-Item -ItemType Directory -Path $directory -Force | Out-Null
$archive = Join-Path $directory 'node-v22.23.4-win-x64.zip'
Invoke-WebRequest -Uri 'https://nodejs.org/dist/v22.23.4/node-v22.23.4-win-x64.zip' -OutFile $archive
if ((Get-FileHash -Algorithm SHA256 -LiteralPath $archive).Hash.ToLowerInvariant() -ne 'cbc74b5e0982c9dbb41525fd8fb5dcd32fbee237863f7829072f4639a1ce5f20') {
    throw 'Node archive SHA256 mismatch; extraction cancelled.'
}
Expand-Archive -LiteralPath $archive -DestinationPath $directory
& $node --version
exit $LASTEXITCODE
