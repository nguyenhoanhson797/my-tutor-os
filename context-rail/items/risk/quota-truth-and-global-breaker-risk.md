---
primitive: item
preset: risk
title: Quota truth and global breaker risk
status: todo
tags:
- risk
created: '2026-11-15T04:59:11Z'
updated: '2026-11-15T09:14:06Z'
part_of:
- '[[ship-the-mytutoros-course-native-learning-mvp]]'
about:
- '[[agent-foundation-in-mytutoros-agent]]'
severity: high
---
# Quota truth and global breaker risk

Owner: CTO.
Severity: high.
Review date/trigger: before Agent Task 5 acceptance, any dependent run/job implementation, or any real provider use.

Trigger: candidate `4e9125ddbd8ab4003ccc65783ebb928e0bd5ce22` was rejected by separated review. Reported failure sequences include seed expiry during persistence, duplicate admission/compensation, cancellation, out-of-order settlement, mismatched ownership, lost global deltas and full/partial Redis loss.

Impact: accepted work can exceed user or operator budgets; settled consumption can be erased or attributed to another user. Current work is local/unreleased and no real provider call was made.

Mitigation: do not accept this candidate or start dependent Agent work. Reproduce the reported sequences with guarded test Redis/Postgres, repair the shared protocol through the original implementer, retain candidate-bound checks, and require scoped separated re-review. Keep BE's independent work serialized at the database-validation boundary.

Unblock evidence: authoritative scoped persistence, durable global accounting, cancellation-safe ownership-aware cleanup, bounded real failure-sequence checks and clean re-review. Model separation and live BE integration remain separate release obligations.

## Latest evidence, round 1

Candidate `e666620beb9ba71dc379bcdf292c64351f6fcb4a` implements durable anonymous buckets and reports passing checks. The controller confirmed its clean commit/tree and ran the unchanged diagnostic successfully. It is not accepted.

The new protocol adds read-only transactions before persistence. A supplemental diagnostic therefore gates commit hooks on actual usage INSERT/UPDATE. It reproduces cancellation after successful usage commit leaving a reserved row/cache/global charge, and an ordinary post-commit error leaving durable charge but deleting cache usage. No provider was invoked. All numeric expectations are unchanged, and hook receipts prove the intended state was reached.

Cause/evidence: `app/services/quotas.py:837-841` supplies a sync bind to a fresh async session; recovery/fallback logs ArgumentError/InvalidRequestError. Generic error compensation does not resolve the durable commit outcome. Evidence is in the Agent plan's `task-5-controller-round1-evidence.md` and mutation-commit receipt.

Scoped re-review returned NOT COMPLIANT / CHANGES REQUIRED. Original Important 1/3/8 remain open, with ordinary post-commit compensation and stale cross-user global publication as new Important fix breakage. Seven original findings and the related research fallback are addressed, not the whole task. Dependent Agent Task 6 remains blocked.

## Controller verification and fix round 2

At the unchanged clean `e666620` candidate, fresh guarded probes reproduce every new counterexample without probe errors: same-user Redis flush and actual 10-second mutex expiry each permit two admissions against a one-run cap; lost research membership permits four against three; whole usage-cohort loss with a live seed permits two against one. A stale 150000-micro-USD publication overwrites canonical 50000 and falsely denies a 200000 request against a 300000 ceiling. Mutation and publication receipts prove the intended boundaries were reached.

Evidence: Agent `task-5-controller-round2-evidence.md` and `task-5-controller-round2-counterexamples-e666620.log`. Actual-commit cancellation/error failures remain in the prior mutation-aware receipt. Original diagnostics and numeric expectations are unchanged; no real provider was invoked.

## Round 2 candidate and remaining ordering failure

Worker candidate `85ad15f23af4a37319e4f2c330ef0f66357ce0f4`, tree `fbaed66ea22d433ded56dbb999ddfb965c128384`, changes only quota service and its owned test. The controller read the fix report, bound clean scope, and freshly ran the mutation-aware and round-2 counterexample diagnostics: both exit 0 with the original expectations, including actual commit cleanup and same-user/cache-cohort recovery.

The new snapshot version uses transaction IDs. A real-service diagnostic proves allocation order is not bucket snapshot order: already-assigned XID 2226 adjusts after 2227, but Redis rejects its newer canonical 50000 total as a lower version and retains 150000. Warmed admission of 200000 against a 300000 cap wrongly returns 503. The probe observes `txid_current_if_assigned()` without allocating an ID; there is no probe error or cleanup warning.

Evidence: `task-5-controller-round2-candidate-85ad15f.md` and `task-5-controller-transaction-version-85ad15f.log`.

Scoped round-2 re-review returned NOT COMPLIANT / CHANGES REQUIRED (`task-5-review-round2-85ad15f.md`): four of five Round-1 Important findings are addressed, while three Important findings remain open for Round 3/5: (A) snapshot ordering vs preassigned XID (`txid_current`), (B) cross-user conflict compensation releasing another user's live reservation, and (C) `get_quota_summary` rebuild raising `InvalidRequestError` on an already-autobegun session.

## Round 3 candidate, re-review findings, and Round 4 escalation

Worker candidate `1b63d9926d73e8ca1f2f6368e834bee82990fa6c` (tree `2e2662638153cc2efe09fe93c2f10fadfc2ead77`) modifies only `app/services/quotas.py` and `tests/test_quotas.py`. Controller independently ran all four prior failure/race diagnostics, lint/format, and the full non-live suite (`task-5-checks-1b63d99-receipt.json`, `173 passed in 136.58s`) with exit `0`.

Scoped Round-3 re-review (`1bd6edf0-837d-49e7-b752-a5042a2fed7e`, `task-5-review-round3-1b63d99.md`) returned NOT COMPLIANT / CHANGES REQUIRED:
- Addressed: B (cross-user durable compensation) and C (`get_quota_summary` rebuild on autobegun session).
- Open Important A1: Redis Lua `tostring(nver)` rounds `~1.79e15` snapshot revisions to 14 significant digits (`%.14g`), causing consecutive newer revisions to be rejected (`...070` -> `1.7947281466441e+15` = `...100`) and older stale revisions to overwrite newer totals (`...049` -> `1.794728146644e+15` = `...000`).
- Open Important D: `_remove_provisional_redis_entry` unconditionally applies `status="released"`, erasing an active same-user cross-workspace replacement reservation's Redis cache (`cached_runs=0`, `summary_daily_runs_used=0` while durable row stays `reserved`) after a Redis flush.

Controller reproduced both A1 and D cleanly on unchanged `1b63d99` (`task-5-controller-round4-probes-1b63d99-clean.log`, exit `1`, zero probe errors). Per SDD Round-4 escalation rules, fresh `heavy` implementer `03364e16-755b-41e9-93c6-ef6f0a095d3b` produced candidate `ff5d6bf323ff82d20d26017a9f41dd16efab2a73` (tree `9f6b149ed8f9033650ca5e96c240515511692ad7`), modifying only `app/services/quotas.py` and `tests/test_quotas.py`.

## Round 4 candidate verification and clean scoped re-review (Task 5 accepted in SDD sequence)

Controller independently verified all five quota/race diagnostics (`task-5-controller-failure-sequences-ff5d6bf.log`, `task-5-controller-mutation-commit-probes-ff5d6bf.log`, `task-5-controller-round2-counterexamples-ff5d6bf.log`, `task-5-controller-round3-probes-ff5d6bf.log`, `task-5-controller-round4-probes-ff5d6bf.log`), lint/format, and the full non-live suite (`task-5-checks-ff5d6bf-receipt.json`, `174 passed in 72.42s`, `candidate_and_inputs_unchanged: true`): all exited `0`.

Scoped Round-4 separated re-review (`e8b85d2d-cb85-4096-a011-d046a45e78ee`, `task-5-review-round4-ff5d6bf.md`) returned Spec `COMPLIANT` / Task quality `APPROVED`: both open Round-3 Important findings (`A1` lossless large decimal snapshot revisions across all Lua/Redis paths + legacy exponential watermark recovery, and `D` canonical PostgreSQL ownership/status revalidation & DB-failure cohort invalidation in `_remove_provisional_redis_entry`) are `ADDRESSED`, with zero fix-induced breakage.

Agent Task 5 is accepted in the SDD sequence (`4029032..ff5d6bf`), unblocking local Agent Task 6 implementation once BE Task 7 worker `75fa03cc-b956-4bce-afb4-7e28e03fffdc` releases the DB validation turn. This risk record remains tracked in `todo` (review before real provider use / release) for the remaining separate-model governance review, live BE limits/usage interoperability, and multi-replica contention verification.
