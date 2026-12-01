# Runs inside Windows Sandbox only. Writes machine facts to <ResultsDir>\smoke.txt
# and turns the sandbox off. Proves: sandbox boots, logon command runs, a file
# comes back to the host, and the image really has no Python/PostgreSQL/VC++.
param(
  [Parameter(Mandatory = $true)][string]$ResultsDir
)
$ErrorActionPreference = 'Continue'
if ($env:USERNAME -ne 'WDAGUtilityAccount') {
  Write-Error "Refusing to run outside Windows Sandbox (user: $env:USERNAME)."
  exit 1
}
New-Item -ItemType Directory -Force -Path $ResultsDir | Out-Null
$out = Join-Path $ResultsDir 'smoke.txt'
"smoke ok $(Get-Date -Format o)" | Set-Content -Path $out
Add-Content $out "user=$env:USERNAME"
Add-Content $out "os=$([System.Environment]::OSVersion.VersionString)"
$cv = Get-ItemProperty 'HKLM:\SOFTWARE\Microsoft\Windows NT\CurrentVersion'
Add-Content $out "windows=$($cv.ProductName) $($cv.DisplayVersion) build=$($cv.CurrentBuildNumber).$($cv.UBR)"
Add-Content $out ("vcruntime140.dll in System32: " + (Test-Path "$env:SystemRoot\System32\vcruntime140.dll"))
Add-Content $out ("msvcp140.dll in System32: " + (Test-Path "$env:SystemRoot\System32\msvcp140.dll"))
Add-Content $out ("vcruntime140_1.dll in System32: " + (Test-Path "$env:SystemRoot\System32\vcruntime140_1.dll"))
Add-Content $out ("python on PATH: " + [bool](Get-Command python -ErrorAction SilentlyContinue))
Add-Content $out ("psql on PATH: " + [bool](Get-Command psql -ErrorAction SilentlyContinue))
Add-Content $out ("pgdata leftovers: " + (Test-Path "$env:APPDATA\MyTutorOS\home"))
Add-Content $out "done"
Stop-Computer -Force
