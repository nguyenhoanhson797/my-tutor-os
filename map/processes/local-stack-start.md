---
type: process
status: verified
title: local-stack-start
description: Start, inspect, restart or stop the local Windows developer stack from one checkout.
consumes: ["../objects/product/monolith-application.md", "../objects/operations/local-runtime.md"]
produces: ["../objects/product/backend-api-worker.md", "../objects/product/web-app.md"]
verified: 2026-12-15
commit: 082f7c78a35cabfe23d40d2889c2cab756c7deed
---

# local-stack-start

Starting the MyTutorOS local stack on Windows with `pwsh monolith/runtime/mtos.ps1 start` (plus `restart`, `status`, `stop`, `reset`), from a checkout that has `platform.env` names set.

## Input → Movement → Output

The input is a repository checkout, Docker Desktop, `platform.env` with the required variable names, and the chosen action. The movement starts Docker/Compose dependencies, runs Alembic migrations, starts hidden API, worker and web processes, waits for readiness and prints the status table (with restart reloading only API and worker). The output is a running local stack on the configured/fallback ports with logs under ignored `monolith/runtime/logs/`.

## Why this shape

The worker must run with the agent gateway and the web dev server must run with `--webpack`, so starting pieces by hand silently breaks agent jobs or the dev server. `start` is idempotent and leaves anything already listening/running alone; `restart` exists to pick up backend changes without restarting Docker/web. Missing `platform.env` names stop the run by name only — values are never printed.

## Steps

1. Resolve ports (falling back when Windows excludes a default) and action (`start`/`restart`/`status`/`stop`/`reset`/`check-pr`): `monolith/runtime/mtos.ps1:11`, `:33-45`, `:160`.
2. Check Docker is running and start Docker Desktop when present: `monolith/runtime/mtos.ps1:493-504`.
3. Bring up Compose services `postgres`, `redis`, `mailpit`, plus `minio` only when an S3 endpoint is configured; note ClamAV is optional and not started by default: `monolith/runtime/mtos.ps1:505-527`; services in `monolith/runtime/compose.yaml`.
4. Run Alembic `upgrade head`; a migration failure stops before API/web start so they cannot run against an old schema: `monolith/runtime/mtos.ps1:462-474`, `:528`.
5. Start the API hidden, wait for readiness, then the worker with the agent gateway (skipped if API failed), then the web dev server with `--webpack`: `monolith/runtime/mtos.ps1:529-553`.
6. Print status (ports + missing env names); `status` is read-only, `restart` reloads only API/worker, `stop` ends only this repo's processes and Compose services: `monolith/runtime/mtos.ps1:259-312`, `:621`; `monolith/runtime/README.md:10-57`.

Citations: `monolith/runtime/mtos.ps1:11`, `monolith/runtime/mtos.ps1:33-45`, `monolith/runtime/mtos.ps1:462-474`, `monolith/runtime/mtos.ps1:485-555`, `monolith/runtime/README.md:10-57`

## If you change this

- **Hits:** `objects/operations/local-runtime.md` scripts and tests (`mtos.tests.ps1`), runtime README, process `pre-merge-gate` entry; port/process assumptions shared with desktop's reserved ports.
- **Does not hit:** production Compose/deploy stack, landing site, relay service; it does not deploy or publish anything.

## Surfaces

| Surface | Role |
|---|---|
| developer | runs start/restart/status/stop/reset |
| Docker Compose | provides local Postgres, Redis, Mailpit, optional MinIO/ClamAV |
| API/worker/web child processes | run hidden with logs under `monolith/runtime/logs/` |

## See

- Objects: [`local-runtime`](../objects/operations/local-runtime.md), [`monolith-application`](../objects/product/monolith-application.md)
- Source: `monolith/runtime/mtos.ps1`
- Detail: `monolith/runtime/README.md`
