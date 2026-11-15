---
primitive: item
preset: risk
title: Quota truth and global breaker risk
status: todo
tags:
- risk
created: '2026-11-15T04:59:11Z'
updated: '2026-11-15T04:59:11Z'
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
