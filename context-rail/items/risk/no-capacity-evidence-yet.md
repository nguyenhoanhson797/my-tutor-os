---
primitive: item
preset: risk
title: No capacity evidence yet
status: todo
tags:
- risk
- phase-3
- scale
- performance
created: '2026-11-09T15:01:24Z'
updated: '2026-11-09T15:01:24Z'
part_of:
- '[[tenant-safe-cloud-foundation]]'
severity: high
---
Trigger: there is no load test or measured capacity baseline. Catalog search uses ILIKE with no trigram index, the creator view is N+1, and the engine uses SQLAlchemy default pooling with no statement timeout.

Impact: beta capacity is unknown; any 1M-user claim is unsupported; the first traffic spike may expose query and connection limits.

Mitigation: k6 baseline at expected beta concurrency, EXPLAIN the catalog/job queries, add a pooler and statement timeout, then fix the measured hot spots. Tracked by add-remaining-rate-limits-and-load-evidence and harden-catalog-and-database-for-scale.

Owner: CTO before public launch.
