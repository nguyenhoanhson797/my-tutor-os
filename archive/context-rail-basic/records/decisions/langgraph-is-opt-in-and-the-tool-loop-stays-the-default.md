---
primitive: record
preset: decision
title: LangGraph is opt-in and the tool loop stays the default
tags:
- decision
- cto
- agent
id: 01M70D7N157V6MNJZT6B6G0QDK
kind: decision
at: '2026-11-09T15:01:10Z'
actor: human
about:
- add-the-langgraph-agent-engine
data: {}
digest: 2d46c0ea81122f3384b8fd9ef0d016f6c247dee8b9b7f5db9481e461cc480ad3
---
Choice: PLATFORM_AGENT_ENGINE=tool_loop remains the default. PLATFORM_AGENT_ENGINE=langgraph routes only the task types named in PLATFORM_AGENT_LANGGRAPH_TASKS; home_chat is the first surface. Write surfaces stay on the tool loop until LangGraph maps tool operations into the existing ProposalRecorder and accept/discard flow.

Rationale: home_chat is read-only except for staged memory.remember and has a live success record (adapter_version=langgraph-v1, tool_call -> tool_result -> content). Builder writes need proposal mapping before an alternative engine may touch them. The default protects the deterministic product and gives a one-line rollback.

Consequences: Deep Agents, if added, is a third engine behind the same AgentTaskHandler contract, not a replacement for quotas, approvals or the task table.
