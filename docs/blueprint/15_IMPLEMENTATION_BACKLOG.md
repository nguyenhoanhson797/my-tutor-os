# Implementation Backlog (Epics & Starter Stories)

Priority key: **P0** required for course-native MVP; **P1** required for strong first release; **P2** later marketplace/commercial expansion.

## EPIC E0 — Upstream baseline and fork hygiene (P0)
- [ ] E0.1 Pin exact upstream tag + commit SHA and record in `docs/reference/refs/UPSTREAM_BASELINE.md`.
- [ ] E0.2 Reproduce clean install/start/test in CI.
- [ ] E0.3 Add license/NOTICE/dependency inventory and fork attribution policy.
- [ ] E0.4 Map routes, API routers, storage, Book Engine, Course Study, Memory, task runtime.
- [ ] E0.5 Add ADRs for course domain, tenancy, block contract, storage.

## EPIC E1 — Course domain (P0)
- [ ] E1.1 Course draft CRUD and ownership.
- [ ] E1.2 Module/lesson CRUD and stable ordering.
- [ ] E1.3 Learning objectives, prerequisites, metadata.
- [ ] E1.4 Publish immutable course release.
- [ ] E1.5 Release diff and changelog.
- [ ] E1.6 Enrollment references exact release.

## EPIC E2 — Lesson block runtime (P0)
- [ ] E2.1 Typed block registry and schema validation.
- [ ] E2.2 Heading/rich text/callout/image/file renderer.
- [ ] E2.3 Single-choice and multi-choice quiz renderer/evaluator.
- [ ] E2.4 Flashcards and completion events.
- [ ] E2.5 Diagram/code/video block support.
- [ ] E2.6 Same renderer in editor preview and learner reader.
- [ ] E2.7 Version migration and unsupported-block fallback.
- [ ] E2.8 Content security and HTML/URL sanitization.

## EPIC E3 — Creator experience (P0)
- [ ] E3.1 Course outline tree.
- [ ] E3.2 Block palette and keyboard accessible insert/reorder.
- [ ] E3.3 Property editor and inline rich text.
- [ ] E3.4 Autosave, revisions, conflict detection.
- [ ] E3.5 Lesson preview and course validation.
- [ ] E3.6 Publish flow and version history.

## EPIC E4 — Learner experience (P0)
- [ ] E4.1 Course overview and syllabus.
- [ ] E4.2 Lesson reader with outline and next/previous.
- [ ] E4.3 Enrollment and access checks.
- [ ] E4.4 Block/lesson progress writes.
- [ ] E4.5 Resume and course completion.
- [ ] E4.6 Notes/bookmarks private to learner.

## EPIC E5 — Assessment & mastery foundation (P0/P1)
- [ ] E5.1 Assessment attempt schema and protected answer keys.
- [ ] E5.2 Deterministic scoring policies.
- [ ] E5.3 Result review and retake policy.
- [ ] E5.4 Skill/concept taxonomy v1.
- [ ] E5.5 Mastery evidence records.
- [ ] E5.6 Explainable mastery summary.

## EPIC E6 — Personal learning agent (P1)
- [ ] E6.1 Structured learner profile and preferences.
- [ ] E6.2 Goal CRUD.
- [ ] E6.3 Learning event outbox + worker.
- [ ] E6.4 Memory provenance, confidence, inspect/edit/delete.
- [ ] E6.5 Agent context/tool permission boundary.
- [ ] E6.6 Course recommendation and rationale.
- [ ] E6.7 Learning path proposal.
- [ ] E6.8 Daily schedule proposal and confirmation.
- [ ] E6.9 Contextual lesson tutor.
- [ ] E6.10 Agent cost/latency/acceptance telemetry.

## EPIC E7 — Course package portability (P1)
- [ ] E7.1 Define package manifest and schema version.
- [ ] E7.2 Export release + allowed assets.
- [ ] E7.3 Safe ZIP validation and extraction.
- [ ] E7.4 Import into private draft.
- [ ] E7.5 Unsupported block and migration report.
- [ ] E7.6 Preserve attribution/license and provenance.

## EPIC E8 — Cloud SaaS foundation (P0/P1)
- [ ] E8.1 Self-service auth and account recovery.
- [ ] E8.2 Tenant/workspace model.
- [ ] E8.3 Server-side object-level authorization.
- [ ] E8.4 Object storage and signed asset links.
- [ ] E8.5 Queue/worker idempotency and retries.
- [ ] E8.6 LLM gateway/provider profiles.
- [ ] E8.7 Usage metering, per-tenant limits, cost controls.
- [ ] E8.8 Audit logs, backups, restore drill.
- [ ] E8.9 Account export and deletion.

## EPIC E9 — Private collaboration (P1)
- [ ] E9.1 Organization and membership.
- [ ] E9.2 Invitation and role management.
- [ ] E9.3 Group/private course grants.
- [ ] E9.4 Organization library and assignments.
- [ ] E9.5 Aggregate reporting with privacy policy.

## EPIC E10 — Marketplace (P2)
- [ ] E10.1 Public course catalog/search/filter.
- [ ] E10.2 Creator profile and listing editor.
- [ ] E10.3 Submission review and moderation queue.
- [ ] E10.4 Reviews/reports/takedown/appeals.
- [ ] E10.5 Payment adapter and receipts.
- [ ] E10.6 Refunds/chargebacks/tax/payout reconciliation.

## Cross-cutting quality gates
- [ ] Unit/contract/e2e tests for every critical journey.
- [ ] Cross-tenant negative tests for all new resource APIs.
- [ ] Accessibility review on block/editor components.
- [ ] Observability and failure-state UI for every async task.
- [ ] Documentation, ADR, migration, and rollback plan.
