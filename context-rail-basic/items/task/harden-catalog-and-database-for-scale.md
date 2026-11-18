---
primitive: item
preset: task
title: Harden catalog and database for scale
status: todo
tags:
- task
- phase-3
- scale
- post-beta
created: '2026-11-09T15:01:32Z'
updated: '2026-11-09T15:04:30Z'
part_of:
- '[[course-and-release-domain]]'
depends_on:
- '[[add-remaining-rate-limits-and-load-evidence]]'
---
Phase PHASE-3. Address the measured query and connection risks before multi-host scale.

Acceptance:
- pg_trgm/GIN or PostgreSQL FTS index for catalog title/description search; no leading-wildcard ILIKE scan.
- Remove the N+1 creator lookup in catalog listing views.
- Composite or partial indexes for job claim/recovery and catalog filters; EXPLAIN before/after evidence.
- Configure pool size, pool timeout and statement timeout; document the PgBouncer/managed-pooler setting.
- Load-test evidence shows the agreed latency and error budget.

Depends on add-remaining-rate-limits-and-load-evidence.
