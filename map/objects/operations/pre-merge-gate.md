---
type: object
cluster: operations
universe: live
status: verified
title: pre-merge gate
description: Local check-pr gate that tests a PR head in an isolated worktree and writes a PASS/FAIL/TIMEOUT summary.
entity: monolith/runtime/check-pr.ps1
verified: 2026-12-15
commit: 082f7c78a35cabfe23d40d2889c2cab756c7deed
---

# Pre-merge gate

The local per-PR gate `monolith/runtime/check-pr.ps1` (invoked as `pwsh monolith/runtime/mtos.ps1 check-pr <PR>` or `pwsh monolith/runtime/check-pr.ps1 -Ref <branch>`). It checks out the PR head detached in a throwaway worktree, runs the backend, web and (when relevant) desktop steps that `ci.yml` runs, records PASS/FAIL/TIMEOUT/INTERRUPTED per step and writes a markdown summary. PRs merge only after it passes on the current head.

## Why this shape

The gate runs from the main checkout so the script itself is the trusted main copy, while PR content executes in an isolated worktree (default `D:/temp/pr-check`) so the owner's checkout and running API/worker/web/data are untouched. Path-based decisions in `check-pr-decisions.ps1` skip web steps when no web path changed and skip backend steps for web/static-only diffs; fast tier is the PR default and targets cheap structural checks plus incremental typecheck/changed lint/changed vitest and offline platform pytest, while full tier adds the Next build, full suite and perf. Steps are bounded with process-tree kills; a timed-out/interrupted step makes the verdict INCOMPLETE and cannot pass. It never merges, pushes, starts/stops services or reads `platform.env`.

## Shape

- Synopsis and exit codes: `monolith/runtime/check-pr.ps1:61-102`; default offline pytest scope `monolith/application/tests/platform` (`:192-196`); decisions dot-sourced (`:213`); tier/path resolution (`:224-228`).
- Scope and cache decisions live in `monolith/runtime/check-pr-decisions.ps1`: pytest default `:343-350`, tiers `:477-484`, web prefix `:602`, desktop lock `:691-698`, path classifier `:738-785`, desktop cache `:1002`, with pure tests in `check-pr-decisions.tests.ps1`, `check-pr-env.tests.ps1`, `check-pr-vitest.tests.ps1`.
- Run flow: fetch PR head (`monolith/runtime/check-pr.ps1:1019-1020`) and branch/base refs (`:1027-1028`, `:1090-1091`); create run dir (`:1113`); desktop worktree path (`:1055`); scope decisions (`:1101-1127`); backend steps `ruff check`/`ruff format --check` (`:1280-1285`), `alembic heads` (`:1288-1291`), agent manifest test (`:1313`); web fast/full steps (`:1426-1593`); desktop steps (`:1598-1694`); verdict and summary (`:1702-1718`).
- Posting summary to a PR requires `-Comment`; workflow gaps (e.g. dependency audit not run locally) are listed in every summary (`:230-235`).

Citations: `monolith/runtime/check-pr.ps1:61-102`, `monolith/runtime/check-pr.ps1:192-228`, `monolith/runtime/check-pr.ps1:1019-1028`, `monolith/runtime/check-pr.ps1:1101-1127`, `monolith/runtime/check-pr.ps1:1280-1313`, `monolith/runtime/check-pr.ps1:1598-1718`, `monolith/runtime/check-pr-decisions.ps1:343-350`, `monolith/runtime/check-pr-decisions.ps1:477-484`, `monolith/runtime/check-pr-decisions.ps1:738-785`

## Connected to

- **owns:** the local gate, its step summary/verdict and scope/tier decisions
- **owned-by:** repository root (factory, frozen path)
- **joins:** `local-runtime` (`mtos.ps1 check-pr` entry), `ci-workflows` (mirrors CI commands and path assumptions), `monolith-application`, `web-app`, `desktop-app`, process `pre-merge-gate`
- **looks-like-but-is-not:** GitHub Actions `ci.yml` (runs on GitHub; gate also skips dependency-audit and never deploys); a per-step `check.md` (results live in logs/summary, not committed)

## If you change this

- **Hits:** `mtos.ps1 check-pr` delegation; `check-pr-decisions.tests.ps1` and sibling env/vitest tests; summaries posted on PRs; changing any classified path (`monolith/application/web/`, `monolith/desktop/`, `desktop/`, `docs/`, `landing/`, lock files) requires updating classifier and its tests together or scope silently changes; CI parity if `ci.yml` commands change.
- **Does not hit:** production compose/deploy, runtime stack processes or ports, `monolith/relay/` unless a path is classified, `landing/` runtime (treated as static).

## Surfaces

| Surface | Role |
|---|---|
| owner / agent | runs gate before merge |
| PR head worktree | receives checks in isolation |
| `gh pr comment` (with `-Comment`) | posts summary |
| local logs/JUnit under the run dir | evidence for PASS/FAIL/TIMEOUT/INTERRUPTED |

## See

- Source: `monolith/runtime/check-pr.ps1`
- Contract: `monolith/runtime/CONTEXT.md`
- Detail: `monolith/runtime/README.md`
