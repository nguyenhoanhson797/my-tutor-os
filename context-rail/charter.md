---
primitive: policy
preset: charter
title: Charter
tags: []
created: '2026-11-09T06:29:03Z'
updated: '2026-11-09T06:29:03Z'
schema: 1
project:
  goal: ship-the-lumalearn-course-native-learning-mvp
  vision: structured-courses-first-personal-agent-second
  scope:
  - fork-baseline-and-audit
  - course-and-release-domain
  - lesson-authoring-and-rendering
  - learning-records-and-assessment
  - tenant-safe-cloud-foundation
  - private-sharing-and-portability
  - personal-learning-loop
  - hosted-operations
  - creator-and-marketplace-ecosystem
  wont:
  - wont
protected_files:
- rail.yaml
- charter.md
- project/ship-the-lumalearn-course-native-learning-mvp.md
- project/structured-courses-first-personal-agent-second.md
- project/wont.md
- project/fork-baseline-and-audit.md
- project/course-and-release-domain.md
- project/lesson-authoring-and-rendering.md
- project/learning-records-and-assessment.md
- project/tenant-safe-cloud-foundation.md
- project/private-sharing-and-portability.md
- project/personal-learning-loop.md
- project/hosted-operations.md
gates:
  item_done:
    require_checks: true
    require_acceptance: false
    require_review: true
    require_human: false
  scope_done:
    require_checks: true
    require_acceptance: true
    require_review: true
    require_human: false
  merge:
    require_checks: true
    require_acceptance: false
    require_review: true
    require_human: false
  release:
    require_checks: true
    require_acceptance: true
    require_review: true
    require_human: true
human_in_loop:
- goal
- must_should
- wont
- acceptance
- taste
- publish
- deploy
- delete_data
- rewrite_history
- force_push
- tag
- release
- license
- secrets
- payments
- budget_increase
- stuck_exhausted
- charter
budgets:
  item:
    attempts: 4
    seconds: 7200
    tokens: null
    credits: null
  project:
    attempts: null
    seconds: null
    tokens: null
    credits: null
thresholds:
  stuck_hours: 24
  near_budget_ratio: 0.8
  triage_reports: 2
  triage_weight: 2
change_rule:
  approval_required: true
  delegable: false
decision_rights:
  cto-alone:
  - breakdown
  - ordering
  - assignment
  - technical_design
  - refactor
  - tests
  - retry
  - close
  cto-reversible:
  - dependency
  - data_model
  - api
  - convention
  - drop_could
  - near_budget
  human-only:
  - goal
  - must_should
  - wont
  - acceptance
  - taste
  - publish
  - deploy
  - delete_data
  - rewrite_history
  - force_push
  - tag
  - release
  - license
  - secrets
  - payments
  - budget_increase
  - stuck_exhausted
  - charter
default_branch: main
remote: origin
allow_push: false
reviewer_different_model: true
mode: full
---
# Charter

The agreed quality and change rules for this project: the gates work must pass, who decides
what, the budgets, and the thresholds. The engine refuses unknown fields and any attempt to
weaken the human-only floor.
