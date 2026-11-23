---
primitive: item
preset: scope
title: Agent runtime
tags:
- scope
created: '2026-11-16T18:04:33Z'
updated: '2026-11-16T18:04:33Z'
picture_role: scope
status: proposed
priority: must
part_of:
- '[[ship-the-mytutoros-three-repo-portfolio]]'
---
Build mytutoros-agent on LangChain and LangGraph as a separate deployable: threads, runs, SSE, Postgres checkpointer, jobs, metering and the capability host. It reaches product data only through BE HTTP and MCP, never through the BE database.