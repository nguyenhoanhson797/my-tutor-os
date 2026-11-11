---
primitive: item
preset: task
title: Replace file authorities with shared adapters
status: todo
tags:
- task
- phase-3
- scale
- post-beta
created: '2026-11-09T15:01:34Z'
updated: '2026-11-09T15:04:32Z'
part_of:
- '[[hosted-operations]]'
depends_on:
- '[[run-the-first-beta-cohort]]'
---
Phase PHASE-3. Replace the deletion ledger, staged-object registry and agent workspace file authorities with shared adapters.

Acceptance:
- Database or object-store adapters preserve exclusive writes, monotonic audit and owner/tenant scoping.
- Multi-host test proves two app instances cannot split or corrupt authority.
- Migration and rollback are documented; docs/19 is updated.
- No production path treats a local file as the only authority.

Depends on run-the-first-beta-cohort.
