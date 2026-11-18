---
primitive: item
preset: task
title: Agent foundation in mytutoros-agent
status: doing
tags:
- task
created: '2026-11-15T01:06:22Z'
updated: '2026-11-15T01:07:12Z'
part_of:
- '[[ship-the-mytutoros-course-native-learning-mvp]]'
---
Implement the owner-approved Agent foundation plan in the isolated `C:\Users\LENOVO\Desktop\mytutoros-agent` checkout on `feat/agent-foundation`, starting after reviewed Task 2 at `81bc602`.

Requirements: `docs/superpowers/plans/2026-11-14-agent-foundation.md`, approved split design, and Contracts 01/02 at hub `63a5e58`. The per-task work order is the corresponding brief in the Agent plan's `.superpowers/sdd/2026-11-14-agent-foundation/` directory. All exact contracts, task constraints, preflight rulings, candidate hashes, tests, findings and separated reviews are retained in its ledger and reports.

Code area: the Agent checkout's `app/`, `migrations/`, `tests/`, capability manifests, Docker/compose configuration and CI as named by each task. No monolith runtime changes, no hub store writes by workers, no unauthorized push or merge.

Current candidate: `81bc602`. Next: Task 3 async DB/domain models, partitioned job events, migration rehearsal on `mytutoros_agent_test`, and LangGraph Saver/Store lifecycle. Remaining Tasks 4-14 cover auth, Redis budgets/locks, MCP, capabilities, threads, graph tools, SSE, durable jobs/workers, GDPR, packaging and live smokes.

Do not close this Item from SDD task counts. Phase completion requires the final external-repo candidate, full required checks, separated whole-branch review, and honest reports of skipped live checks and owner release prerequisites. Hub monolith Checks do not prove this candidate.
