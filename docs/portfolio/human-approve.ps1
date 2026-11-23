# Human-only approval and first seat for the MyTutorOS portfolio.
# Run this in your own interactive PowerShell window (double-click human-approve.cmd):
#   pwsh -File docs/portfolio/human-approve.ps1
# The store is role-mode: do NOT pass --actor; the terminal is the human.
# The seat token is written outside the repository and is never printed.

$ErrorActionPreference = 'Stop'
$root = (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path
Set-Location $root

function Run-Rail {
  param([string[]]$RailArgs)
  & rail @RailArgs
  if ($LASTEXITCODE -ne 0) {
    throw "rail failed: $($RailArgs -join ' ')"
  }
}

$status = & rail read status 2>$null | Out-String | ConvertFrom-Json
$approved = $status.value.approval.state -eq 'approved'

if ($approved) {
  Write-Host 'The pack and picture are already approved; skipping the approval steps.'
} else {
  Write-Host '1/4 Approving the portfolio pack...'
  try {
    Run-Rail @('approve', 'pack:portfolio', '--confirm', 'APPROVE pack:portfolio', '--confirmer', 'LENOVO')
  } catch {
    Write-Host 'Pack approval was refused; the charter approval may cover the same snapshot.'
  }

  Write-Host '2/4 Approving the master picture...'
  Run-Rail @('approve', 'charter', '--confirm', 'APPROVE charter', '--confirmer', 'LENOVO')
}

Write-Host 'Upgrading the store to the installed Context Rail...'
Run-Rail @('ops', 'upgrade', '--confirm', 'UPGRADE store', '--key', 'portfolio-upgrade-4.1.0')

Write-Host 'Refreshing the managed agent files...'
Run-Rail @('ops', 'adapters', 'render')

Write-Host '3/4 Granting the first portfolio-lead seat...'
$seatList = & rail seat list 2>$null | Out-String | ConvertFrom-Json
if ($seatList.value.seats | Where-Object { $_.seat -eq 'portfolio-lead' }) {
  Write-Host 'The portfolio-lead seat already exists; skipping the grant.'
} else {
  Run-Rail @('seat', 'grant', 'portfolio-lead', '--role', 'portfolio-lead', '--anchor', 'project', '--key', 'portfolio-seat-lead-2026-11-17')
}

Write-Host '4/4 Opening a 24-hour portfolio-lead session...'
python docs\portfolio\open_seat.py
if ($LASTEXITCODE -ne 0) {
  throw 'open_seat.py failed; the seat session was not created.'
}

$tokenPath = 'D:\temp\opencode\portfolio-seat.json'
$payload = Get-Content -LiteralPath $tokenPath -Raw | ConvertFrom-Json
if ([string]::IsNullOrWhiteSpace($payload.value.token)) {
  throw "The token file is missing a token: $tokenPath"
}

Write-Host ''
Write-Host 'Done. The seat token is in D:\temp\opencode\portfolio-seat.json.'
Write-Host 'Tell the agent to continue; it will create the three components and all slices.'
rail gate
