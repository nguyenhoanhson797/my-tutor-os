# Delivery Roadmap & Milestones

## Planning assumptions

This is a sequence and dependency map, not a guaranteed duration estimate. Actual delivery depends on team size, familiarity with DeepTutor, existing test coverage, and how much upstream implementation is reusable. Size work after the audit and a thin vertical slice.

## Milestone 0 — Fork baseline and technical discovery
**Exit criteria:** clean reproducible environment, exact upstream commit pinned, architecture map, tests baseline, license inventory, list of reusable and replaceable modules.

Work:
- Clone the official repository and record release/tag + commit SHA.
- Reproduce install/start/test from a clean environment.
- Map Next.js routes, FastAPI routers, capability runtime, Book Engine, course study, memory, task queue, storage, auth, and workspace assumptions.
- Identify filesystem assumptions and direct local path dependencies.
- Identify cross-user data model and auth enforcement.
- Add ADRs for tenant model, course release model, block contract, storage abstraction, event system.

## Milestone 1 — Thin course-native vertical slice
**Exit criteria:** creator publishes a simple course; second user enrolls; learner reads and completes a lesson without an LLM.

Work:
- Add core relational models and migrations.
- Course/module/lesson outline UI.
- First typed blocks: heading, rich text, callout, image/file, single-choice quiz, flashcards.
- Reuse or adapt the Book renderer after a code audit.
- Publish immutable release.
- Enroll and persist progress.
- Add deterministic quiz grading.
- Write end-to-end test for model-unavailable lesson flow.

## Milestone 2 — Builder quality and course portability
**Exit criteria:** manually build a multi-module course, preview, validate, publish, export, import as draft.

Work:
- Block palette, reorder, property inspector, autosave, undo basics.
- Block schema registry and migrations.
- More assessment blocks and lesson completion rules.
- `.coursepkg` export/import with checksums, assets, licenses, and unsupported-component report.
- Release diff and learner upgrade prompt.

## Milestone 3 — Learning profile and Master Agent v1
**Exit criteria:** learner goal → recommended plan → daily plan; events update progress and recommendations; agent cannot mutate without confirmation.

Work:
- Structured learner profile and goal model.
- Learning event/outbox pipeline.
- Evidence-backed mastery model v1.
- Daily planner deterministic core.
- Agent tools for course/lesson/learner context.
- Recommendation rationale and acceptance/override tracking.
- Memory inspect/edit/delete UI.

## Milestone 4 — SaaS production foundation
**Exit criteria:** self-service user can sign up and use a hosted product; tenant isolation, quota, backups, and monitoring are tested.

Work:
- Auth/session hardening and tenant switcher.
- Organization/membership/invitations.
- Object storage and signed asset URLs.
- Background queue and worker orchestration.
- LLM gateway, budget/usage metering, rate limits.
- Observability, backup, restore, account export/deletion.
- Admin and support tools.

## Milestone 5 — Private collaboration and curated discovery
**Exit criteria:** organization has private library and assigned course; curated public catalog supports search and preview.

Work:
- Course grants and roles.
- Organization library and cohorts.
- Catalog listing, filters, course detail, reports.
- Curator moderation workflows.
- Creator profile and course review basics.

## Milestone 6 — Public marketplace and commerce
**Exit criteria:** creators can publish with trusted license/identity metadata and users can buy/enroll with support/refund workflows.

Work:
- Payment adapter, checkout, receipts, refunds.
- Creator verification and payout lifecycle.
- Revenue-share accounting and tax reporting.
- Fraud/abuse controls.
- Ratings/reviews and takedown/appeal.

## Suggested first vertical slice

Build one example course (“HTTP Fundamentals”) with three lessons:
1. How requests/responses work (rich text + diagram + callout).
2. HTTP methods and status codes (tabs/diagram + single/multi-select quiz).
3. API practice (code sample + reflection + assessment).

Test that it can be authored manually, exported, imported, enrolled, read, completed, and resumed with all model providers disabled. Then layer AI generation and personalization on top.

## Definition of Done

- Acceptance criteria written and tests cover core path.
- API authorization tests pass.
- DB migration is reversible or has a documented forward-recovery plan.
- Telemetry and error handling exist.
- Accessibility reviewed for changed components.
- Documentation and ADR updated.
- No secrets, learner PII, or private progress appear in public payloads/logs.
- Feature flag/rollback strategy documented for risky changes.
