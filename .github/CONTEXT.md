# .github — CI workflows and audit contracts

**Job:** Root GitHub Actions workflows, advisory allowlists and audit gate script. CI jobs and
`check-pr` share the same path assumptions and commands.

## Inputs

- `.github/workflows/ci.yml`
- `.github/workflows/deploy-checks.yml`
- `.github/workflows/dependency-audit.yml`
- `.github/workflows/image-vulnerability-scan.yml`
- `.github/workflows/nightly-whole-tree.yml`
- `.github/audit/python-allowlist.txt`
- `.github/audit/npm-allowlist.json`
- `.github/scripts/npm-audit-gate.mjs`
- `monolith/runtime/check-pr-decisions.ps1`

## Rules

- `ci.yml` runs on `pull_request`, on `v*` tag pushes and on `workflow_dispatch`. Jobs:
  `backend` (ruff, alembic single head, agent manifest test, map links/index check, platform/i18n
  pytest, Redis integration), `backend-api`, `backend-core`, `backend-services` (bounded services
  subset), `backend-windows` (Windows-only backend arms), `web` (`npm run check`), `desktop`
  (Node + Python suites), `images` (build-only Docker builds on tags/dispatch). The split backend
  jobs and lanes are not required checks yet.
- `deploy-checks.yml`, `dependency-audit.yml` and `image-vulnerability-scan.yml` are
  `workflow_dispatch` manual workflows; `nightly-whole-tree.yml` also runs on schedule and is
  report-only. (Some older docs describe all workflows as manual-only; `ci.yml` is the live
  contract.)
- Nested `monolith/application/.github/workflows/` is ignored by GitHub (dormant) but read by
  `monolith/application/tests/test_release_workflow_guards.py` — do not delete or move it.
- Workflows hardcode monolith/application, monolith/deploy, desktop, agent/tests and audit
  paths; moving any of them requires editing the workflow and `check-pr` in the same change.
- Accepted dependency advisories are explicit allowlist entries; removing one is a decision,
  not a cleanup.

## Check

CI jobs above on PRs. Local mirror: `pwsh monolith/runtime/check-pr.ps1 -Ref main` (runs the
CI backend/web/desktop checks; does not run `dependency-audit.yml`, and its classification
lives in `check-pr-decisions.ps1`). Manual deploy checks:
`gh workflow run deploy-checks.yml --ref <branch>`.
