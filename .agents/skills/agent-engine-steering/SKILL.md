---
name: agent-engine-steering
description: Change the tool loop, LangGraph or Deep Agents engine only with a flag,
  allowlist, evidence and rollback.
---
<!-- CONTEXT-RAIL-START -->
<!-- digest: sha256:b79fa862f02567912a23469dc3305a0040c02000e911711552efaea1d6431775 -->
# Agent engine steering

- Default engine: `tool_loop`. LangGraph is opt-in per task type; Deep Agents is a later third engine.
- The deterministic learning path must work with the provider down.
- Change protocol: flag, named task types, same allowlist/authorization/budget/events, live task, cost/latency, provider-down check and one-line rollback.
- No write surface on a new engine until ProposalRecorder and accept/discard mapping exist.
- No LangSmith/LangChain tracing by default; learner data needs privacy and retention review.
- Record the engine decision and keep `docs/20_AGENT_ENGINES.md` current.
- Never let an engine change expand scope, permissions, tool access or budgets by accident.
<!-- CONTEXT-RAIL-END -->
