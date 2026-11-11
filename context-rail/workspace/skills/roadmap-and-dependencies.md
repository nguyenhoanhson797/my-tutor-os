---
primitive: note
preset: skill
title: Roadmap and dependencies
tags:
- cto
- management
- roadmap
created: '2026-11-09T15:50:08Z'
updated: '2026-11-11T12:52:15Z'
about:
- '[[ship-the-mytutoros-course-native-learning-mvp]]'
description: Sequence phases, milestones and tasks with acyclic dependencies and a
  two-task WIP limit.
version: 1
schema: 1
name: roadmap-and-dependencies
---
# Roadmap and dependencies

- Work through goal -> scope -> milestone -> task; keep phase tags aligned.
- One release train: P0 baseline/tag, P1 beta readiness, P2 first real users, P3 public launch, post-beta scale.
- Dependencies point backward only; no cycles. Re-sequence when reality changes and record the reason.
- Freeze feature work while the baseline is uncommitted; no tag before CI and docs reconciliation.
- Post-beta scale tasks are not launch blockers unless load evidence says otherwise.
- Update task bodies and dependencies through `rail`; keep `docs/18_ROADMAP_TO_REAL_USERS.md` aligned with the CTO note.
- WIP limit: two active tasks. A blocked task must name its unblock action.
- If a milestone exit is not true, do not mark it done to clear the board.
