---
primitive: item
preset: slice
title: Agent parity and security P5
status: planned
tags:
- slice
created: '2026-11-17T05:15:16Z'
updated: '2026-11-17T05:15:17Z'
part_of:
- '[[agent-runtime-2]]'
---
# Agent parity and security P5

## Objective

Reach parity with today's agent task types and record the security evidence before the
first real users.

## Acceptance

- `lesson`, `builder` and the remaining parity modes work with the approved allowlists,
  budgets, proposals and context snapshots.
- Consolidation, export/delete, guards, the streamed output filter and the attack catalog
  are implemented and recorded.
- The offline attack catalog and the eval set pass with a fake model; a live run is recorded
  separately with no model key in CI.
- Prompt injection through web pages, documents, lesson content, memory or tool results
  cannot choose tools, recipients, scopes or budgets.
- The named `OPS-JOB-EVENT-RETENTION-01` partition drop is implemented and tested, or the
  owner records a dated exception before Gate A.
