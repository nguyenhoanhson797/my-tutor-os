---
type: object
cluster: operations
universe: live
status: verified
title: local runtime
description: Windows local dev stack tooling in monolith/runtime: mtos.ps1 start/restart/status/stop/reset plus helper scripts and compose deps.
entity: monolith/runtime/mtos.ps1
verified: 2026-12-15
commit: 082f7c78a35cabfe23d40d2889c2cab756c7deed
---

# local runtime

The developer tooling in `monolith/runtime/` (mainly `mtos.ps1`) that runs the MyTutorOS product locally on Windows with real PostgreSQL/Redis/Mailpit (and optional MinIO/ClamAV) via Docker, plus the local pre-merge gate entry. Detailed reference is `monolith/runtime/README.md`.

## Why this shape

`mtos.ps1` is one PowerShell entry point with actions `start`, `restart`, `status`, `stop`, `reset`, `check-pr` (`monolith/runtime/mtos.ps1:1-9`, `:11`). `start` is idempotent: it leaves anything already listening or running alone, runs Compose deps, Alembic migrations, hidden API/worker/web processes, waits for readiness and prints status; that is why `restart` exists to reload only API and worker on new backend code. It never prints values from `platform.env`, only variable names (`:9`), and resolves fallback ports when Windows excludes a default port (`:33-41`, `:160`). Starting pieces by hand is forbidden because the worker needs the agent gateway and the web dev server needs `--webpack`.

## Shape

- Actions and guards: `ValidateSet('start','restart','status','stop','reset','check-pr')` (`monolith/runtime/mtos.ps1:11`); status prints resolved ports and missing env names (`:259-312`, action dispatch `:621`); `check-pr` delegates to `check-pr.ps1` (`:585-594`).
- Start pipeline (`Invoke-MtosStart`, `:485-555`): 1 Docker (`:493-504`), 2 Compose postgres/redis/mailpit (+minio when configured) (`:505-527`), 3 Alembic head via `Invoke-MtosMigrate` (`:462-474`, `:528`), 4 API (`:529-541`), 5 worker with agent gateway (`:543-548`), 6 web with `--webpack` (`:549-553`).
- Compose services and ports live in `monolith/runtime/compose.yaml` (`services`: postgres, redis, minio, mailpit, clamav); default ports are web 53000, API 58000, Mailpit 58025, Postgres 55432, Redis 56379, MinIO 59300 (`monolith/runtime/mtos.ps1:37-41`; README table `:45-55`).
- Logs go to ignored `monolith/runtime/logs/`; port state to ignored `monolith/runtime/state/ports.json` (`:29-31`). Tests: `mtos.tests.ps1`, `check-pr-decisions.tests.ps1`, `check-pr-env.tests.ps1`, `check-pr-vitest.tests.ps1`.

Citations: `monolith/runtime/mtos.ps1:1-11`, `monolith/runtime/mtos.ps1:33-45`, `monolith/runtime/mtos.ps1:160`, `monolith/runtime/mtos.ps1:462-474`, `monolith/runtime/mtos.ps1:485-555`, `monolith/runtime/mtos.ps1:585-594`, `monolith/runtime/compose.yaml:2-79`, `monolith/runtime/README.md:10-57`

## Connected to

- **owns:** local stack orchestration scripts, runtime compose file, local test scripts and pre-merge entry
- **owned-by:** repository root (factory, frozen path)
- **joins:** `monolith-application` and `web-app` (processes it starts), `pre-merge-gate` (check-pr delegation), process `local-stack-start`
- **looks-like-but-is-not:** `monolith/deploy/` production stack (separate Compose project, no dev server); desktop app runtime (own ports/data home, staged runtime, not a dev stack)

## If you change this

- **Hits:** `mtos.tests.ps1` and `check-pr-*.tests.ps1`; `monolith/runtime/README.md`; `check-pr` invocation/behavior; paths in `mtos.ps1` are self-relative but product/desktop port assumptions (`:37-41`) and process matching (`Get-RepoProcess`) matter; any change to `platform.env` variable-name handling also hits runtime README/start behavior.
- **Does not hit:** production compose/deploy scripts, `landing/`, `monolith/relay/`, API/worker behaviour except via what the scripts launch.

## Surfaces

| Surface | Role |
|---|---|
| developer on Windows PowerShell 7 | runs start/restart/status/stop/reset |
| Docker Compose dependencies | provide Postgres, Redis, Mailpit, optional MinIO/ClamAV |
| API/worker/web child processes | run hidden with logs under `monolith/runtime/logs/` |
| `check-pr` | local merge gate entry |

## See

- Source: `monolith/runtime/mtos.ps1`
- Contract: `monolith/runtime/CONTEXT.md`
- Detail: `monolith/runtime/README.md`
