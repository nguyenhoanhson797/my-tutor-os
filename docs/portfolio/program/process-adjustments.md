# Process adjustments - local cutover

Status: applied where the CTO owns the change; pack/charter changes are proposed for the
owner after M1 so the current approvals stay valid.

## Applied now

| Change | Reason | Owner |
|---|---|---|
| Walking-skeleton smoke gate (`--smoke`, check `fe-three-service-smoke`) before slice work | The full E2E was treated as the last milestone; the missing shell context and the sign-in lifecycle bug were found only after all slices were "done" | CTO |
| Fail-fast provider-key validation before the suite | A full provider-on run was spent before the 401 was discovered | CTO |
| Dedicated, reset E2E databases by default | Repeated runs exhausted the real listing limit on the shared dev database | CTO |
| Warm first-use dev routes and bounded cold-compile/hydration retries | Cold Next compiles and one proxy reset caused avoidable reruns | CTO |
| Exclude generated files (`next-env.d.ts`) and caches from check inputs | Legitimate commands flipped the generated file and made checks whose commands exited 0 produce a verdict with `passed: false`, or report stale/untracked | CTO |
| Stop-and-triage rule after the first E2E failure; three-run cap; written hypothesis before a rerun | Four product failures and several harness failures were fixed one at a time | CTO |
| One worktree per item | A shared checkout lets another item's uncommitted files fail a check for the wrong reason | CTO |
| Run checks with `--worktree <item-branch>` | Keeps the check bound to the item's commit, not the shared HEAD | CTO |
| Clean `__pycache__`/`.pytest_cache` in Python check commands | The Rail untracked scan does not honour `.gitignore`; caches made fresh checks report `untracked` | CTO |
| Record `duration_s` and usage counters on every result | Effort was `unknown`; no cost trend | CTO |
| Narrow item-check inputs to the item's code area | `app/**` makes every later change stale an old item | CTO, per check |
| Run the full suite at milestone integration, not after every item | One integration proof instead of repeated full-suite runs | CTO |

## Proposed after M1 (human-only)

| Proposal | Evidence | Change |
|---|---|---|
| Default Check in the child task preset | `agent-foundation-p4`, `fe-extraction-and-strip` and `fe-contract-client` started with no check, so `item_done` refused an empty set | Add a non-acceptance default check (repo test command) when a task is seeded |
| Review delegation in solo stores | `cto` may not review; `reviewer` is not the lead; every review needs `--actor human` | Add a reviewer seat or a review delegation for solo mode |
| Closed-item check semantics | A done item's check goes stale when a later item changes the same inputs | Evaluate the closing check at the item's closing commit, or document that a milestone integration check supersedes it |
| Check caching by input digest | Every slice change reran every check that shares `app/**` or the FE `check:fast` command | Cache a passing verdict by input digest and reuse it across items until an input changes |
| Generated-file freshness exclusion | `next-env.d.ts` flips between `.next/types` and `.next/dev/types`; caches are ignored by git but counted by the scan | Let a check declare excludes, or ignore generated/ignored paths in the untracked scan |
| Namespaced check slugs | A check cannot use its item's slug (NCR-020) | Namespace slugs by primitive, or add `rail check declare --for <item>` |
| Require effort on results | Several results report `usage: unknown` and no duration | Make `duration_s` and a usage object required in the result preset |

## Control points

- M1 close: run the full BE and Agent suites once on the integrated commits; rerun any
  closed-item check that the gate still reports stale.
- M2 close: same, with the FE contract checks.
- M3 close: three-service E2E twice, backup/restore, smoke, release gate.

Pack, charter and gate changes are not made mid-M1; they would invalidate the approvals
just recorded. The owner reviews this list at M1 close.
