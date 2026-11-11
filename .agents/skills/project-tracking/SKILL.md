---
name: project-tracking
description: Keep a live evidence-based project picture from rail overview, status,
  next, gate and ledger.
---
<!-- CONTEXT-RAIL-START -->
<!-- digest: sha256:b07aa282d173360b41fe65073c849fae63fa9c10db94405b9eba97a2d5ac71e5 -->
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
<!-- CONTEXT-RAIL-END -->
