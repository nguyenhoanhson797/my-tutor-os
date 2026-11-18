---
primitive: item
preset: component
title: Agent runtime
status: running
tags:
- component
created: '2026-11-17T05:15:01Z'
updated: '2026-11-17T05:15:01Z'
store: ../mytutoros-agent/context-rail
---
# Agent runtime

## Store

- Child store: `../mytutoros-agent/context-rail`
- Repository: `C:\Users\LENOVO\Desktop\mytutoros-agent`
- Branch in flight: `feat/agent-foundation`

## Contracts and Boundaries

- Owns its own Postgres database (threads, runs, checkpoints, jobs, job events, usage)
  and Redis (locks, quotas, wake-ups).
- Reaches product data only through BE REST internal routes and BE MCP tools, with a
  service token or a delegated token minted by BE.
- Produces the Agent API and SSE stream: threads, runs, jobs, capabilities and internal
  export/delete/consolidation routes.
- Never reads or writes the BE product database. It does not serve product assets.
- Model-visible tools are allowlisted per capability; course writes are proposals the
  creator accepts in the BE.

## Current State

- P4 foundation is built and locally verified (`d5b54a2`): 323 tests, live BE-to-Agent
  HTTP E2E, Docker production smoke, fenced checkpointer, GDPR export/delete.
- A separate-model final review of `d5b54a2` is still pending; the branch is not merged.
- P5 parity and security, live BE `/mcp` (not the fake), and the live LLM smoke remain.
