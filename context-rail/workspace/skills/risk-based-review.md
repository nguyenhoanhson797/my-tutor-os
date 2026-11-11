---
primitive: note
preset: skill
title: Risk-based review
tags:
- validator
- reviewer
created: '2026-11-09T15:50:23Z'
updated: '2026-11-09T15:50:23Z'
about:
- '[[ship-the-lumalearn-course-native-learning-mvp]]'
description: Review auth, tenancy, uploads, agent permissions, data integrity, money
  and concurrency before style.
version: 1
schema: 1
name: risk-based-review
---
# Risk-based review

Prioritize the failure modes that actually harm the project:

- authentication, sessions, CSRF, tenancy and cross-tenant reads;
- upload/quarantine, malware scanning and content exposure;
- agent permissions, tool allowlists, budgets and proposal writes;
- data integrity, migrations, idempotency, concurrency and job leases;
- money/cost accounting and public routes.

Review rules:

- Apply lean testing: targeted security, money, concurrency and protocol protection stays; no speculative test families.
- Style and naming comments only when they affect behavior or maintainability materially.
- Name each finding concretely and say what evidence would clear it.
- Refuse on missing evidence, not on taste. A clean diff is not a pass if the risk is untested.
