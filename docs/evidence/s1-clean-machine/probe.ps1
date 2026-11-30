# Read-only probe: is there a Windows machine here that has never had the repository?
# Safe on any machine: it reads state and changes nothing. Run with powershell.exe (5.1).
$ErrorActionPreference = "SilentlyContinue"

function Section([string]$Text) { ""; "## $Text" }

"# Machine probe - $(Get-Date -Format s)"
""
"Host: $env:COMPUTERNAME   User: $env:USERNAME"

Section "Operating system"
$os = Get-CimInstance Win32_OperatingSystem
"Caption:      $($os.Caption)"
"Version:      $($os.Version)  Build: $($os.BuildNumber)"
"Architecture: $($os.OSArchitecture)"
$cs = Get-CimInstance Win32_ComputerSystem
"Manufacturer: $($cs.Manufacturer)  Model: $($cs.Model)"
"RAM:          $([math]::Round($cs.TotalPhysicalMemory / 1GB, 1)) GB"
"Disk free:    C $([math]::Round((Get-PSDrive C).Free / 1GB, 1)) GB, D $([math]::Round((Get-PSDrive D).Free / 1GB, 1)) GB"

Section "Is this the development machine?"
"Repo at C:\Users\LENOVO\Desktop\my-tutor-os: $(Test-Path 'C:\Users\LENOVO\Desktop\my-tutor-os')"
"Data home %APPDATA%\MyTutorOS\home: $(Test-Path "$env:APPDATA\MyTutorOS\home")"
"Program folder: $(Test-Path "$env:LOCALAPPDATA\Programs\MyTutorOS")"
"Runtime cache: $(Test-Path "$env:LOCALAPPDATA\MyTutorOS")"
$running = @(Get-Process -Name MyTutorOS, postgres, mailpit -ErrorAction SilentlyContinue)
"MyTutorOS/postgres/mailpit processes now: $($running.Count)"
foreach ($p in $running) { "  $($p.ProcessName) pid $($p.Id)" }

Section "Hypervisor and VM management"
"HypervisorPresent: $($cs.HypervisorPresent)"
$cpu = Get-CimInstance Win32_Processor
"VirtualizationFirmwareEnabled: $($cpu.VirtualizationFirmwareEnabled)"
"VMMonitorModeExtensions: $($cpu.VMMonitorModeExtensions)"
"Hyper-V management console virtmgmt.msc: $(Test-Path 'C:\Windows\System32\virtmgmt.msc')"
"Hyper-V service vmms: $((Get-Service vmms).Status)"
foreach ($feature in "Microsoft-Hyper-V-All", "Containers-DisposableClientVM", "VirtualMachinePlatform") {
  $state = "unknown (needs elevation)"
  try { $state = (Get-WindowsOptionalFeature -Online -FeatureName $feature -ErrorAction Stop).State } catch { $state = "cannot read: $($_.Exception.Message)" }
  "$feature : $state"
}
"Windows Sandbox exe: $(Test-Path 'C:\Windows\System32\WindowsSandbox.exe')"
"VBoxManage: $(if (Get-Command VBoxManage -ErrorAction SilentlyContinue) { 'installed' } else { 'absent' })"
"vmrun (VMware): $(if (Get-Command vmrun -ErrorAction SilentlyContinue) { 'installed' } else { 'absent' })"
"qemu: $(if (Get-Command qemu-system-x86_64 -ErrorAction SilentlyContinue) { 'installed' } else { 'absent' })"
"Elevated shell: $(([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator))"

Section "Container and WSL"
$docker = docker info --format '{{.OSType}} {{.ServerVersion}}' 2>&1
"Docker OSType/version: $docker"
$wsl = (wsl.exe -l -v 2>&1 | Out-String) -replace "`0", ""
"WSL distros:"; $wsl.Trim()

Section "Windows images on disk"
foreach ($root in "D:\downloads", "D:\", "C:\Users\$env:USERNAME\Downloads") {
  $images = @(Get-ChildItem $root -File -Include *.iso, *.vhdx, *.vhd, *.ova, *.qcow2 -ErrorAction SilentlyContinue)
  "$root : $($images.Count) image file(s)"
  foreach ($i in $images) { "  $($i.FullName) $([math]::Round($i.Length / 1GB, 2)) GB" }
}

Section "Cloud CLIs"
foreach ($cli in "az", "aws", "gcloud", "doctl") {
  "$cli : $(if (Get-Command $cli -ErrorAction SilentlyContinue) { 'installed' } else { 'absent' })"
}

Section "Desktop ports"
$busy = @(Get-NetTCPConnection -State Listen -ErrorAction SilentlyContinue | Where-Object { $_.LocalPort -in 47010, 47011, 47432, 47025, 47026 })
"Listeners on the five desktop ports: $($busy.Count)"
foreach ($b in $busy) { "  $($b.LocalAddress):$($b.LocalPort) pid $($b.OwningProcess)" }
