---
primitive: note
preset: note
title: 'CTO review 2026-11-09: release sequence and scale gates'
tags:
- cto-review
- roadmap
- phase-0
created: '2026-11-09T15:05:00Z'
updated: '2026-11-11T12:52:15Z'
about:
- '[[ship-the-mytutoros-course-native-learning-mvp]]'
---
# CTO review — 2026-11-09

## Verdict

The product core is usable and the agent/adapters are real, but the release is blocked by release discipline, not missing features. The working tree is dirty, the Context Rail store is untracked, and the two implementation-complete tasks cannot pass item_done without a candidate commit. Freeze feature work; review and commit the baseline; make CI and docs true; tag v0.1.0-beta.1; close the active tasks against that commit.

## Current state

- Local production stack is healthy: PostgreSQL 0023, Redis, MinIO, ClamAV, Caddy; 22 existing users preserved.
- Real agent works: qwen3.8-flash available; home_chat succeeded with tool_call -> tool_result -> content.
- LangGraph home_chat works live: adapter_version=langgraph-v1, one tool call, 1,336 estimated tokens.
- Integration profiles and managed Compose are implemented; /api/v1/health/integrations returns ok locally.
- Platform suite: 351 passed, 525 skipped; agent suite: 500 passed, 13 skipped; targeted profile/LangGraph tests: 20 passed, 1 skipped.
- 36 open tasks (29 release plus 7 agent/scale follow-ups), 0 done, 2 doing (the two implementation tasks), 4 phase milestones. The store is not committed.
- Public host, Google OAuth, SMTP, Turnstile and rotated LLM key are still owner-bound.

## Sequence

P0 — this week: review and commit the baseline; make root CI required; reconcile status docs; tag v0.1.0-beta.1; close the two active tasks against that commit.

P1 — next 1–2 weeks: both product E2E journeys, settings page, legal/consent, public creator, SMTP/Turnstile staging proof, real-agent beta proof (builder_chat + caps + provider-down), price keys and key rotation.

P2 — first real users: host/TLS, production env and secret rotation, off-server backup/restore, security review, release smoke twice, invited beta cohort.

P3 — public launch: observability, load evidence, accessibility, strict i18n, marketplace/admin, support and incident runbook.

Post-beta scale: catalog/database hardening, shared file authorities, queued identity email and uploads, indexed search, job/agent retention, load capacity. These do not block the beta; they gate 1M.

## Scale gates

1. File authorities: deletion ledger, staged-object registry and agent workspace are single-host.
2. Catalog search: ILIKE without trigram/FTS and per-row creator lookup.
3. Database connections: default pool, no statement timeout; pooler needed.
4. Synchronous identity email and buffered 25 MiB uploads.
5. No load or capacity evidence.
6. Observability/exporters.

## CTO operating setup (2026-11-09)

- The CTO profile now reads overview, status, next and gate at every session boundary and keeps this note, the task graph and the roadmap current.
- Lean testing is active project-wide: convention `lean-testing-policy`, skill `workspace/skills/lean-testing.md`, and the decision below. Test-first is retired; lean testing is the only test policy.
- CTO profile methods include overview and gate; engine changes stay flag-gated with evidence and rollback.

## Decisions

- [[retire-test-first]]
- [[adopt-lean-testing-project-wide]]
- [[keep-basic-pack-for-the-phase-gated-release]]
- [[keep-the-python-core-and-react-frontend]]
- [[free-profile-first-then-scale]]
- [[langgraph-is-opt-in-and-the-tool-loop-stays-the-default]]
- [[freeze-feature-work-until-the-baseline-is-tagged]]
- [[no-langsmith-tracing-by-default]]

## Risks

- [[uncommitted-baseline-blocks-the-release]] (critical)
- [[external-integrations-are-owner-blocked]] (high)
- [[exposed-llm-key-is-not-rotated]] (high)
- [[file-authorities-are-single-host]] (high)
- [[no-capacity-evidence-yet]] (high)
- [[catalog-search-query-risk]] (medium)
- [[langgraph-tracing-privacy-risk]] (medium)

## Active work closeout

- [[formalize-integration-adapters-and-deployment-profiles]]: implementation complete; close against the beta candidate commit.
- [[add-the-langgraph-agent-engine]]: implementation complete; close against the beta candidate commit. Write-surface follow-up is [[extend-langgraph-to-builder-write-surfaces]]; Deep Agents is [[add-the-deep-agents-planning-engine]].

## Rail full-power setup (2026-11-09)

- Three acceptance checks are declared: `langgraph-adapter-tests`, `integration-profile-tests` and `root-ci-workflow`. They run after the baseline commit; untracked or dirty inputs never count as proof.
- Root CI now has a Context Rail gate job (`rail gate`). It will block merge until the store is committed and the charter approval is refreshed.
- The pack stays `basic`. `flow`/`scrum` would require a story/sprint re-seed and a new pack approval; revisit after beta.
- The builtin code graph timed out at 30 seconds on this repository, so there is no snapshot. This is a warning, not a release blocker; use task paths for code areas until a faster provider is available.
- The CTO/implementer/reviewer profiles and management/worker/validator skills are installed. The loop is available; no dispatch started while the baseline is uncommitted.
- Gate status: 1 error (`approval_mismatch` on `charter.md`) and 1 warning (`code_graph_unavailable`). The human must refresh approval with `rail approve charter --confirm "APPROVE charter" --confirmer LENOVO`; after a pack change, approve the pack too. The CTO cannot approve on the human's behalf.

## Next action

First refresh the charter approval, then authorize the reviewed baseline commit. The commit must include the adapter and LangGraph changes; use it to close the two doing tasks, then tag v0.1.0-beta.1. Do not start another feature before that.



