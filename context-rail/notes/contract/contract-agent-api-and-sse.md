---
primitive: note
preset: contract
title: Contract — Agent API and SSE
tags:
- contract
created: '2026-11-17T05:15:29Z'
updated: '2026-11-17T05:15:29Z'
---
# Contract — Agent API and SSE

## Scope

The Agent service contract the FE consumes and the BE calls for internal operations.

## Terms

- Routes: `/agent/health`, `/agent/ready`, `/agent/capabilities`, `/agent/threads`,
  `/agent/threads/{id}/runs`, `/agent/jobs/{id}`, `/agent/jobs/{id}/events`,
  `/agent/jobs/{id}/cancel`, `/agent/internal/users/{id}/export|delete`,
  `/agent/internal/consolidations` and the knowledge internal routes.
- SSE events: `metadata`, `step`, `tool_call`, `progress`, `tool_result`, `token`, `done`,
  `error`, plus `question`, `citation`, `job`, `artifact`. `tool_call` and `tool_result`
  carry name, id and status only, never arguments or result text.
- Persisted frames and interactive run frames carry `id: <id_hex32>-<seq>`. Non-persisted
  synthetic gap-recovery and terminal fallback frames omit the `id:` line so
  `EventSource.lastEventId` never moves backward. This reconciliation is proposed for
  owner approval in `docs/superpowers/decisions/2026-11-15-agent-foundation-contract-reconciliation.md`.
- Streams close when the token expires; reconnect re-checks the token and ownership. At
  most three open streams per user. Tokens never go in query strings.
- One run per thread and one interactive run per user across replicas, with Redis locks,
  heartbeat and fencing.

## Evidence

- `docs/contracts/02-agent-api.md`
- Agent `app/routers/runs.py`, `app/services/streaming.py`, `app/core/fenced_checkpointer.py`.
