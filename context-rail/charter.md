---
primitive: policy
preset: charter
title: Charter
tags: []
created: '2026-11-16T18:04:33Z'
updated: '2026-11-16T18:04:33Z'
schema: 1
project:
  goal: ship-the-mytutoros-three-repo-portfolio
  vision: three-deployables-one-learning-product
  scope:
  - be-api
  - agent-runtime
  - fe-web
  - contracts-and-cutover
  wont:
  - wont
protected_files:
- rail.yaml
- charter.md
- project/ship-the-mytutoros-three-repo-portfolio.md
- project/three-deployables-one-learning-product.md
- project/wont.md
- project/be-api.md
- project/agent-runtime.md
- project/fe-web.md
- project/contracts-and-cutover.md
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
