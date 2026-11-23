# Local cutover program - 2026-11-19

Goal: finish the three-repository product on this machine and pass the local release gate.
No push, no public deployment and no remote release in this program.

## Starting point

- Master charter and all three child charters are approved.
- BE Slice 1 is `done`; review recorded on 2026-11-19.
- `monolith-final` is tagged at `3976754`.
- Agent P4 is `doing`; the fencing fix `165adbf` is approved. Live E2E and Docker health
  are the remaining acceptance.
- FE extraction is `doing`; the strip is approved at `dfc96ee`. The contract client is the
  next FE workstream.
- Master `rail gate` passes.

## Milestones

### M1 - contracts and live integration

| Workstream | Item | Exit evidence |
|---|---|---|
| BE | `be-agent-integration-surface` | `/mcp` internal-only, pinned tools, delegation/internal routes, audit, cross-workspace denial, live E2E |
| Agent | `agent-foundation-p4` | live BE-to-Agent HTTP E2E, Docker image healthy, `/agent/health` ok, result and review |
| FE | `fe-extraction-and-strip` | tag recorded, `check:fast`, `build`, item done |
| FE | `fe-contract-client` | bearer/sessionStorage, RFC 9457, SSE reconnect, pinned contracts, CSP |

Exit: BE and Agent contracts are frozen; the FE pins the same documents; the three local
services start and answer health checks.

### M2 - parity

| Workstream | Item | Exit evidence |
|---|---|---|
| BE | `be-parity-for-the-p3-domains` | sharing/orgs, planner/goals/mastery/paths/memory, catalog/search, assets, portability, notifications, moderation/reporting/admin/limits, jobs/audit, tenant isolation |
| Agent | `agent-live-be-mcp` | real `/mcp`, read/proposal/denial, tenant isolation, delegation, introspection cache, usage/limits |
| Agent | `agent-parity-and-security-p5` | quotas, global breaker, erasure, SSE resume, live multi-replica proof |
| FE | `fe-agent-ui` | Agent surfaces, limits admin, SSE states, i18n |

Exit: every delivery slice is `verified` in its child store and the master slice has a fresh
`store` Check.

### M3 - cutover

| Workstream | Item | Exit evidence |
|---|---|---|
| FE | `fe-three-service-e2e` | learner and creator journeys, provider on and off, twice on the same tag set |
| Master | `project-1-three-repo-cutover` | backup/restore, deletion ledger replay, smoke, rollback command, human release gate |

Exit: release gate approved by the owner; the monolith is archived and the release tag is
recorded.

## Progress

- 2026-11-19: BE `be-agent-integration-surface` is `done` at `48be85b`; the live BE-to-Agent
  E2E passed on the final code. Agent `agent-live-be-mcp` is `done` with `326 passed` and a
  real `/mcp` run.
- 2026-11-19: FE `fe-extraction-and-strip` and `fe-contract-client` are proven at candidate
  `83321e8` in `mytutoros-web`: `fe-strip-build`, `fe-strip-check-fast` and
  `fe-contract-check-fast` all pass, with results `01M7SEWZK54WEDAQ27YRXT0RMH` and
  `01M7SEX08SF6B613736MJKR1W9`. Both items await the separated review signature; the review
  notes are prepared and the rail refuses an agent-signed verdict in solo mode (NCR-003).
- 2026-11-19: Next.js moved 16.4.1 -> 16.4.6 (`daacc48`) because the installed version is
  covered by a published advisory and stopped every production build. `experimental.agentUpgrade`
  is `security`, so an affected version fails the build instead of shipping.
- Open at M1 exit: the three local services have not yet been started together after the FE
  upgrade, and the FE production server health check is still to run. That run is the entry
  condition for the M3 three-service E2E.

## Critical path

```text
BE integration surface ──> Agent live MCP ──────────────┐
Agent P4 closure ────────> Agent live MCP               │
FE extraction ──> FE contract client ──> FE Agent UI ──> FE three-service E2E
BE P3 parity ───────────────────────────────────────────> release gate
Agent P5 ───────────────────────────────────────────────> release gate
```

## Efficiency and Rail quality

Friction and wasted runs are tracked in [`efficiency-log.md`](efficiency-log.md); the
current process changes and the pack proposals are in
[`process-adjustments.md`](process-adjustments.md). Rail engine, pack, workflow and CLI
non-conformances are tracked in [`context-rail-ncr.md`](context-rail-ncr.md) with an NCR id,
severity, evidence and workaround. Every S1/S2 NCR also gets a `rail loop report`.

Each result carries wall time and the available token/request counters; a repeated proof
caused by tooling is fixed in the command or the engine rather than repeated silently.

## Operating rules

- One registered item per assignment. The component CTO reads `rail loop brief`, works on
  a branch, records a candidate commit and a Markdown result, and runs the declared checks.
- A separated reviewer records the verdict before an item closes; merging is local and
  never pushes.
- Contract truth is the BE OpenAPI, the Agent OpenAPI and the SSE schema. After M1 the
  documents are frozen; a change requires a new contract note and a FE pin update.
- Every new BE read and write proves tenant isolation; every new refusal gets a negative
  test.
- Diagnostic issues go through `rail loop report`, not chat-only notes.
- The owner keeps the release gate, remote push and deployment.

## Risks

| Risk | Mitigation |
|---|---|
| BE P3 breadth hides tenant leaks | domain slices, isolation tests on every route |
| Agent live E2E needs a real BE | start the new BE on its own port and database; never point tests at the monolith |
| Contract drift between BE and FE | freeze after M1, `contracts:check` in FE CI |
| SSE wording still open | resolve the reconciliation question before the FE contract pin |
| Local Docker/provider availability | test once with the provider on and once with it disabled |
| Long-running branch divergence | one branch per item, rebase on the child `main` before the candidate |
