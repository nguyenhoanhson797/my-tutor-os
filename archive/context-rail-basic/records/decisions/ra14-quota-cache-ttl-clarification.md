---
primitive: record
preset: decision
title: RA14 quota cache TTL clarification
tags:
- decision
id: 01M7ESYSVVPEJ20EE8QT942Q5V
kind: decision
at: '2026-11-15T05:12:53Z'
actor: cto
about:
- ship-the-mytutoros-course-native-learning-mvp
- agent-foundation-in-mytutoros-agent
data: {}
digest: 56e47eaf949111779b5e0ac0eea5c92cfa0810e21c5dfbbb12650f4fd5867bea
---
# RA14: quota cache TTL clarification

Owner: CTO. Applies to Agent Task 5.

Choice: the seeded freshness flag keeps TTL 300 seconds; data keys retain 90,000 seconds, with incomplete-state detection and safe rebuild.

Context: Contract 02 section 7.3 assigns 300 seconds specifically to the seeded flag. The compressed Plan 3 constraint appeared to assign that TTL to every data key. The specific rule scopes the shorthand; no quota or fail-closed rule is relaxed.

Reason: preserve a rolling 24-hour data window plus one-hour headroom without interpreting partial cache loss as zero.

Cost if wrong: a reversible cache-policy change and renewed recovery evidence.
Review trigger: scoped Task 5 re-review or an operator requirement for a different retention policy.
