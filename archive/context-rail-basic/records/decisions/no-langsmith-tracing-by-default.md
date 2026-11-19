---
primitive: record
preset: decision
title: No LangSmith tracing by default
tags:
- decision
- cto
- privacy
- agent
id: 01M70D7RFFVAGHTDPEPSES2K17
kind: decision
at: '2026-11-09T15:01:13Z'
actor: human
about:
- add-the-langgraph-agent-engine
data: {}
digest: 3afacb7ad23b6ac7a1d70ebdd0aaaa4ed7478079570ab336db0e8c32b2f22724
---
Choice: LangSmith/LangChain tracing stays off in every supplied Compose profile. LANGCHAIN_TRACING_V2=false and LANGSMITH_TRACING=false are explicit in compose.prod.yaml and compose.managed.yaml.

Rationale: LangGraph prompts contain authorized learner context, notes and conversation history. Exporting them to a third-party trace service needs a privacy review, retention decision and data-processing basis, none of which exists.

Consequences: enabling tracing is an explicit reviewed change, not an operator convenience. The same rule applies to any future Deep Agents adapter.
