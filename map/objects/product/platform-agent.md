---
type: object
cluster: product
universe: live
status: verified
title: platform agent
description: Tutor and course-builder agent inside the backend: task queue, engines, tools, policy and limits.
entity: monolith/application/mytutoros/platform/agent/
verified: 2026-12-15
commit: 082f7c78a35cabfe23d40d2889c2cab756c7deed
---

# Platform agent

The product's tutor and course-builder agent in `monolith/application/mytutoros/platform/agent/`: HTTP task routes, a PostgreSQL task/event log, staged draft proposals, engine adapters, tools, policy, spend/run limits and BYOK provider handling.

## Why this shape

Agent runs are asynchronous tasks in PostgreSQL with an append-only event log that the web app reads over Server-Sent Events, so the API enqueues/policies and the worker executes without holding an HTTP request open. Course changes are staged as draft proposals and validated instead of written directly by the model. The live agent is this folder; `mytutoros/agents/` is legacy capability code and root `agent/` is only the exam manifest/map.

## Shape

- HTTP routes: task create/list/stream/cancel and activity/status in `router.py` (`monolith/application/mytutoros/platform/agent/router.py:24`, `:94`, `:120`, `:155`, `:240`, `:292`); settings/provider routers sit beside it.
- Tables in `models.py`: tasks `platform_agent_tasks` (`:27-28`), conversations (`:55-64`), draft proposals (`:84-97`), model settings/prices, backend prefs and provider profiles/models.
- Worker dispatch in `tasks.py` builds tools (`:1199-1216`), resolves the engine (`:1218-1234`), traces the run and invokes deepagents, LangGraph or the tool loop (`:1242-1318`). `engine_name()` returns deepagents unless `PLATFORM_AGENT_ENGINE` selects `loop`/`tool_loop`/`langgraph` (`monolith/application/mytutoros/platform/agent/deepagents_runner.py:167-179`); note `monolith/application/mytutoros/platform/config.py:194-196` still defaults its settings field to `tool_loop` while dispatch uses `deepagents_runner` — dispatch wins for the worker.
- Policy/security/limits files include `policy.py`, `call_guard.py`, `network_guard.py`, `keyvault.py`, `run_limits.py`, `spend_limits.py`, `turn_credentials.py`; provider keys are stored encrypted and read from keyvault, not `platform.env`.
- A2UI catalog file is `a2ui-standard-catalog.json` beside `a2ui.py` (`:4-5`, `:227`); its paired copy in `docs/contracts/` is synced by `web/scripts/export-a2ui-catalog.mjs`.

Citations: `monolith/application/mytutoros/platform/agent/router.py:120`, `monolith/application/mytutoros/platform/agent/models.py:27-97`, `monolith/application/mytutoros/platform/agent/tasks.py:1199-1234`, `monolith/application/mytutoros/platform/agent/tasks.py:1266-1318`, `monolith/application/mytutoros/platform/agent/deepagents_runner.py:167-179`, `monolith/application/mytutoros/platform/config.py:191-199`, `monolith/application/mytutoros/platform/agent/a2ui.py:4-5`

## Connected to

- **owns:** agent turns, task/event log, proposals, agent settings/provider profiles, A2UI surfaces catalog
- **owned-by:** `monolith-application`; executed through `backend-api-worker`
- **joins:** `web-app` (SSE/activity UI), `agent/` (exam manifest lists agent paths), `docs` contracts/catalog pair, domain nouns `courses-learning`/`memory-knowledge`/`jobs-worker` (stubs)
- **looks-like-but-is-not:** root `agent/` exam map (not code); `mytutoros/agents/` legacy capability pipelines; `mytutoros/runtime/agentic/` shared upstream runtime; `monolith/relay/`

## If you change this

- **Hits:** API agent routes and policy; worker task dispatch; Alembic migrations if models change; `web/` agent UI/SSE clients; `agent/tools/manifest.py` + `agent/MANIFEST.md` (many paths match agent scope); A2UI catalog pair when tools/schema change; CI backend tests (`tests/platform`, `tests/api`) and `check-pr`; production image (package copied).
- **Does not hit:** `landing/`, `monolith/relay/`, `monolith/deploy` Compose/Caddy files except rebuilding the API image; unrelated docs except manifest-included docs paths.

## Surfaces

| Surface | Role |
|---|---|
| `web/` agent UI | POST tasks, read SSE events, accept/discard proposals |
| worker process | leases and runs tasks through the selected engine |
| PostgreSQL | tasks, events, proposals, settings, prices |
| model providers / Langfuse | provider calls (BYOK) and tracing |
| `agent/` exam manifest + CI tests | index and verify agent paths |

## See

- Source: `monolith/application/mytutoros/platform/agent/tasks.py`
- Contract: `monolith/application/CONTEXT.md`
- Detail: `agent/README.md`
