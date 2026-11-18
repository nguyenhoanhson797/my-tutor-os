---
primitive: item
preset: task
title: Formalize integration adapters and deployment profiles
status: blocked
tags:
- task
- phase-2
- launch-blocker
- infrastructure
created: '2026-11-09T13:50:21Z'
updated: '2026-11-15T01:06:17Z'
part_of:
- '[[ship-the-mytutoros-course-native-learning-mvp]]'
resolution: Paused for the owner-approved three-repo rebuild; historical implementation
  evidence retained. Unblock needs archived-monolith candidate review or an explicit
  archival disposition.
---
Implementation complete; closeout pending the release candidate commit.

Evidence: profiles, startup validation, /api/v1/health/integrations, managed Compose, free/scale env templates, docs/19, and the live local endpoint returning ok with the agent available. Targeted tests 20 passed; platform suite 351 passed / 525 skipped.

Close against the v0.1.0-beta.1 candidate commit with checks and review. The candidate commit must include both this work and the LangGraph engine.
