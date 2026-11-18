---
primitive: item
preset: risk
title: LangGraph tracing privacy risk
status: todo
tags:
- risk
- phase-2
- agent
- privacy
created: '2026-11-09T15:01:28Z'
updated: '2026-11-09T15:01:28Z'
part_of:
- '[[personal-learning-loop]]'
severity: medium
---
Trigger: LangChain/LangGraph can export traces when LANGCHAIN_TRACING_V2 or LANGSMITH_TRACING is enabled.

Impact: learner prompts, notes and conversation history leave the platform.

Mitigation: explicit false in both Compose profiles; no LangSmith key in production; opt-in only after a privacy and retention review. The same rule applies to a future Deep Agents adapter.
