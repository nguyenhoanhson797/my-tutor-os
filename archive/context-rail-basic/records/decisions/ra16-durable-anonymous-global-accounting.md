---
primitive: record
preset: decision
title: RA16 durable anonymous global accounting
tags:
- decision
id: 01M7ESYXJKBS85YTNR1SJ5D2W4
kind: decision
at: '2026-11-15T05:12:57Z'
actor: cto
about:
- ship-the-mytutoros-course-native-learning-mvp
- agent-foundation-in-mytutoros-agent
data: {}
digest: f8d2fad38af9c454d3fda491e6242ce88bb6a02734f05f09d98f9576b308df99
---
# RA16: durable anonymous global accounting

Owner: CTO. Applies to Agent Task 5 and Task 13 deletion.

Choice: add minimal anonymous UTC hour/day micro-USD aggregate buckets in the Agent database. Changes are atomic with usage reservation/finalization and serialized across replicas. Redis global counters are recoverable cache; if recovery cannot complete, admission fails closed.

Context: the controller reproduced hourly and daily budget bypass after Redis flush, as well as seed-expiry lost refunds. The approved purge removes personal usage, so rebuilding global totals solely from those rows would also allow consumed spend to disappear after deletion.

Reason: retain operator budget truth independently of volatile cache and personal-data retention. No user/workspace/run/job identifiers or learner content belong in aggregates.

Alternatives rejected: treating absent Redis counters as zero violates the ceiling; permanent fail-closed outage does not provide recovery; retaining personal usage against the approved purge violates deletion.

Scope: aggregate model, new forward migration/backfill, quota protocol and guarded cleanup/migration checks. Existing migrations, dependency pins, permissions and numeric budgets stay unchanged.

Cost if wrong: one internal migration/model rollback and contention rework. Scale/capacity remain unproven.
Review trigger: Task 5 re-review, personal-purge evidence and later launch/load gates.
