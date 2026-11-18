---
primitive: item
preset: task
title: Prove the 0012 migration upgrade path
status: todo
tags:
- task
- phase-1
- launch-blocker
created: '2026-11-09T07:21:38Z'
updated: '2026-11-09T07:22:59Z'
part_of:
- '[[course-and-release-domain]]'
depends_on:
- '[[clean-the-baseline-and-create-the-beta-tag]]'
---
Phase PHASE-1.

A database stamped at 0013 or later must apply 0012 before reaching head, or a forward migration must replace it. Add the proof test.

Roadmap: docs/18_ROADMAP_TO_REAL_USERS.md (P1.10).
