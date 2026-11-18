---
primitive: item
preset: release
title: Project 1 — three-repo cutover
status: planned
tags:
- release
created: '2026-11-17T05:15:38Z'
updated: '2026-11-17T05:15:38Z'
depends_on:
- '[[be-foundation-and-slice-1]]'
- '[[be-parity-for-the-p3-domains]]'
- '[[be-agent-integration-surface]]'
- '[[agent-foundation-p4]]'
- '[[agent-parity-and-security-p5]]'
- '[[agent-live-be-mcp]]'
- '[[fe-extraction-and-strip]]'
- '[[fe-contract-client]]'
- '[[fe-agent-ui]]'
- '[[fe-three-service-e2e]]'
---
# Release — Project 1 three-repo cutover

## Scope

The first release that replaces the monolith with the three deployables at parity.

## Contents

- BE foundation and Slice 1, P3 parity and the Agent integration surface.
- Agent P4 foundation, P5 parity/security and the live BE MCP integration.
- FE extraction, contract client, Agent UI and the three-service E2E.
- The four contract notes in this portfolio and the archived monolith tag.

## Release Evidence

- All participating slices are `verified` with fresh `store` checks against their child
  stores and named child items.
- The three-service E2E ran twice on the same tag set; the learner and creator journeys
  passed with the provider available and with it disabled.
- Backup and restore of the BE database, Agent database, S3 and Qdrant passed with the
  deletion ledger replayed; the restore did not resurrect a deleted subject.
- The hub compose, Caddy streaming and edge blocks are exercised; the smoke check covers
  `/api/v1/health`, `/agent/health` and `/`.
- The monolith tag and a one-line rollback command are recorded.
- The release gate requires the human; the owner approves the tag and cutover.

## Out of Scope

- Public marketplace payouts, Tier 2/3 abilities and a fourth service.
