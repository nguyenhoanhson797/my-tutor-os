---
primitive: item
preset: task
title: BE courses and learning in mytutoros-api
status: doing
tags:
- task
created: '2026-11-15T01:06:25Z'
updated: '2026-11-15T01:07:14Z'
part_of:
- '[[ship-the-mytutoros-course-native-learning-mvp]]'
---
Implement the owner-approved deterministic BE courses/learning slice in `C:\Users\LENOVO\Desktop\mytutoros-api` on `feat/be-courses-learning`, based on reviewed BE foundation candidate `351bc61`.

Requirements: `docs/superpowers/plans/2026-11-14-be-courses-learning.md`, approved split design, Contracts 01/02 and the producing Contract 03. Before code execution, resolve every finding in `.superpowers/inventory/be-courses-learning-preflight-2026-11-15.md` and record the rulings in this plan's own SDD ledger.

Code area: Contract 03 in the hub, and the BE checkout's course/release/learning/outbox models, migration 0002, schemas, services, routers and focused checks as named by each task. No unrelated monolith changes or worker store writes. All destructive migration rehearsals are guarded to `mytutoros_api_test`. Preserve assessment feedback policy without exposing raw answers or Attempt.response. Reject unavailable asset references atomically with the agreed error code.

Next: correct and commit the plan, then write/review Contract 03. The remaining tasks provide migration/model parity, block validation, transactional outbox, atomic draft ops, course CRUD, immutable release publishing and learner projections, private enrollments/progress/attempts/notes, concurrency/idempotency protection, release upgrade, exact auth-route sweep and final validation.

Keep this Item open until the final external-repo candidate has the required real checks and separated whole-branch review. Do not use monolith Checks or unrelated hub candidates as substitute evidence. Do not push, merge, publish, tag or deploy.
