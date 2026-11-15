---
primitive: item
preset: risk
title: Quota truth and global breaker risk
status: todo
tags:
- risk
created: '2026-11-15T04:59:11Z'
updated: '2026-11-15T07:22:14Z'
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

## Round 3 reproduction and active fix

At exact clean `85ad15f`, `task-5-controller-round3-probes.py` reproduced all three open Important findings (`task-5-controller-round3-probes-85ad15f-clean.log`, exit `1`, zero probe errors). Resumed original implementer `4338bdd8-4ea4-4445-9526-16f440150e73` now owns the sole implementation/database-validation turn for Round 3/5. Candidate acceptance and Agent Task 6 remain blocked; BE Task 6 waits behind this DB turn. This risk stays high/open.
