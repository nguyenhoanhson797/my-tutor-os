---
primitive: note
preset: skill
title: Agent engine steering
tags:
- cto
- management
- agent
created: '2026-11-09T15:50:16Z'
updated: '2026-11-11T12:52:15Z'
about:
- '[[ship-the-mytutoros-course-native-learning-mvp]]'
description: Change the tool loop, LangGraph or Deep Agents engine only with a flag,
  allowlist, evidence and rollback.
version: 1
schema: 1
name: agent-engine-steering
---
# Agent engine steering

- Default engine: `tool_loop`. LangGraph is opt-in per task type; Deep Agents is a later third engine.
- The deterministic learning path must work with the provider down.
- Change protocol: flag, named task types, same allowlist/authorization/budget/events, live task, cost/latency, provider-down check and one-line rollback.
- No write surface on a new engine until ProposalRecorder and accept/discard mapping exist.
- No LangSmith/LangChain tracing by default; learner data needs privacy and retention review.
- Record the engine decision and keep `docs/20_AGENT_ENGINES.md` current.
- Never let an engine change expand scope, permissions, tool access or budgets by accident.
