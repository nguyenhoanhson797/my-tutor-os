---
primitive: item
preset: question
title: Approve the Agent SSE reconciliation
status: proposed
tags:
- question
created: '2026-11-17T05:15:32Z'
updated: '2026-11-17T05:15:32Z'
part_of:
- '[[agent-runtime-2]]'
---
# Open question — approve the Agent SSE reconciliation

## Question

May the owner approve the wording reconciliation in
`docs/superpowers/decisions/2026-11-15-agent-foundation-contract-reconciliation.md` for
`docs/contracts/02-agent-api.md`?

## What Changes

- Persisted and interactive frames carry `id: <id_hex32>-<seq>`.
- Non-persisted synthetic gap-recovery and terminal fallback frames omit the `id:` line so
  `EventSource.lastEventId` never moves backward.
- The 30-day `agent_job_events` partition drop is named `OPS-JOB-EVENT-RETENTION-01` and
  becomes a pre-Gate-A item.
- GDPR delete keeps the fail-closed PII scrub, the non-PII delegation-finish tombstone and
  the `503` retry contract when BE `finish` is unreachable.

## Why It Matters

The FE integrator needs one documented SSE resume contract; the Agent implementation already
omits synthetic `id:` lines, but the approved contract text does not yet say so.

## Owner Action

Approve the proposal, or return the wording you want. Until then the contract note in this
portfolio records the shipped behavior and the proposal, not an approved change.
