# Efficiency log - local cutover

Track friction in the Rail workflow, the pack, and the agent loop. Rail engine/pack/CLI
defects are registered with ids in [`context-rail-ncr.md`](context-rail-ncr.md); this log
tracks the cost and the corrective action. Review both at every milestone.

## 2026-11-19

| Workstream | Observation | Cost | Action |
|---|---|---|---|
| Agent P4 | The check's `app/**`, `tests/**`, `migrations/**` inputs match ignored `__pycache__` files. The Rail's untracked-input scan does not honour `.gitignore`, so a passing pytest run reported `freshness: untracked` and forced repeated suite runs. | Three non-live suite runs, roughly 15 minutes and repeated tokens for the same proof. | Check command now removes `__pycache__` and `.pytest_cache` after pytest; engine report filed. Consider running checks in a clean worktree until the engine honours `.gitignore`. |
| Agent P4 | The seeded child item had no Check, but the `item_done` gate refuses an empty required set. | One blocked transition and a manual Check declaration. | Add a default owner/unit Check to the child charter template so every seeded item starts with a runnable proof. |
| Agent P4 / FE | Solo mode cannot record a separated review: `cto` excludes `review`, `reviewer` is not the lead. | A human-only recording step for every item. | Owner delegated review recording for this program. Propose a reviewer seat or a review delegation for solo stores in the next pack revision. |
| Agent P4 | The result was recorded without `duration_s` or usage counters. | Usage is `unknown`; no cost trend. | Result bodies must carry `duration_s` and `usage: {tokens, requests}` (or `tokens: unknown`). Add this to the component-manager brief. |
| Program setup | The master `portfolio-lead` seat cannot be opened by a tokenless agent; the human must open the session. | The master board cannot be updated from the agent shell. | Ask the owner for the one-time `RAIL_SESSION` token file, or keep master updates manual. |
| BE Slice 1 / gate | A `done` item's check is evaluated against the current worktree. The next BE item changed `app/` and `tests/`, so `rail gate` reported `gate_bypassed` on the closed Slice 1 item. | A blocked gate and a forced rerun that rebinds old proof to unrelated code. | Report filed (`01M7RRZM94E1VABB7KEDWJYC9Y`). Propose evaluating a closed item's check at its closing commit; until then, rerun the check only when the item is reopened or the gate must be clean. |
| BE / FE managers | Managers work in the main checkout, so a running check can see another item's uncommitted files and fail for the wrong reason. | Wasted check runs and misleading failures. | Give every item its own worktree. The CTO check should use `--worktree` against the item's branch, never against a shared dirty tree. |
| Agent P4 close | The passing verdict was bound to the store commit `1af73ae`, while the result candidate was the merge `2761180`. A store-only commit after the check made the gate refuse the result. A clean-worktree rerun at `2761180` then failed for missing local environment and replaced the fresh verdict with a failure. | Two extra full-suite runs and a misleading red gate. | Run the check last, on the exact final candidate, after all store-only commits. Do not record an environment-failed worktree run as a check verdict; keep environment probes outside the gate. |
| Rail docs | The work brief advertises `--duration` and `--usage` on `loop result`, but only `loop candidate` accepts them. | A failed result command and a manual round trip. | Record effort on `loop candidate`; fix the work-brief text or add the flags to `loop result` in the next tool revision. |
| BE manager | A parallel BE check hit a `uv`/pytest venv-lock collision in the shared checkout; the check failed and was rerun. | One failed check record and a rerun. | NCR-011: one item, one worktree and environment; serialize checks that share a venv. |
| Agent check | The first `agent-live-be-mcp-tests` verdict failed while a live E2E ran in the same fixture; a clean rerun passed `326 passed` in 449 s. | One failed verdict and a 7.5-minute rerun. | NCR-011/NCR-012: serialize the non-live suite and the live E2E; clear the auth limiter before repeated live runs. |
| Rail check | `SESSIONNAME=Console` redacted the `OperatorConsole.tsx` path in a worktree verdict, so a passing strip check recorded no proof. | One lost check run and a repeat. | NCR-013: unset `SESSIONNAME` and run `rail --no-daemon`; fix the redaction. |
| FE checks / freshness | A check run with `--worktree` records blobs from the worktree, but `completion_facts` reads freshness against the project checkout. The verdict therefore read `stale`, and `--worktree` could not produce gate-ready proof. | Two full `check:fast` runs repeated in the project checkout, about 20 minutes. | Run the declared checks in the project checkout on the candidate commit, or land the branch before the gate reads it. Propose passing the candidate worktree into `completion_facts`. |
| FE checks / stat cache | `next build` rewrites `next-env.d.ts` and `tsconfig.json` with identical bytes but new mtimes; freshness compares the working-tree stat with the index stat cache and read `stale` right after a passing build. | One misleading `stale` read and a near re-run. | `git update-index --refresh` after a check command that touches its inputs; content is unchanged, so git only syncs the stat cache. Propose a re-hash fallback before reporting `stale`. |
| FE contract check | `app/**` inputs could never record a verdict: ten tracked dynamic-route paths contain `[`/`]` and the validator rejects them as globs. | Two 10-minute runs with no proof, then a declaration change. | NCR-014: declare the explicit page list; keep `app/**` out of check inputs for Next.js apps. |
| FE strip check | One required check failed with exit 1 and no captured output, then passed on the identical tree. | One failed verdict, one 10-minute rerun, and an unexplained red gate entry. | NCR-015: disclose both record ids in the result; propose storing a bounded output tail on failed verdicts. |
| FE / Next.js | Next.js 16.4.1 stopped every production build with `SecurityFatalError` because the installed version is covered by a published advisory; the only local workaround was a private retry allowlist. | A 6-minute install and a 5-minute build for the upgrade, against a blocked release build. | Upgraded to 16.4.6 (`daacc48`), lockfile diff limited to `next`/`@next/*`, and set `experimental.agentUpgrade: "security"` so an affected version fails the build instead of shipping. |
| Agent check binding | The passing check ran at rail commit `96fbae3`, not the code candidate `f5a5b91`; a candidate and result had to be recorded at the check commit. | Extra rail records. | NCR-002 class: run the check in a worktree at the code candidate, or bind the candidate to the check commit. |

## Rules

- Every result records wall time and the best available token/request counts.
- A repeated check run caused by tooling, not by a code change, is logged here and fixed in
  the check command or the engine, not repeated silently.
- At each milestone close: read `rail ops measure`, compare attempts and duration, and
  remove any workflow step whose proof is already covered by a cheaper check.
- A pack or workflow change is proposed to the owner with the cost evidence; the CTO does
  not widen gates or rewrite the charter.
