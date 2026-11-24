# E2E retrospective and corrective actions - 2026-11-19

Status: actions applied where the CTO owns them; four items remain human decisions.
Scope: the three-service E2E and the work around it. Nothing was pushed, tagged or deployed.

## What happened

The suite now passes twice (4/4 each) against web `a5410db`/`2b057e6`, api `2c24ef6`,
agent `8e30f2a`, but the route to that result was too long. Four real product failures
and several harness failures were discovered one run at a time:

1. The signed-in shell called `GET /api/v1/ui/context`; the BE answered 404.
2. After the route existed, the FE fetched it anonymously on `/signin`; the 401 survived
   the sign-in transition and failed the shell closed.
3. The creator spec assumed a builder layout that does not exist on an empty course.
4. A learner in another workspace could not enroll from a live listing unless a separate
   share grant happened to exist.
5. Repeated harness invocations exhausted the real 5-listings-per-24h limit on the
   shared dev database.
6. The provider-on attempt used an exported OpenAI key that answered 401 after a full run.

Rail freshness also added repeated work: ignored `__pycache__` and the generated
`next-env.d.ts` (which flips between `.next/types` and `.next/dev/types`) made checks
report `untracked`, `stale`, or `passed: false` after legitimate commands.

## Root cause

The work was sequenced as component slices first and end-to-end last. Progress was
measured by commits and green focused checks, not by one real user path. When the E2E
failed, each failure was fixed and rerun individually instead of being classified as a
set. There was no walking-skeleton gate, no fail-fast provider check, no dedicated test
state from the first run, and no stop rule.

## Actions applied

| Action | Evidence |
| --- | --- |
| Walking-skeleton gate: `--smoke` runs preflight plus one real sign-in/shell render | check `fe-three-service-smoke`, verdict `01M7V7FZ9P7KM9DEH4X0DK67QH`, passed/fresh |
| Provider key preflight rejects 401/403 before the suite starts | `scripts/three-service-e2e.mjs` (this commit) |
| Dedicated `mytutoros_api_e2e` / `mytutoros_agent_e2e` schemas reset by default | `scripts/e2e/reset_databases.py`; explicit URLs disable the reset |
| Warm first-use dev routes before Playwright; bounded cold-compile and sign-in retries | harness + `fixtures.ts` |
| `next-env.d.ts` removed from the five FE check inputs; pinned LF in `.gitattributes` | check declarations; commit `1afc147` |
| Public listing enrollment and durable enrollment authorized by the BE | `2293a91`, check `be-public-listing-enrollment-tests` |
| Full acceptance twice on one tag set | check `fe-three-service-e2e-check`, verdict `01M7V55876J2QK4Q06GMK88MWK` |

## Rules from now on

1. **Walking skeleton first.** No slice work starts until the smoke gate is green. The smoke
   run is expected to stay under three minutes.
2. **Stop and triage at the first E2E failure.** Classify product / harness / environment /
   Rail, list the likely next failures, fix them in one batch, then rerun. No rerun without
   a written hypothesis.
3. **Three-run cap.** If the full suite fails three times without a new class of fix, stop
   and reassess the design or ask the owner.
4. **Human inputs first.** Ask for the provider key, rollback policy and release authority
   before the first acceptance run, not after.
5. **Narrow checks, milestone batching.** Per-slice inputs, no generated or cached files,
   full check sets at integration points.
6. **Timebox and escalate.** A blocker that survives three attempts or two hours becomes a
   report and an owner decision.

## Rail proposals for the owner

- NCR-002: judge a closed item at its closing commit, or let a milestone integration check
  supersede the closing check.
- Exclude generated files and caches from freshness, or let a check declare excludes.
- Cache successful check results by input digest and reuse them across items.
- Namespace check slugs per primitive (NCR-020).

## Remaining human decisions

1. Supply a valid `E2E_PROVIDER_KEY`, or explicitly waive the provider-available pass.
2. Choose and exercise the rollback: the extracted FE cannot use `monolith-final` directly
   because it expects bearer `/api/v1/auth/token` while the monolith exposes cookie
   `/api/auth/login`; the fallback is the monolith's own web stack.
3. Run backup/restore and deletion-ledger replay on the real local MinIO before the gate.
4. Approve the release and tag; the owner keeps that gate.

## Success measures

- Smoke gate under 3 minutes, green before every slice.
- Full suite twice under 12 minutes total, with zero reruns caused by test state, cold
  compilation or selector drift.
- Every E2E failure has a class and a written hypothesis before the next run.
- No check rerun is caused by `__pycache__` or `next-env.d.ts`.
