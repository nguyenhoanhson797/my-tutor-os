---
primitive: item
preset: task
title: Replace application search with an indexed adapter
status: todo
tags:
- task
- phase-3
- scale
- post-beta
created: '2026-11-09T15:01:36Z'
updated: '2026-11-09T15:04:36Z'
part_of:
- '[[course-and-release-domain]]'
depends_on:
- '[[run-the-first-beta-cohort]]'
---
Phase PHASE-3. Replace the current global search that loads accessible courses and release snapshots before filtering lesson titles in Python.

Acceptance:
- Search adapter (PostgreSQL FTS first, OpenSearch later if needed) indexes courses, lessons and catalog listings.
- Tenant, enrollment and grant filtering is applied in the index query; no cross-tenant leakage.
- Reindex job on publish and a repair command; result parity with the current contract.
- p95 latency and index-size evidence.

Depends on run-the-first-beta-cohort.
