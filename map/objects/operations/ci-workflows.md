---
type: object
cluster: operations
universe: live
status: verified
title: CI workflows
description: Root GitHub Actions workflows, audit allowlists and their shared path/command contract with check-pr.
entity: .github/workflows/ci.yml
verified: 2026-12-15
commit: 082f7c78a35cabfe23d40d2889c2cab756c7deed
---

# CI workflows

The GitHub Actions contract under `.github/workflows/`: `ci.yml` runs on pull requests, `v*` tags and manual dispatch for backend platform/i18n tests, api tests, core tests, bounded services tests, Windows-only backend arms, web gate, desktop tests and build-only images; `deploy-checks.yml`, `dependency-audit.yml` and `image-vulnerability-scan.yml` are manual workflows; `nightly-whole-tree.yml` runs scheduled report-only whole-tree tests. Audit allowlists and the npm audit gate script live under `.github/audit/` and `.github/scripts/`.

## Why this shape

Workflow jobs share the same product/factory paths and commands as the local `check-pr` gate, so PR checks and the local merge gate stay aligned: backend job runs ruff, Alembic single-head, `agent/tests/test_manifest.py`, map links/index check, platform + i18n pytest (with Postgres/Redis services), Redis integration; `backend-api` and `backend-core` split api/core tests into their own jobs, `backend-services` runs the bounded services subset, `backend-windows` runs Windows-only backend arms and `evals-pure` runs the pure agent eval slice on agent/eval PRs (non-required), all while branch protection is untouched; `web` runs `npm run check`; `desktop` runs Node and Python suites on Windows; `images` builds both production Dockerfiles on tags/dispatch (no push). Manual-only workflows separate advisory scanning and host-facing deploy validation from PR time. Map link/index checks were added to the backend job so `map/` and docs links stay green on every PR.

## Shape

- Triggers (`.github/workflows/ci.yml:1-17`): `pull_request` (`:5`), `push.tags: ["v*"]` (`:7-9`), `workflow_dispatch` (`:10`), read-only permissions (`:17`).
- Jobs: `backend` (`:20`) install product deps (`:60-69`), ruff (`:71-75`), alembic one head (`:77-86`), agent manifest test (`:88-89`), map links and generated indexes (`:91-95`), platform+i18n pytest (`:102-129`), redis integration (`:131-164`); `backend-api` (`:173`, pytest `:249-250`); `backend-core` (`:259`, pytest `:333-334`); `backend-services` (`:346`, bounded services subset `:418-419`); `backend-windows` (`:432`, Windows-only arms `:460-466`); `evals-pure` (`:473`, PR-only path-gated `:475`/`:482-492`, pure agent eval slice `:507-510`); `web` (`:512`, `npm run check` `:530-532`); `desktop` (`:534`, Node `:556-557`, Python `:563-564`); `images` (`:566-579`, tag/dispatch gated `:568`).
- Other workflows: `.github/workflows/deploy-checks.yml:12` `workflow_dispatch`, jobs validate shellcheck/watchdog/compose/Caddy (`:34-69`); `.github/workflows/dependency-audit.yml:12-14` manual, Python pip-audit (`:42-60`) + npm audit matrix; `.github/workflows/image-vulnerability-scan.yml:10-12` manual, scans API image context `monolith/application` / `monolith/deploy/Dockerfile.api` (`:30-31`); `.github/workflows/nightly-whole-tree.yml:11-14` schedule + dispatch, report-only whole tree.
- Allowlists `.github/audit/python-allowlist.txt`, `.github/audit/npm-allowlist.json`; gate script `.github/scripts/npm-audit-gate.mjs`. Nested `monolith/application/.github/workflows/` is ignored by GitHub (dormant) but read by `monolith/application/tests/test_release_workflow_guards.py`.

Citations: `.github/workflows/ci.yml:4-20`, `.github/workflows/ci.yml:60-164`, `.github/workflows/ci.yml:173-579`, `.github/workflows/deploy-checks.yml:12`, `.github/workflows/deploy-checks.yml:34-69`, `.github/workflows/dependency-audit.yml:12-14`, `.github/workflows/image-vulnerability-scan.yml:10-31`, `.github/workflows/nightly-whole-tree.yml:11-14`, `monolith/application/tests/test_release_workflow_guards.py:13-22`

## Connected to

- **owns:** PR/tag/manual workflow definitions, audit allowlists and audit gate script
- **owned-by:** repository root (contract, frozen path)
- **joins:** `pre-merge-gate` (local mirror), `deploy-stack` (images/deploy checks), `desktop-app` (desktop job), `monolith-application` (backend/web paths), `agent-manifest` (manifest drift test), process `ci-checks`
- **looks-like-but-is-not:** nested application `.github/workflows` (GitHub ignores it; test-guarded); local `check-pr` (does not run dependency-audit); `docs/operations/CI.md` claims workflows are manual-only while `ci.yml` triggers on PRs (stale doc)

## If you change this

- **Hits:** required status checks on PRs; `check-pr` parity when CI commands/paths change; path assumptions (`monolith/application`, `monolith/deploy`, `desktop`, `agent/tests`); map links/index step gates `map/`; audit allowlist changes affect dependency-audit; images job affected by Dockerfile changes; GitHub ignores nested workflows so do not rely on them.
- **Does not hit:** local runtime stack, production server deploy (workflow only builds images on tags/dispatch), `monolith/relay/` tests (no job yet).

## Surfaces

| Surface | Role |
|---|---|
| GitHub PRs | required and informational check runs |
| maintainers | manual dispatch workflows, audit allowlists |
| local gate | mirrors backend/web/desktop commands |

## See

- Source: `.github/workflows/ci.yml`
- Contract: `.github/CONTEXT.md`
