---
primitive: item
preset: risk
title: Quota truth and global breaker risk
status: todo
tags:
- risk
created: '2026-11-15T04:59:11Z'
updated: '2026-11-15T06:00:24Z'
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

Original Important 3 remains open and the generic error is new fix breakage. Scoped re-review is running; dependent Agent Task 6 remains blocked. BE draft-ops candidate `50a50de30a7f0723f35fdd9c4573fb8e7af3ab0b` is in separate read-only review. The controller's unchanged BE check job owns the sole database-validation turn, with no implementation writer active. This risk remains high/open pending owned durable reconciliation and clean scoped evidence.
