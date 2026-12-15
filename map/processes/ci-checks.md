---
type: process
status: verified
title: ci-checks
description: GitHub Actions PR/tag/manual checks across backend, web, desktop and build-only images.
consumes: ["../objects/operations/ci-workflows.md", "../objects/product/monolith-application.md", "../objects/product/web-app.md", "../objects/product/desktop-app.md"]
produces: []
verified: 2026-12-15
commit: 082f7c78a35cabfe23d40d2889c2cab756c7deed
---

# ci-checks

Running the repository's GitHub Actions checks: `ci.yml` on pull requests, `v*` tags and manual dispatch, plus the manual deploy/dependency/image-scan workflows and scheduled nightly whole-tree run.

## Input → Movement → Output

The input is a GitHub event (PR, `v*` tag push, manual dispatch, or nightly schedule) at a repo commit. The movement checks out the repo and runs isolated jobs: backend platform/i18n tests (with Postgres/Redis services, ruff, Alembic one-head, agent manifest test, map links/index check), separate api/core backend jobs, the bounded services subset, Windows-only backend arms and the non-required pure agent eval slice on agent/eval PRs, the web `npm run check` gate, Windows desktop Node/Python suites, and build-only production images on tags/dispatch; manual workflows handle deploy-file validation, dependency audits and Trivy image scan separately. The output is check runs/status on GitHub plus workflow artifacts/logs.

## Why this shape

Jobs mirror the local pre-merge gate commands and path assumptions so CI and `check-pr` agree, while keeping slow/specialized work out of the required PR path: backend-api, backend-core, backend-services and backend-windows are split out and not yet required; dependency-audit and deploy-checks are manual because they query live advisory databases or validate host-facing files; image scanning is manual; nightly runs the whole pytest tree report-only. GitHub ignores the nested `monolith/application/.github/workflows/` directory, so those workflows cannot run; they are guarded by a test instead. CI paths are repo-root-relative.

## Steps

1. Trigger and permissions: `.github/workflows/ci.yml:1-17` — `pull_request`, `push.tags: v*`, `workflow_dispatch`, contents read.
2. Backend job: install locked product deps (`.github/workflows/ci.yml:60-69`), ruff check/format (`:71-75`), Alembic one head (`:77-86`), agent manifest test (`:88-89`), map links + generated index check (`:91-95`), platform + i18n pytest (`:127-129`), redis integration (`:131-164`): `.github/workflows/ci.yml:20-164`.
3. Split backend jobs: `backend-api` runs `pytest -q monolith/application/tests/api` (`.github/workflows/ci.yml:173-250`); `backend-core` runs `pytest -q monolith/application/tests/core` (`:259-334`); `backend-services` runs the bounded services subset (`:346-419`); `backend-windows` runs the Windows-only backend arms (`:432-466`).
4. Web and desktop jobs: `web` installs npm and runs `npm run check` (`.github/workflows/ci.yml:512-532`); `desktop` runs `node --test tests/*.test.js` and Python unittest on Windows (`:534-564`).
5. Non-required eval job: `evals-pure` runs only on PRs that touch agent/eval paths or `ci.yml`, running the pure agent eval slice (`.github/workflows/ci.yml:473-510`).
6. Images job: only on `workflow_dispatch` or tag refs, builds both Dockerfiles without pushing: `.github/workflows/ci.yml:566-579`.
7. Manual/scheduled workflows: `.github/workflows/deploy-checks.yml:12-69`, `.github/workflows/dependency-audit.yml:12-60`, `.github/workflows/image-vulnerability-scan.yml:10-31`, `.github/workflows/nightly-whole-tree.yml:11-14`.

Citations: `.github/workflows/ci.yml:4-20`, `.github/workflows/ci.yml:60-164`, `.github/workflows/ci.yml:173-579`, `.github/workflows/deploy-checks.yml:12-69`, `.github/workflows/dependency-audit.yml:12-14`, `.github/workflows/image-vulnerability-scan.yml:10-31`, `.github/workflows/nightly-whole-tree.yml:11-14`

## If you change this

- **Hits:** `objects/operations/ci-workflows.md` and workflow files; required PR checks; `check-pr` parity when commands/paths change; map links/index gate on `map/`; audit allowlists for dependency-audit; Dockerfiles for images job.
- **Does not hit:** local dev stack behavior, production deployment, `monolith/relay/` tests (no CI job yet); nested application workflows are dormant.

## Surfaces

| Surface | Role |
|---|---|
| GitHub PRs and tags | trigger check runs |
| maintainers | dispatch manual workflows and update allowlists |
| local `check-pr` | mirrors subset of checks |

## See

- Objects: [`ci-workflows`](../objects/operations/ci-workflows.md), [`monolith-application`](../objects/product/monolith-application.md)
- Source: `.github/workflows/ci.yml`
- Contract: `.github/CONTEXT.md`
