---
primitive: record
preset: decision
title: RA15 global admission budget attribution
tags:
- decision
id: 01M7ESYVKAD54E3M56RTP2BGJZ
kind: decision
at: '2026-11-15T05:12:55Z'
actor: cto
about:
- ship-the-mytutoros-course-native-learning-mvp
- agent-foundation-in-mytutoros-agent
data: {}
digest: b336810338a1808437117b1a3cd5bdbce7e658a55a4a44aa6b0a0b2d36b3a80e
---
# RA15: global admission-budget attribution

Owner: CTO. Applies to Agent Task 5 and later run/job producers.

Choice: global budget uses the persisted reservation's UTC created-at hour/day. Actual settlement or unused release reconciles those same buckets exactly once, including rollover and cache expiry. Per-user usage stays rolling 24 hours.

Context: the quota protocol conservatively books budget before provider work, but the contract did not specify global rollover attribution.

Reason: stable bucket identity makes reservations, replay, recovery and cancellation consistent. This is admission budgeting, not invoice-time reporting.

Cost if wrong: an explicit attribution migration, potentially locking both original and settlement-time buckets.
Review trigger: operator demand for invoice-time reporting, or failed rollover evidence. No cap increase is authorized.
