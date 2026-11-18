# Seed the three child stores and declare the matching store Checks in the
# master portfolio. Idempotent: existing items and checks are left alone.
#
# Run from the hub root after the human has opened a portfolio-lead session:
#   pwsh -File docs/portfolio/sync-child-work.ps1
#
# Child writes use the basic pack's named actor. Master writes use the live
# portfolio-lead session token from D:\temp\opencode\portfolio-seat.json.

$ErrorActionPreference = 'Stop'
$root = (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path
Set-Location $root

$tokenPath = 'D:\temp\opencode\portfolio-seat.json'
if (-not (Test-Path -LiteralPath $tokenPath)) {
  throw "No live portfolio-lead token at $tokenPath."
}
$token = (Get-Content -LiteralPath $tokenPath -Raw | ConvertFrom-Json).value.token
if ([string]::IsNullOrWhiteSpace($token)) {
  throw "The portfolio-lead token file has no token."
}
$env:RAIL_SESSION = $token

$items = @(
  @{ Store = 'C:\Users\LENOVO\Desktop\mytutoros-api\context-rail'; StoreRel = '../mytutoros-api/context-rail'; Title = 'BE foundation and Slice 1'; Slug = 'be-foundation-and-slice-1'; Body = 'slice-be-foundation.md'; Status = 'doing'; Key = 'child-be-foundation-1' },
  @{ Store = 'C:\Users\LENOVO\Desktop\mytutoros-api\context-rail'; StoreRel = '../mytutoros-api/context-rail'; Title = 'BE parity for the P3 domains'; Slug = 'be-parity-for-the-p3-domains'; Body = 'slice-be-parity.md'; Status = 'todo'; Key = 'child-be-parity-1' },
  @{ Store = 'C:\Users\LENOVO\Desktop\mytutoros-api\context-rail'; StoreRel = '../mytutoros-api/context-rail'; Title = 'BE Agent integration surface'; Slug = 'be-agent-integration-surface'; Body = 'slice-be-agent-integration.md'; Status = 'todo'; Key = 'child-be-agent-1' },
  @{ Store = 'C:\Users\LENOVO\Desktop\mytutoros-agent\context-rail'; StoreRel = '../mytutoros-agent/context-rail'; Title = 'Agent foundation P4'; Slug = 'agent-foundation-p4'; Body = 'slice-agent-foundation.md'; Status = 'doing'; Key = 'child-agent-foundation-1' },
  @{ Store = 'C:\Users\LENOVO\Desktop\mytutoros-agent\context-rail'; StoreRel = '../mytutoros-agent/context-rail'; Title = 'Agent parity and security P5'; Slug = 'agent-parity-and-security-p5'; Body = 'slice-agent-parity.md'; Status = 'todo'; Key = 'child-agent-parity-1' },
  @{ Store = 'C:\Users\LENOVO\Desktop\mytutoros-agent\context-rail'; StoreRel = '../mytutoros-agent/context-rail'; Title = 'Agent live BE MCP'; Slug = 'agent-live-be-mcp'; Body = 'slice-agent-live-mcp.md'; Status = 'todo'; Key = 'child-agent-mcp-1' },
  @{ Store = 'C:\Users\LENOVO\Desktop\mytutoros-web\context-rail'; StoreRel = '../mytutoros-web/context-rail'; Title = 'FE extraction and strip'; Slug = 'fe-extraction-and-strip'; Body = 'slice-fe-extraction.md'; Status = 'todo'; Key = 'child-fe-extraction-1' },
  @{ Store = 'C:\Users\LENOVO\Desktop\mytutoros-web\context-rail'; StoreRel = '../mytutoros-web/context-rail'; Title = 'FE contract client'; Slug = 'fe-contract-client'; Body = 'slice-fe-contract-client.md'; Status = 'todo'; Key = 'child-fe-contract-1' },
  @{ Store = 'C:\Users\LENOVO\Desktop\mytutoros-web\context-rail'; StoreRel = '../mytutoros-web/context-rail'; Title = 'FE Agent UI'; Slug = 'fe-agent-ui'; Body = 'slice-fe-agent-ui.md'; Status = 'todo'; Key = 'child-fe-agent-ui-1' },
  @{ Store = 'C:\Users\LENOVO\Desktop\mytutoros-web\context-rail'; StoreRel = '../mytutoros-web/context-rail'; Title = 'FE three-service E2E'; Slug = 'fe-three-service-e2e'; Body = 'slice-fe-three-service-e2e.md'; Status = 'todo'; Key = 'child-fe-e2e-1' }
)

function Get-ChildDoc {
  param([string]$Store, [string]$Slug)
  $output = & rail --store $Store --actor cto read show $Slug --body-chars 0 2>$null
  if ($LASTEXITCODE -ne 0) { return $null }
  return ($output | Out-String | ConvertFrom-Json).value.doc
}

foreach ($item in $items) {
  $doc = Get-ChildDoc -Store $item.Store -Slug $item.Slug
  if ($null -eq $doc) {
    $body = Join-Path $root "docs/portfolio/records/$($item.Body)"
    $cliArgs = @('--store', $item.Store, '--actor', 'cto', 'change', 'add', 'task', $item.Title, '--body-file', $body, '--key', $item.Key)
    $output = & rail @cliArgs 2>&1 | Out-String
    if ($LASTEXITCODE -ne 0) {
      Write-Host $output
      throw "child add failed: $($item.Title)"
    }
    $doc = ($output | ConvertFrom-Json).value.doc
    if ($null -eq $doc) {
      # change add returns the slug/path/etag directly, not a doc.
      $slug = ($output | ConvertFrom-Json).value.slug
      $doc = Get-ChildDoc -Store $item.Store -Slug $slug
    }
    Write-Host "child added: $($item.Slug)"
  } else {
    Write-Host "child exists: $($item.Slug)"
  }

  if ($item.Status -ne 'todo' -and $doc.status -ne $item.Status) {
    $moveOutput = & rail --store $item.Store --actor cto change move $item.Slug $item.Status --expect $doc.etag --key "$($item.Key)-move" 2>&1 | Out-String
    if ($LASTEXITCODE -ne 0) {
      $errorCode = $null
      try { $errorCode = ($moveOutput | ConvertFrom-Json).error.code } catch { }
      if ($errorCode -eq 'INVALID_STATE') {
        Write-Host "child move blocked (charter not approved): $($item.Slug)"
        continue
      }
      Write-Host $moveOutput
      throw "child move failed: $($item.Slug)"
    }
    Write-Host "child moved: $($item.Slug) -> $($item.Status)"
  }
}

Write-Host ''
Write-Host 'Declaring master store Checks...'
foreach ($item in $items) {
  $checkSlug = "store-$($item.Slug)"
  $existing = & rail read show $checkSlug --body-chars 0 2>$null
  if ($LASTEXITCODE -eq 0) {
    Write-Host "check exists: $checkSlug"
    continue
  }

  $spec = @{
    schema = 1
    mode = 'store'
    acceptance = $false
    store = $item.StoreRel
    item = $item.Slug
    category = 'done'
  } | ConvertTo-Json
  $specPath = Join-Path $root "docs/portfolio/checks/$($item.Slug).json"
  New-Item -ItemType Directory -Force -Path (Split-Path -Parent $specPath) | Out-Null
  Set-Content -LiteralPath $specPath -Value $spec -Encoding utf8

  $output = & rail check declare $checkSlug --target $item.Slug --spec-file $specPath --expect absent --key "portfolio-check-$($item.Slug)-1" 2>&1 | Out-String
  if ($LASTEXITCODE -ne 0) {
    Write-Host $output
    throw "check declare failed: $checkSlug"
  }
  Write-Host "check declared: $checkSlug"
}

Write-Host ''
Write-Host 'Child stores and master checks are seeded.'
