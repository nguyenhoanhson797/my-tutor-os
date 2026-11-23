---
primitive: item
preset: task
title: Move identity email and uploads off the request path
status: todo
tags:
- task
- phase-3
- scale
- post-beta
created: '2026-11-09T15:01:35Z'
updated: '2026-11-09T15:04:34Z'
part_of:
- '[[tenant-safe-cloud-foundation]]'
depends_on:
- '[[run-the-first-beta-cohort]]'
---
Phase PHASE-3. Reduce request-path work that will not survive scale.

Acceptance:
- Verification and recovery email goes through the outbox/worker with retry and a delivery record; a slow SMTP provider cannot slow signup.
- Asset upload does not buffer the full 25 MiB body in API memory; use streaming or presigned direct-to-object-storage, then the existing scan job.
- Measure p95 latency and worker memory before/after; no lost verification mail.

Depends on run-the-first-beta-cohort.
