---
primitive: item
preset: task
title: Add the root CI pipeline
status: todo
tags:
- task
- phase-0
- launch-blocker
created: '2026-11-09T07:21:33Z'
updated: '2026-11-09T15:02:42Z'
part_of:
- '[[fork-baseline-and-audit]]'
---
Phase P0. The workflow is drafted at .github/workflows/ci.yml: backend tests/platform with PostgreSQL and Redis, web check, and tagged API/web image builds.

Acceptance:
- The workflow is committed and runs on pull requests and pushes to main.
- The backend job runs against real Postgres/Redis; migration upgrade/downgrade/upgrade is included or explicitly queued as a follow-up.
- The web job runs the full check, not only typecheck.
- A green run is recorded; the job is required for merge.
Roadmap: docs/18_ROADMAP_TO_REAL_USERS.md (P0.2).
