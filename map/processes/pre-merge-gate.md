---
type: process
status: verified
title: pre-merge-gate
description: Check a PR head in an isolated worktree with scoped backend/web/desktop steps and record a merge verdict.
consumes: ["../objects/operations/pre-merge-gate.md", "../objects/product/monolith-application.md", "../objects/product/web-app.md", "../objects/product/desktop-app.md", "../objects/operations/ci-workflows.md"]
produces: []
verified: 2026-12-15
commit: 082f7c78a35cabfe23d40d2889c2cab756c7deed
---

# pre-merge-gate

Checking a pull request (or branch) locally with `monolith/runtime/check-pr.ps1`: fetch the head, check it out detached in a throwaway worktree, decide the scope/tier, run the CI-mirroring steps, and write a PASS/FAIL/TIMEOUT/INTERRUPTED summary. A change merges only after this gate passes on the PR's current head.

## Input → Movement → Output

The input is a PR number or ref, optionally `-ExpectSha`, `-Tier fast|full|auto`, `-PytestPath`, `-Postgres` and `-Comment`. The movement resolves tier/scope, creates an isolated worktree, installs per-hash dependency caches, and runs the selected backend/web/desktop commands with bounded deadlines while scrubbing inherited secrets. The output is a per-step status table, a `summary.md` under the run dir (optionally posted to the PR), and an exit code where FAIL or INCOMPLETE refuses merge.

## Why this shape

The gate runs from the main checkout so the script itself is trusted, while PR code runs in `D:/temp/pr-check` so the owner's checkout, running API/worker/web and data stay untouched. Classification in `check-pr-decisions.ps1` skips web steps when no web path changed and backend steps for web/static-only diffs; fast tier is the PR default and full tier adds Next build, full suite and route budgets. Bounded commands kill the whole process tree; a timeout/interruption after clean tests is INCOMPLETE (not a pass). It never merges, pushes, starts/stops services or reads `platform.env`, and documents the workflow steps it skips (e.g. dependency-audit).

## Steps

1. Resolve tier and pytest scope, dot-source `check-pr-decisions.ps1`: `monolith/runtime/check-pr.ps1:213`, `:224-228`, `:192-196`; decisions in `monolith/runtime/check-pr-decisions.ps1:343-350`, `:477-484`.
2. Fetch the PR head into `refs/pr-check/pull/<n>` (or branch/base refs) and verify `-ExpectSha`/moved head; create run dir: `monolith/runtime/check-pr.ps1:1019-1028`, `:1090-1091`, `:1113`.
3. Classify changed paths (web/backend/desktop, database tests, tier) and prepare the isolated worktree at default `D:/temp/pr-check`, cleaning ignored web/desktop `node_modules`: `monolith/runtime/check-pr.ps1:1055`, `:1101-1127`; path rules `monolith/runtime/check-pr-decisions.ps1:738-785`.
4. Run backend steps with CI environment: ruff check/format, Alembic single head, agent manifest test, offline pytest (and PostgreSQL tests when selected): `monolith/runtime/check-pr.ps1:1280-1313`, `:1391`.
5. Run web steps: install via cached lockfile, fast or full `npm run check` member steps, changed-file ESLint and vitest selection/retries: `monolith/runtime/check-pr.ps1:1426-1593`.
6. Run desktop steps when desktop changed: `npm ci`, `prepare-runtime.mjs` parse/import probe and `node --test`: `monolith/runtime/check-pr.ps1:1598-1694`.
7. Compute verdict and write/optionally post `summary.md`; exit 0 only when every step passed or was a deliberate scope skip: `monolith/runtime/check-pr.ps1:1702-1718`, `:37-42`.

Citations: `monolith/runtime/check-pr.ps1:61-102`, `monolith/runtime/check-pr.ps1:1019-1127`, `monolith/runtime/check-pr.ps1:1280-1313`, `monolith/runtime/check-pr.ps1:1426-1718`, `monolith/runtime/check-pr-decisions.ps1:343-350`, `monolith/runtime/check-pr-decisions.ps1:477-484`, `monolith/runtime/check-pr-decisions.ps1:738-785`

## If you change this

- **Hits:** `objects/operations/pre-merge-gate.md` scripts and its sibling test files; `mtos.ps1 check-pr` entry; PR summaries; CI parity when `ci.yml` changes; path classifier if any classified path moves.
- **Does not hit:** production deploy or landing serving; runtime stack processes/ports (gate does not start the stack); `dependency-audit.yml` (explicitly not run locally).

## Surfaces

| Surface | Role |
|---|---|
| owner / agent | runs gate before merge |
| isolated PR worktree | runs checks without touching the main checkout |
| `gh pr comment` (with `-Comment`) | posts summary |
| local logs/JUnit under run dir | evidence for verdict |

## See

- Objects: [`pre-merge-gate`](../objects/operations/pre-merge-gate.md), [`ci-workflows`](../objects/operations/ci-workflows.md)
- Source: `monolith/runtime/check-pr.ps1`
- Detail: `monolith/runtime/README.md`
