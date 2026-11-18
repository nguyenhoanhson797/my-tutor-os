---
primitive: item
preset: slice
title: BE parity for the P3 domains
status: planned
tags:
- slice
created: '2026-11-17T05:15:12Z'
updated: '2026-11-17T05:15:13Z'
part_of:
- '[[be-api-2]]'
---
# BE parity for the P3 domains

## Objective

Complete the remaining product domains in `mytutoros-api` so the monolith can be retired
without losing a learner or creator capability.

## Acceptance

- Sharing and organizations, planner/goals/mastery/paths/memory, catalog and indexed
  search, assets/artifacts/knowledge records, portability, notifications, moderation,
  reporting, admin/limits, jobs and audit are ported with their tests.
- Tenant isolation is proven on every new read and write; no frontend filter is the
  authority.
- Presigned uploads, queued scans and email, and full-text search work through the
  adapters chosen by environment, with nothing on local disk.
- OpenAPI is refreshed and `contracts:check` passes in the FE repo.
