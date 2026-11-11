---
primitive: item
preset: task
title: Add job and agent table retention
status: todo
tags:
- task
- phase-3
- scale
- post-beta
created: '2026-11-09T15:01:38Z'
updated: '2026-11-09T15:04:38Z'
part_of:
- '[[hosted-operations]]'
depends_on:
- '[[run-the-first-beta-cohort]]'
---
Phase PHASE-3. platform_jobs, platform_agent_tasks, agent events and conversations currently grow without retention or archival.

Acceptance:
- Retention/archival policy for completed jobs, tasks, events and conversations; legal-hold exceptions documented.
- Claim/recovery indexes remain effective after archival; no unbounded table growth.
- Metrics for table size, oldest row and archive lag; restore test includes archived data.

Depends on run-the-first-beta-cohort.
