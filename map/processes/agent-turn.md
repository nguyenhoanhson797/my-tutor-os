---
type: process
status: verified
title: agent-turn
description: Learner or builder request becomes an agent task, runs through the worker engine and returns events/proposals.
consumes: ["../objects/product/platform-agent.md", "../objects/product/backend-api-worker.md", "../objects/product/web-app.md"]
produces: ["../objects/product/platform-agent.md"]
verified: 2026-12-15
commit: 082f7c78a35cabfe23d40d2889c2cab756c7deed
---

# agent-turn

One tutor or course-builder agent turn: the web app posts a task to the API, the worker runs it through the selected engine with tools/policy/limits/credentials, and the web app reads streamed events and any staged draft proposal.

## Input → Movement → Output

The input is a signed-in person's message, task type, course/learner context and the agent/provider settings, posted as a task via `POST /api/v1/agent/tasks`. The movement stores the task and event log in PostgreSQL, lets the worker lease and run it through deepagents (default), opt-in LangGraph or the tool loop with scoped tools, budget/usage limits, policy gates and a per-run trace, staging course changes as draft proposals instead of applying them directly. The output is appended events streamed over SSE (`/agent/tasks/{id}/events|stream`), activity rows, usage accounting and an optional draft proposal for a person to accept or discard.

## Why this shape

Tasks + append-only event log in PostgreSQL let the API enqueue/policy and the worker execute asynchronously while the browser replays SSE; staged draft proposals keep model output from mutating courses directly. BYOK provider credentials are decrypted from the keyvault per turn (`turn_credentials.py`), not stored in `platform.env`. Engine selection lives in the worker dispatch (`tasks.py`): deepagents is the default, `loop`/`tool_loop` and opt-in LangGraph are explicit alternatives; `PlatformSettings.agent_engine` still defaults to `tool_loop` in `monolith/application/mytutoros/platform/config.py:194-196` while dispatch uses `engine_name()` — the dispatch path is what runs.

## Steps

1. Web client submits a task to the API: `POST /agent/tasks` and read/cancel/stream routes in `monolith/application/mytutoros/platform/agent/router.py:94`, `:120`, `:155`, `:240`, `:292`; task rows in `monolith/application/mytutoros/platform/agent/models.py:27-28`.
2. Policy/model resolution runs before work: `policy.py` (`AgentPolicy`), `settings_service.py`/`model_settings.py`, `keyvault.py`; API and worker share the gateway built by `monolith/application/mytutoros/app/platform_agent.py:39-41`.
3. The worker dispatches the task: resolve tools (`monolith/application/mytutoros/platform/agent/tasks.py:1199-1216`), build the budget (`:1217`), pick engine (`:1218-1234`) — `engine_name()` defaults to deepagents (`monolith/application/mytutoros/platform/agent/deepagents_runner.py:167-179`), LangGraph only when configured for the task (`monolith/application/mytutoros/platform/agent/langgraph_runner.py:71-90`) — and run the selected engine under tracing (`monolith/application/mytutoros/platform/agent/tasks.py:1242-1318`).
4. Engine calls tools scoped to the task type; tools stage writes/proposals and emit events; A2UI surface id is minted server-side when enabled (`monolith/application/mytutoros/platform/agent/tasks.py:1194-1198`); limits guard calls/spend (`run_limits.py`, `spend_limits.py`, `call_guard.py`).
5. Run results/proposals persist and clients read the event stream and activity: `monolith/application/mytutoros/platform/agent/router.py:155-182`, `monolith/application/mytutoros/platform/agent/router.py:240-320`; draft proposals table `monolith/application/mytutoros/platform/agent/models.py:84-97`.

Citations: `monolith/application/mytutoros/platform/agent/router.py:120`, `monolith/application/mytutoros/platform/agent/router.py:155-240`, `monolith/application/mytutoros/platform/agent/models.py:27-97`, `monolith/application/mytutoros/platform/agent/tasks.py:1199-1234`, `monolith/application/mytutoros/platform/agent/tasks.py:1242-1318`, `monolith/application/mytutoros/platform/agent/deepagents_runner.py:167-179`, `monolith/application/mytutoros/platform/agent/langgraph_runner.py:71-90`, `monolith/application/mytutoros/platform/config.py:191-199`

## If you change this

- **Hits:** `objects/product/platform-agent.md` routes/models/tools/policy/limits; web agent UI and SSE handling; migrations for agent tables; agent manifest paths (`agent/MANIFEST.md`); A2UI catalog pair if surfaces/tools change; backend tests (`tests/platform`, `tests/api`); tracing/usage/spend settings.
- **Does not hit:** `landing/`, `monolith/relay/` (unless the task sends mail), or `monolith/deploy` files except image rebuild; legacy `mytutoros/agents/` pipelines are not this flow.

## Surfaces

| Surface | Role |
|---|---|
| `web/` agent UI | writes task, reads events, accepts/discards proposals |
| API process | enqueues tasks and serves SSE |
| worker process | leases and executes the turn |
| PostgreSQL / provider API / Langfuse | state, model calls, traces |

## See

- Objects: [`platform-agent`](../objects/product/platform-agent.md), [`backend-api-worker`](../objects/product/backend-api-worker.md), [`web-app`](../objects/product/web-app.md)
- Source: `monolith/application/mytutoros/platform/agent/tasks.py`
- Detail: `agent/README.md`
