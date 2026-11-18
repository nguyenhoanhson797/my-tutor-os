---
primitive: item
preset: risk
title: Catalog search query risk
status: todo
tags:
- risk
- phase-3
- scale
- performance
created: '2026-11-09T15:01:26Z'
updated: '2026-11-09T15:01:26Z'
part_of:
- '[[course-and-release-domain]]'
severity: medium
---
Trigger: catalog search filters approved listings with title/description ILIKE '%term%' and calls _creator(session, record) per row; global search loads accessible courses and release snapshots before filtering lesson titles in Python.

Impact: latency and memory grow with catalog size; no index supports the current pattern.

Mitigation: pg_trgm/GIN or PostgreSQL FTS for catalog; eager-load creators; replace the application-side global scan with an indexed adapter. Tracked by harden-catalog-and-database-for-scale and replace-application-search-with-an-indexed-adapter.
