---
primitive: item
preset: component
title: Agent runtime
status: running
tags:
- component
created: '2026-11-17T05:15:01Z'
updated: '2026-11-17T05:15:01Z'
store: mytutoros-agent/context-rail
---
# Agent runtime

## Store

- Child store: `mytutoros-agent/context-rail`
- Repository: `C:\Users\LENOVO\Desktop\my-tutor-os\mytutoros-agent`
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

- P4 foundation is built (`d5b54a2`). The first separated review rejected it for a
  recreated-thread fencing path and an erasure retry gap; both are fixed in `196b09d`
  with regression tests.
- The strict non-live suite passes on `feat/agent-foundation` (`325 passed, 2 deselected`)
  and ruff/format are clean. The fix commit still needs a fresh separated review and a
  local merge; the branch is not pushed.
- P5 parity and security, live BE `/mcp` (not the fake), and the live LLM smoke remain.
