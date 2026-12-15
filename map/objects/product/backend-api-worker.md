---
type: object
cluster: product
universe: live
status: verified
title: backend API and worker
description: FastAPI API and background worker, composed from the same backend and shipped in one image.
entity: monolith/application/mytutoros/app/platform_agent.py
verified: 2026-12-15
commit: 082f7c78a35cabfe23d40d2889c2cab756c7deed
---

# Backend API and worker

The product's two backend processes: the FastAPI API and the background worker, both composed from `mytutoros/` and served from one production image with different commands.

## Why this shape

`mytutoros/app/platform_agent.py` is the composition root that builds the private upstream turn host and injects it into the platform agent gateway, then exposes the same platform app factory (`create_app`) and worker entry (`worker_main`). The API and worker share domain code and PostgreSQL, but the worker must run with the agent gateway or queued agent jobs never execute; one image keeps API and worker code in lockstep.

## Shape

- `open_turn_host` (`monolith/application/mytutoros/app/platform_agent.py:14-36`) builds the private turn host; `agent_gateway` (`:39-41`) reads policy/provider from the server environment; `create_app` (`:44-48`) injects the gateway; `worker_main` (`:51-54`) calls `mytutoros.platform.worker.main`.
- Platform app factory `create_app` (`monolith/application/mytutoros/platform/app.py:105-144`) validates the agent engine setting and mounts the agent router with the app gateway (`:277-283`).
- Production image builds from `monolith/application` context (`monolith/deploy/compose.prod.yaml:64-67`) and runs the API as `uvicorn mytutoros.app.platform_agent:create_app --factory` (`:69-78`); the image default CMD is the same (`monolith/deploy/Dockerfile.api:56`).
- Local runtime starts API and worker as separate scripts (`monolith/runtime/mtos.ps1:529-548`); `Start-PlatformWorker.ps1` starts the worker with the agent gateway via `Run-PlatformWorker.py`.

Citations: `monolith/application/mytutoros/app/platform_agent.py:1-6`, `monolith/application/mytutoros/app/platform_agent.py:44-54`, `monolith/application/mytutoros/platform/app.py:105-144`, `monolith/application/mytutoros/platform/app.py:277-283`, `monolith/deploy/Dockerfile.api:56`, `monolith/runtime/mtos.ps1:529-548`

## Connected to

- **owns:** process entry points for API and worker; uses `platform-agent` through the gateway
- **owned-by:** `monolith-application`
- **joins:** `deploy-stack` (build context, image command), `local-runtime` (start scripts), `platform-agent` (turn dispatch in worker), `web-app` and `desktop-app` (clients)
- **looks-like-but-is-not:** the CLI (`mytutoros_cli/`) or legacy `mytutoros/agents/` pipelines; not the separate mail relay service

## If you change this

- **Hits:** both API and worker process entry points; `monolith/deploy/Dockerfile.api` CMD/COPY roots; production compose commands; `monolith/runtime/Start-PlatformApi.ps1`, `Start-PlatformWorker.ps1`, `Run-PlatformWorker.py`; desktop staged runtime (`APP_PATHS`); CI backend jobs and `check-pr`.
- **Does not hit:** `landing/`, `monolith/relay/`, or the static map; worker-only changes still don't change the web build output by themselves.

## Surfaces

| Surface | Role |
|---|---|
| `web/` browser client | reads/writes HTTP + SSE |
| `desktop/` shell | starts and proxies the local API/worker |
| PostgreSQL / Redis | persist state and coordinate jobs |
| CI and `check-pr` | start/verify backend behavior in tests |

## See

- Source: `monolith/application/mytutoros/app/platform_agent.py`
- Contract: `monolith/application/CONTEXT.md`
