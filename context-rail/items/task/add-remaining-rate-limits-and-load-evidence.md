---
primitive: item
preset: task
title: Add remaining rate limits and load evidence
status: todo
tags:
- task
- phase-3
- public-launch
created: '2026-11-09T07:21:42Z'
updated: '2026-11-09T15:03:01Z'
part_of:
- '[[tenant-safe-cloud-foundation]]'
depends_on:
- '[[run-the-first-beta-cohort]]'
---
Phase P3. Keep the existing limits and add measured evidence.

Acceptance:
- Rate limits cover learning writes, course create/publish, reviews/reports and paths/org writes.
- A k6 (or equivalent) run at expected beta concurrency records p50/p95, error rate and DB connection use.
- EXPLAIN covers catalog listing search (current ILIKE without trigram), the per-row creator lookup, and the job claim/recovery query.
- Pool size, pool timeout and statement timeout are sized and documented.
- Hot spots are handed to harden-catalog-and-database-for-scale with evidence, not guesses.

The scale audit found the catalog ILIKE scan, the creator N+1 and default pooling as the first likely bottlenecks.
