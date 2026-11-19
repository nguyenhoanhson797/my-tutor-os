---
primitive: item
preset: task
title: Add the Deep Agents planning engine
status: todo
tags:
- task
- phase-3
- agent
- post-launch
created: '2026-11-09T15:01:31Z'
updated: '2026-11-09T15:04:28Z'
part_of:
- '[[personal-learning-loop]]'
depends_on:
- '[[extend-langgraph-to-builder-write-surfaces]]'
---
Phase PHASE-3. Optional third engine behind AgentTaskHandler for planning and research; not the deterministic learning path and not a writer.

Acceptance:
- Deep Agents adapter behind the same task/event/usage contract.
- Separate task-type allowlist; no direct draft writes; budget wrapper and wall-clock cap.
- Privacy and retention review for virtual filesystem/subagent state; tracing stays off.
- One live planning task, tests, feature flag and rollback.

Depends on extend-langgraph-to-builder-write-surfaces.
