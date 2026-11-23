---
primitive: record
preset: decision
title: Keep the Python core and React frontend
tags:
- decision
- cto
- architecture
id: 01M70D7EW0QCHBYADC3XH0A57E
kind: decision
at: '2026-11-09T15:01:04Z'
actor: human
about:
- ship-the-lumalearn-course-native-learning-mvp
data: {}
digest: 42421b5eeeaab699afebcb3f7c306dd3d33a74aeea37e804f57b60163974c499
---
Context: the owner asked whether the core backend is good enough to scale and proposed React/TypeScript plus Node + Python, with LangChain/Deep Agents for the agent layer.

Choice: keep the Python FastAPI/PostgreSQL/worker core and the React/TypeScript Next.js frontend. Node stays the web/BFF tier only; there is no second CRUD backend and no domain rewrite.

Rationale: the measured scaling constraints are catalog query design, indexes, connection pooling, local file authorities, synchronous email/scanning and missing load evidence. A Node rewrite does not fix any of them and would duplicate auth, deployment, observability and failure modes. The Python core already has 56 tables, 137 platform routes, transactional workflows, durable SKIP LOCKED jobs and real integration tests.

Consequences: new domain services stay Python. LangGraph/Deep Agents adapters stay Python behind AgentTaskHandler. Revisit only if a measured requirement cannot be met in Python.
