$ErrorActionPreference = 'Stop'
$target = Join-Path $PSScriptRoot '.env'
if (Test-Path -LiteralPath $target) { throw 'Local .env already exists; refusing to replace credentials.' }
$content = Get-Content -LiteralPath (Join-Path $PSScriptRoot '.env.example') -Raw
while ($content.Contains('GENERATE_LOCALLY')) {
    $secret = [Convert]::ToHexString([System.Security.Cryptography.RandomNumberGenerator]::GetBytes(32)).ToLowerInvariant()
    $offset = $content.IndexOf('GENERATE_LOCALLY')
    $content = $content.Remove($offset, 'GENERATE_LOCALLY'.Length).Insert($offset, $secret)
}
[System.IO.File]::WriteAllText($target, $content)
Write-Output 'Created local runtime/.env. Credentials are private and were not printed.'
