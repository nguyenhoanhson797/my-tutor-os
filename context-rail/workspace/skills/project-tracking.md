---
primitive: note
preset: skill
title: Project tracking
tags:
- cto
- management
- tracking
created: '2026-11-09T15:50:04Z'
updated: '2026-11-09T15:50:04Z'
about:
- '[[ship-the-lumalearn-course-native-learning-mvp]]'
description: Keep a live evidence-based project picture from rail overview, status,
  next, gate and ledger.
version: 1
schema: 1
name: project-tracking
---
# Project tracking

## Start every session

- `rail --actor cto overview` — approval, active work, human waits and quality.
- `rail read status` — counts, executable work and blockers.
- `rail next` — the ranked queue; `rail why <slug>` for the proof an item still needs.
- `rail gate` — doctor, approval and done gates.
- `rail read digest` and `rail read ledger` when tracking drift, checks or usage.

## Track

- Active/doing, next executable, blocked/stuck, too-long and owner waits.
- Risks, decisions, checks, reviews and runs.
- The release path: baseline -> tag -> host/env -> beta -> launch.
- Record the current state in the CTO note. Do not rely on memory or a chat claim.

## Rules

- Status is read from the store, not inferred from a task title.
- Task done is not milestone exit or release acceptance.
- Keep two active tasks maximum; finish, block or drop the rest.
- No executable work, a stale candidate commit or an open critical risk is a red flag.
- Report: state, progress, next, blockers, decision needed, evidence.
