param(
  [string]$TokenFile = 'D:\temp\opencode\portfolio-seat.json'
)

$ErrorActionPreference = 'Stop'
$root = (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path
Set-Location $root

$seat = Get-Content -LiteralPath $TokenFile -Raw | ConvertFrom-Json
$token = $seat.value.token
if ([string]::IsNullOrWhiteSpace($token)) {
  throw "No seat token in $TokenFile"
}
$env:RAIL_SESSION = $token

function Invoke-Rail {
  param([string[]]$RailArgs)
  $output = & rail @RailArgs 2>&1 | Out-String
  if ($LASTEXITCODE -ne 0) {
    Write-Host $output
    throw "rail failed: $($RailArgs -join ' ')"
  }
  return $output | ConvertFrom-Json
}

function Add-Item {
  param(
    [string]$Preset,
    [string]$Title,
    [string]$BodyFile,
    [string]$Key,
    [string[]]$Relations = @()
  )
  $cliArgs = @('change', 'add', $Preset, $Title, '--body-file', $BodyFile, '--key', $Key)
  foreach ($relation in $Relations) {
    $cliArgs += @('--rel', $relation)
  }
  $result = Invoke-Rail $cliArgs
  $slug = $result.value.slug
  if ([string]::IsNullOrWhiteSpace($slug)) { $slug = $result.value.doc.slug }
  return $slug
}

function Get-Etag {
  param([string]$Slug)
  return (Invoke-Rail @('read', 'show', $Slug, '--body-chars', '0')).value.doc.etag
}

function Move-WithAction {
  param([string]$Action, [string]$Slug, [string]$Key)
  $etag = Get-Etag $Slug
  Invoke-Rail @('do', $Action, '--item', $Slug, '--etag', $etag, '--key', $Key) | Out-Null
}

function Link-Item {
  param([string]$Source, [string]$Relation, [string]$Target, [string]$Key)
  $etag = Get-Etag $Source
  Invoke-Rail @('change', 'link', $Source, $Relation, $Target, '--expect', $etag, '--key', $Key) | Out-Null
}

function Add-And-Plan {
  param([string]$Title, [string]$BodyFile, [string]$Component, [string]$Key)
  $slug = Add-Item -Preset 'slice' -Title $Title -BodyFile $BodyFile -Key $Key `
    -Relations @("part_of=$Component")
  Move-WithAction -Action 'plan-slice' -Slug $slug -Key "$Key-plan"
  return $slug
}

function Add-And-Integrate {
  param([string]$Title, [string]$BodyFile, [string]$Component, [string]$Key)
  $slug = Add-Item -Preset 'slice' -Title $Title -BodyFile $BodyFile -Key $Key `
    -Relations @("part_of=$Component")
  Move-WithAction -Action 'plan-slice' -Slug $slug -Key "$Key-plan"
  Move-WithAction -Action 'delegate-slice' -Slug $slug -Key "$Key-delegate"
  Move-WithAction -Action 'integrate-slice' -Slug $slug -Key "$Key-integrate"
  return $slug
}

# Components. The store field is set in a second write because the helper above
# only handles relations.
$components = @(
  @{ Title = 'BE API'; Store = '../mytutoros-api/context-rail'; Body = 'docs/portfolio/records/component-be-api.md'; Key = 'portfolio-component-be-1' },
  @{ Title = 'Agent runtime'; Store = '../mytutoros-agent/context-rail'; Body = 'docs/portfolio/records/component-agent-runtime.md'; Key = 'portfolio-component-agent-1' },
  @{ Title = 'FE web'; Store = '../mytutoros-web/context-rail'; Body = 'docs/portfolio/records/component-fe-web.md'; Key = 'portfolio-component-fe-1' }
)

$componentSlugs = @{}
foreach ($component in $components) {
  $result = Invoke-Rail @(
    'change', 'add', 'component', $component.Title,
    '--set', "store=$($component.Store)",
    '--body-file', $component.Body,
    '--key', $component.Key
  )
  $slug = $result.value.slug
  if ([string]::IsNullOrWhiteSpace($slug)) { $slug = $result.value.doc.slug }
  $componentSlugs[$component.Key] = $slug
  Move-WithAction -Action 'start-component' -Slug $slug -Key "$($component.Key)-start"
  Write-Host "component: $slug"
}

$be = $componentSlugs['portfolio-component-be-1']
$agent = $componentSlugs['portfolio-component-agent-1']
$fe = $componentSlugs['portfolio-component-fe-1']

# Slices. The first two are already in integration; the rest are planned.
$beFoundation = Add-And-Integrate -Title 'BE foundation and Slice 1' -BodyFile 'docs/portfolio/records/slice-be-foundation.md' -Component $be -Key 'portfolio-slice-be-foundation-1'
$agentFoundation = Add-And-Integrate -Title 'Agent foundation P4' -BodyFile 'docs/portfolio/records/slice-agent-foundation.md' -Component $agent -Key 'portfolio-slice-agent-foundation-1'
$beParity = Add-And-Plan -Title 'BE parity for the P3 domains' -BodyFile 'docs/portfolio/records/slice-be-parity.md' -Component $be -Key 'portfolio-slice-be-parity-1'
$beAgent = Add-And-Plan -Title 'BE Agent integration surface' -BodyFile 'docs/portfolio/records/slice-be-agent-integration.md' -Component $be -Key 'portfolio-slice-be-agent-1'
$agentParity = Add-And-Plan -Title 'Agent parity and security P5' -BodyFile 'docs/portfolio/records/slice-agent-parity.md' -Component $agent -Key 'portfolio-slice-agent-parity-1'
$agentMcp = Add-And-Plan -Title 'Agent live BE MCP' -BodyFile 'docs/portfolio/records/slice-agent-live-mcp.md' -Component $agent -Key 'portfolio-slice-agent-mcp-1'
$feExtract = Add-And-Plan -Title 'FE extraction and strip' -BodyFile 'docs/portfolio/records/slice-fe-extraction.md' -Component $fe -Key 'portfolio-slice-fe-extract-1'
$feContract = Add-And-Plan -Title 'FE contract client' -BodyFile 'docs/portfolio/records/slice-fe-contract-client.md' -Component $fe -Key 'portfolio-slice-fe-contract-1'
$feAgentUi = Add-And-Plan -Title 'FE Agent UI' -BodyFile 'docs/portfolio/records/slice-fe-agent-ui.md' -Component $fe -Key 'portfolio-slice-fe-agent-ui-1'
$feE2e = Add-And-Plan -Title 'FE three-service E2E' -BodyFile 'docs/portfolio/records/slice-fe-three-service-e2e.md' -Component $fe -Key 'portfolio-slice-fe-e2e-1'

# Shared interfaces.
Invoke-Rail @('change', 'add', 'contract', 'Contract — user, delegated and service tokens', '--body-file', 'docs/portfolio/records/contract-tokens.md', '--key', 'portfolio-contract-tokens-1') | Out-Null
Invoke-Rail @('change', 'add', 'contract', 'Contract — BE REST and Problem Details', '--body-file', 'docs/portfolio/records/contract-be-rest.md', '--key', 'portfolio-contract-be-rest-1') | Out-Null
Invoke-Rail @('change', 'add', 'contract', 'Contract — Agent API and SSE', '--body-file', 'docs/portfolio/records/contract-agent-api.md', '--key', 'portfolio-contract-agent-api-1') | Out-Null
Invoke-Rail @('change', 'add', 'contract', 'Contract — MCP tool list', '--body-file', 'docs/portfolio/records/contract-mcp.md', '--key', 'portfolio-contract-mcp-1') | Out-Null

# Open risk and owner question carried by the portfolio.
Invoke-Rail @('change', 'add', 'risk', 'Quota truth and global breaker risk', '--rel', "part_of=$agent", '--body-file', 'docs/portfolio/records/risk-quota-truth.md', '--key', 'portfolio-risk-quota-1') | Out-Null
Invoke-Rail @('change', 'add', 'question', 'Approve the Agent SSE reconciliation', '--rel', "part_of=$agent", '--body-file', 'docs/portfolio/records/question-agent-sse-reconciliation.md', '--key', 'portfolio-question-agent-sse-1') | Out-Null

# Dependencies point backward only: the Agent's live-MCP slice waits on the BE surface.
Link-Item -Source $agentMcp -Relation 'depends_on' -Target $beAgent -Key 'portfolio-link-agent-mcp-be-1'
Link-Item -Source $feExtract -Relation 'depends_on' -Target $beFoundation -Key 'portfolio-link-fe-extract-be-1'
Link-Item -Source $feContract -Relation 'depends_on' -Target $feExtract -Key 'portfolio-link-fe-contract-extract-1'
Link-Item -Source $feAgentUi -Relation 'depends_on' -Target $feContract -Key 'portfolio-link-fe-agent-ui-contract-1'
Link-Item -Source $feE2e -Relation 'depends_on' -Target $beParity -Key 'portfolio-link-fe-e2e-be-1'
Link-Item -Source $feE2e -Relation 'depends_on' -Target $agentParity -Key 'portfolio-link-fe-e2e-agent-1'
Link-Item -Source $feE2e -Relation 'depends_on' -Target $feAgentUi -Key 'portfolio-link-fe-e2e-ui-1'

# Decision and release.
Invoke-Rail @('change', 'add', 'decision', 'Portfolio transition and store archive', '--body-file', 'docs/portfolio/records/decision-portfolio-transition.md', '--key', 'portfolio-decision-transition-1') | Out-Null
$release = Add-Item -Preset 'release' -Title 'Project 1 — three-repo cutover' -BodyFile 'docs/portfolio/records/release-project-1-cutover.md' -Key 'portfolio-release-cutover-1' `
  -Relations @(
    "depends_on=$beFoundation",
    "depends_on=$beParity",
    "depends_on=$beAgent",
    "depends_on=$agentFoundation",
    "depends_on=$agentParity",
    "depends_on=$agentMcp",
    "depends_on=$feExtract",
    "depends_on=$feContract",
    "depends_on=$feAgentUi",
    "depends_on=$feE2e"
  )

Write-Host "release: $release"
rail read status
