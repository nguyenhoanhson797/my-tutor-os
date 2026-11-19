# Roadmap to Real Users

> **Status:** Proposed — owner decisions in §7 are open.
> **Date:** 2026-11-09
> **Scope:** From the current tree to (A) a private beta with real users and
> (B) a public launch.
> **Basis:** Read-only audit of `monolith/application/`, `monolith/deploy/`, `monolith/runtime/`, the
> 2026-11-01 UI-rebuild plan, and the 2026-11-02 handoff. No tests were rerun
> for this document; the evidence below is the latest recorded evidence.

## 1. The target

“Ready for a real user” means two different gates. Do not blur them.

### Gate A — First real users (private beta)

An invited person, on a public HTTPS URL, can:

1. Sign up or accept an invite, verify their email, and sign in.
2. Browse the catalog, open a published course, enroll, read the lesson,
   submit a quiz, see progress, and resume on a second device.
3. A verified creator can create a course, add blocks, preview, publish it,
   and make it discoverable.
4. An operator can receive a report, take content down, and record the action.
5. A backup taken off the server restores on a clean machine.
6. The release has a tag, a repeatable deploy, and a rollback path.
7. A verified user can run one real agent task; `agent/status` is `available`,
   the daily token cap is enforced, and lessons still work when the provider is
   down.

This is the first milestone that matters. Everything else is secondary.

### Gate B — Public launch

Gate A plus:

- Open signup protected by Turnstile, with working SMTP verification.
- Observability: uptime, error reporting, metrics, disk/backup alerts.
- Accessibility and i18n gates that fail the build, not just report.
- Independent security review and dependency/image scanning.
- Published terms, privacy policy, content policy, and takedown contact.
- A support channel and an incident/rollback runbook.
- Load and capacity evidence for the expected beta cohort.

## 2. Where we are

### What already works

| Area | Evidence |
|---|---|
| Backend product API | ~160 routes under `/api/v1`, 58 tables, migrations `0001`–`0023`, real services (no stub handlers). |
| Auth and tenancy | Signup/login/session, Google OIDC, email verification/recovery, CSRF, rate limits, tenant isolation, route-auth sweep. |
| Course core | Drafts, ETags, block validation, immutable releases, protected answer keys, preview, publish, release diff. |
| Learning core | Enrollment, progress, resume, four quiz types graded server-side, notes, completion, upgrade mapping. |
| Sharing and catalog | Grants, invites, unlisted links, public catalog/search, reviews, reports, takedown/appeal. |
| Planner and paths | Goals, plans, today, deterministic schedule, paths, following. |
| Agent | Tasks, events, proposals, caps, provider probe. **Verified locally on 2026-11-09:** `qwen3.8-flash` returns `available`, and a `home_chat` task succeeded with `tool_call` → `tool_result` → `content`. The old `ds/deepseek-flash` model returned 503. Production compose still disables the agent. |
| Agent engines | The existing tool loop is the default. An optional LangGraph engine handles `home_chat` behind `PLATFORM_AGENT_ENGINE=langgraph`; it reuses the same tool allowlist, authorization, budgets and task contract. **Verified locally on 2026-11-09:** a `home_chat` task succeeded with `tool_call` → `tool_result` → `content`, one tool call, and `adapter_version=langgraph-v1`. See `docs/blueprint/20_AGENT_ENGINES.md`. |
| Tests | Backend full gate: **641 passed, 1 skipped** (2026-11-03). Real-stack E2E J1, J2, J4, J5, J6 passed. |
| Web | 38 pages, API-backed learner/market/studio surfaces, 126 Vitest files, typecheck/lint/build scripts. |
| Deploy | Rehearsal stack built and ran: `deploy-rehearsal-8.exit` = 0, `/api/v1/health` = 200, internal TLS. |
| Integration profiles | `PLATFORM_PROFILE=local|free|scale` validates adapter seams at startup; `/api/v1/health/integrations` probes them without leaking values. `monolith/deploy/compose.managed.yaml` runs the same image against external PostgreSQL/Redis/S3. See `docs/blueprint/19_INTEGRATION_ADAPTERS.md`. |

### What is not ready

| Gap | Why it blocks real users |
|---|---|
| No product journey E2E in Playwright | The creator→publish→learner→quiz→progress path is not regression-guarded. The existing Playwright files are legacy audits. |
| `/settings` 404 in product-only mode | The account menu links there. There is no product profile/password/email surface. |
| Agent is not enabled in production | The real agent works locally, but `compose.prod.yaml` still hard-codes `PLATFORM_AGENT_ENABLED=false`; enabling it needs a reviewed flag change, provider prices, and a provider-down fallback test. |
| Public creator page requires sign-in | `/creators/[id]` is routed public but the component gates on session. |
| No terms/privacy/consent | Signup has no legal acceptance, and the legal pages/takedown contact are owner inputs. |
| No release tag, no root CI, no image registry | `deploy.sh <tag>` cannot run as-is; nothing builds/tests/deploys automatically. |
| Production env is incomplete | SMTP, Turnstile, and Google OAuth values are empty; Turnstile with an empty secret fails startup. |
| No off-server backup proof | Rehearsal restore passed locally; no second-machine drill, no ledger copy. |
| No observability | No metrics, error reporting, uptime/disk alerts; health is shallow. |
| No security scanning | No root CI scan, no image scan; MinIO AGPL sign-off is open. |
| File authorities block multi-host scale | The deletion ledger, staged-object registry and agent workspace are local files. One host is fine; multiplying app hosts needs shared adapters first. |
| Migration `0012` ordering hazard | A database stamped at `0013+` silently skips it. |
| Dirty product edges | Legacy `/admin/users` and `/handoff` routes, global error boundaries missing, hard-coded English in some surfaces. |

## 3. Strategy

1. **Private beta first, public second.** The core loop is already usable; the
   fastest path to a real user is a small invited cohort, not a full public
   launch.
2. **Ship the deterministic product; put the real agent behind a flag.** The
   product thesis is “structured content first, agent second.” The agent works,
   but ordinary reading, quizzes, and progress must never depend on it. Enforce
   the daily token cap and prove the provider-down path before beta.
3. **Free catalog only.** Payments, payouts, tax, and creator revenue share stay
   out of the first launch.
4. **English first.** Do not gate the beta on native review of every locale.
   Add strict i18n before public launch.
5. **One release train.** Every phase ends with a tag, a green gate, and a
   recorded evidence file. No “works on my machine” release.
6. **Use the existing plan as a feature backlog, not a release plan.** Several
   UI-rebuild tasks are already implemented; the audit labels in §2 are the
   current truth.

### Phase map

| Phase | Outcome | Indicative duration* |
|---|---|---|
| P0 — Release baseline | Clean, tagged, reproducible tree with CI | 3–5 days |
| P1 — Beta product readiness | Product P0 gaps closed; staging signup/publish works | 1.5–2.5 weeks |
| P2 — First real users | Public HTTPS beta, backups, security review, invited cohort | 1.5–3 weeks |
| P3 — Public launch ready | Observability, a11y, i18n, marketplace/admin, support | 3–5 weeks |
| P4 — Post-launch | AI enablement, organizations, commerce, certificates | after Gate B |

\* Indicative for one full-time engineer, assuming the audit is accurate and no
new product scope is added. Not a commitment.

```mermaid
flowchart LR
  P0[P0 Baseline] --> P1[P1 Beta product]
  P1 --> P2[P2 First real users]
  P2 --> BETA{Gate A\nprivate beta}
  BETA --> P3[P3 Public launch]
  P3 --> PUB{Gate B\npublic launch}
  PUB --> P4[P4 Post-launch]
```

## 4. Critical path

1. Freeze the current tree, rerun all gates, and tag `v0.1.0-beta.1`.
2. Add root CI so the tag cannot rot.
3. Automate the two product journeys: creator publish and learner completion.
4. Fix the three product dead ends: `/settings`, AI-authoring promises, public
   creator profile.
5. Put legal pages and signup consent in place.
6. Prove SMTP + Turnstile end-to-end in staging.
7. Provision the Linux host, DNS, TLS, and production env.
8. Prove off-server backup and a second-machine restore.
9. Run the independent security review and resolve criticals.
10. Invite the first cohort; fix what they actually hit.

## 5. Backlog by phase

Sizes: **S** = up to 1 day, **M** = 1–3 days, **L** = 3–5 days.
Every task also follows the Definition of Done in §9.

### P0 — Release baseline

| ID | Task | Scope | Size | Acceptance |
|---|---|---|---|---|
| P0.1 | Clean the baseline and create the beta tag | `fork-baseline-and-audit` | S | Working tree clean; full backend, web, migration, and build gates rerun on the tagged commit; evidence recorded; `v0.1.0-beta.1` exists. |
| P0.2 | Add the root CI pipeline | `fork-baseline-and-audit` | M | GitHub Actions at repo root runs web `check:fast`, backend `tests/platform`, migration round-trip, and both builds; failures block merge. |
| P0.3 | Reconcile status docs and the runbook | `hosted-operations` | S | `PROGRESS.md`, `VALIDATION.md`, `rehearsal-checklist.md`, and runbook paths/claims match the current tree; stale “not run” and `deeptutor/` paths removed. |

### P1 — Beta product readiness

| ID | Task | Scope | Size | Acceptance |
|---|---|---|---|---|
| P1.1 | Automate the creator publish journey | `lesson-authoring-and-rendering` | M | Playwright: sign up/verify → create course → add blocks → preview → publish → public listing. Runs in CI against a disposable stack. |
| P1.2 | Automate the learner course journey | `learning-records-and-assessment` | M | Playwright: discover → enroll → lesson → quiz → progress → reload/resume on a second context. Runs in CI. |
| P1.3 | Build the product settings page | `tenant-safe-cloud-foundation` | M | `/settings` resolves in product-only mode; profile display name, password change, email change/recovery, appearance; account menu link works. |
| P1.4 | Enable the real agent for beta | `personal-learning-loop` | M | Provider `qwen3.8-flash` verified; `agent/status` is `available`; one `home_chat` and one `builder_chat` task succeed; daily token cap enforced; provider-down path leaves lessons and quizzes working; no dead AI placeholders in the UI. |
| P1.5 | Fix public creator profiles and dead legacy routes | `creator-and-marketplace-ecosystem` | S | Anonymous `/creators/[id]` works; `/admin/users` and `/handoff` are removed, redirected, or hidden; nav has no 404s. |
| P1.6 | Add legal pages and signup consent | `tenant-safe-cloud-foundation` | M | Terms, privacy, content policy, takedown contact; signup records consent; links visible before account creation. |
| P1.7 | Add global error and not-found boundaries | `lesson-authoring-and-rendering` | S | `app/error.tsx`, `app/not-found.tsx`, and retry affordances for failed panels; no raw stack traces. |
| P1.8 | Prove SMTP and Turnstile in staging | `tenant-safe-cloud-foundation` | M | Signup → verification email → verify → login passes on staging; missing email adapter fails closed with a clear error; Turnstile rejects invalid tokens. |
| P1.9 | Assign an operator and test moderation | `creator-and-marketplace-ecosystem` | S | Operator bootstrapped; report → takedown → appeal → restore exercised through the product API; audit record visible. |
| P1.10 | Prove the `0012` migration upgrade path | `course-and-release-domain` | M | A database stamped at `0013+` upgrades to head with `0012` applied; or a forward migration replaces it; test proves it. |

### P2 — First real users (Gate A)

| ID | Task | Scope | Size | Acceptance |
|---|---|---|---|---|
| P2.1 | Provision the production host and TLS | `hosted-operations` | M | Linux host, DNS, ports 80/443, SSH key-only, firewall, unattended updates, Caddy ACME certificate; rehearsal overlay absent. |
| P2.0 | Choose the deployment profile and prove startup validation | `hosted-operations` | S | `PLATFORM_PROFILE=free` starts with real PostgreSQL/Redis/S3/SMTP/Google values; a missing seam fails with variable names only; `/api/v1/health/integrations` reports `ok` or a named degraded seam. |
| P2.2 | Fill production env and rotate secrets | `hosted-operations` | S | All owner values set; no `REPLACE_WITH_`; Redis/AI/database secrets rotated; `PLATFORM_AGENT_ENABLED=true` only after P1.4 and the price keys; env mode 600. |
| P2.3 | Prove off-server backup and restore | `hosted-operations` | M | Encrypted backup copied off-server, `rclone check` passes, second-machine restore passes all checks, deletion ledger copied/retained. |
| P2.4 | Run the release smoke and E2E twice | `hosted-operations` | S | `deploy.sh <tag>` exits 0; full `smoke-check.sh` and both product journeys pass twice; logs recorded. |
| P2.5 | Complete the security review and scanning | `tenant-safe-cloud-foundation` | M | Independent auth/invite/upload review; dependency and image scans; no critical/high unresolved; findings recorded. |
| P2.6 | Add basic uptime and error alerts | `hosted-operations` | S | External uptime check, API error-log alert, disk alert, backup-failure alert; on-call owner named. |
| P2.7 | Resolve the MinIO AGPL decision | `hosted-operations` | S | Legal sign-off recorded, or MinIO replaced with an S3-compatible provider; decision documented. |
| P2.8 | Run the first beta cohort | `learning-records-and-assessment` | M | 5–10 invited users complete the core journey; feedback captured; blockers triaged into the rail. |

### P3 — Public launch ready (Gate B)

| ID | Task | Scope | Size | Acceptance |
|---|---|---|---|---|
| P3.1 | Add the observability stack | `hosted-operations` | L | Structured logs, request IDs, metrics, error reporting, dashboards, and alerts for API, worker, DB, queue, and disk. |
| P3.2 | Add remaining rate limits and load evidence | `tenant-safe-cloud-foundation` | M | Limits on learning writes, course create/publish, reviews/reports, paths/org writes; load test at expected beta concurrency; indexes verified. |
| P3.3 | Add the accessibility gate | `lesson-authoring-and-rendering` | M | axe/Playwright scan on product routes; keyboard/focus fixes; WCAG AA review for learner, studio, marketplace, auth. |
| P3.4 | Add the strict i18n gate | `lesson-authoring-and-rendering` | M | Remove hard-coded UI literals; strict parity for every launch locale; native review recorded; `i18n:check` fails on regressions. |
| P3.5 | Complete marketplace and admin launch surfaces | `creator-and-marketplace-ecosystem` | L | Listing withdraw/status, public creator profile, search scope matches copy, operator queue, minimal user/tenant admin, audit log. |
| P3.6 | Publish the support and incident runbook | `hosted-operations` | M | Support channel, status page, incident severities, rollback drill, key-rotation drill, known-limitations page. |

## 6. Owner decisions needed before P2

| # | Decision | Recommendation |
|---|---|---|
| 1 | Private beta or public signup first? | Private beta with 5–10 invited users. |
| 2 | Hosting provider, region, and domain | Start on one free VM (Oracle Always Free ARM or GCP trial) with `PLATFORM_PROFILE=free`; move to managed services with `PLATFORM_PROFILE=scale` when traffic justifies it. |
| 3 | SMTP provider and from-address | Use a transactional provider (Postmark/SES/Resend); prove verification end-to-end. |
| 4 | Google OAuth at launch? | Optional. Either register the exact callback or hide the Google button for beta. |
| 5 | MinIO AGPL | Get written sign-off, or switch to an S3 provider before public launch. |
| 6 | Operator assignment | Name one operator for reports, takedowns, and appeals before the first cohort. |
| 7 | AI at launch | On for beta behind the token cap, with the deterministic lesson path independent; rotate the exposed key first. |
| 8 | Launch languages | English only for beta; add strict i18n and native review before public. |
| 9 | Legal review | Terms/privacy/content policy reviewed by counsel before public launch. |
| 10 | Backup destination | Off-server object storage with retention and a second-machine restore drill. |

## 7. Risks

| Risk | Impact | Mitigation |
|---|---|---|
| No automated product E2E | A regression can break the only journey real users need | P1.1/P1.2, then run in CI on every PR |
| SMTP/Turnstile unproven | Users cannot verify email; signup fails or is abused | P1.8 staging proof; fail closed |
| Production deploy untested on Linux | Launch-day failure | P2.1/P2.4; rehearse the exact tag on the host |
| Backup restore only local | Data loss is unrecoverable | P2.3 second-machine drill |
| Security review late | Auth/invite/upload defect reaches users | P2.5 before beta; no criticals |
| AI surfaces half-built | Users see promises the product cannot keep | P1.4 enable/gate; keep the deterministic path independent |
| Provider lock-in | A free-tier change or price rise forces a rewrite | Integrations are adapters behind `PLATFORM_PROFILE`; keep every new provider behind the same seam |
| Migration `0012` ordering | Silent schema drift | P1.10 proof or forward migration |
| MinIO AGPL | Legal exposure | P2.7 sign-off or replacement |
| Scope creep from the old 48-task plan | Beta slips | Release plan drives; feature plan is reference only |

## 8. Out of scope for the first real-user launch

- Payments, payouts, tax, refunds, creator revenue share.
- Native mobile apps.
- Full SCORM/xAPI compliance.
- Arbitrary third-party plugins or scripts.
- AI generation or tutoring in the critical path; the agent is optional and the
  product must work with the provider down.
- Organization rosters, bulk assignment, and advanced admin.
- Multi-region, HA, and auto-scaling for the first launch; the profile layer
  makes these a deployment change, not a rewrite, but the file authorities in
  §7 of `docs/blueprint/19_INTEGRATION_ADAPTERS.md` must become shared adapters first.
- Certificates with external verification.
- Real-time agent streaming (polling is enough).

## 9. Definition of Done for every task

- Acceptance criterion is demonstrable, not just “code written.”
- Tests cover the happy path and the relevant denial/error path.
- Every new product API has a cross-tenant negative test.
- Migration is reversible or has a documented forward-recovery plan.
- No secrets, learner PII, or private progress in logs or public payloads.
- Telemetry/error state exists for new async work.
- Accessibility checked for changed components.
- Runbook/ADR updated when behavior or operations change.
- Evidence file recorded in `docs/implementation/VALIDATION.md` or the
  Context Rail run.

## 10. Immediate next actions

1. **Freeze feature work.** The owner authorizes one reviewed baseline commit.
   It must include the integration adapters and the LangGraph engine.
2. Make root CI required and green on that commit; reconcile the status docs.
3. Tag `v0.1.0-beta.1` on the reviewed commit and close the two active
   implementation tasks against it.
4. Write the two product Playwright journeys.
5. Fix `/settings`, the remaining AI placeholders, and the public creator page.
6. Prove SMTP and Turnstile on a real staging host.
7. Provision the beta host, fill `monolith/deploy/.env`, and run the first backup/restore
   drill.
8. Enable the real agent in production after P1.4, with the price keys and a
   provider-down test.

## 11. Tracking

The Context Rail store is seeded with one task per backlog row, filed under the
matching scope and tagged `phase-0` … `phase-3`, plus `launch-blocker` or
`public-launch`. Four milestones (`m0-release-baseline` …
`m3-public-launch-ready`) record the phase gates.

The dependency graph is explicit: the beta tag depends on CI and the docs
reconciliation; P1 depends on the tagged baseline; P2 depends on the last P1
gate; P3 depends on the beta cohort. Use:

```powershell
rail read status     # the blocker-aware view; only unblocked work is executable
rail next            # the candidate queue, including blocked items
rail why <slug>      # the proof a task still needs
```

At seeding time the only executable tasks are **P0.2 (root CI)** and
**P0.3 (reconcile status docs)**. Everything else is intentionally blocked
until the phase before it closes.

The 2026-11-09 CTO review added the post-beta scale tasks and re-sequenced P2
around the host and environment. The live operational record is the Context
Rail note `cto-review-2026-11-09-release-sequence-and-scale-gates`; see §13.

## 12. Sources

- `mytutoros-api/` - BE product API, domain modules and backend suites.
- `mytutoros-agent/` - Agent runtime and its test suite.
- `mytutoros-web/` - extracted product web app and tests.
- `monolith/application/` - the monolith kept deployable until the `monolith-final` cutover.
- `monolith/deploy/` - Compose stack, scripts, rehearsal evidence.
- `docs/blueprint/19_INTEGRATION_ADAPTERS.md` - profiles, adapter matrix, free/scale path.
- `docs/blueprint/20_AGENT_ENGINES.md` - tool loop and LangGraph adapter.
- `docs/operations/CLOUD_MVP_RUNBOOK.md` - go-live checklist and known gaps.
- `.superpowers/sdd/2026-11-01-mytutoros-ui-rebuild/handoff-2026-11-02.md` and
  `progress.md` — latest implementation ledger.
- `docs/blueprint/10_ROADMAP_AND_DELIVERY.md` and `docs/blueprint/15_IMPLEMENTATION_BACKLOG.md` -
  earlier product roadmap and backlog; superseded for release sequencing by
  this document.

## 13. CTO review - 2026-11-09

**Verdict:** the product core is usable and the agent/adapters are real, but
the release is blocked by release discipline, not missing features. The working
tree and the Context Rail store are uncommitted, and the two
implementation-complete tasks cannot pass the done gate without a candidate
commit. Freeze feature work, commit the reviewed baseline, make CI and docs
true, tag `v0.1.0-beta.1`, and close the active tasks against that commit.

**Sequence**

| Phase | Exit |
|---|---|
| P0 | Reviewed baseline committed; root CI green; status docs true; `v0.1.0-beta.1` tagged; both active tasks closed against the commit. |
| P1 | Both product E2E journeys; settings, legal/consent and public creator; SMTP/Turnstile staging proof; real-agent beta proof with caps and price keys. |
| P2 | Host/TLS; production env and key rotation; off-server backup restore; security review; release smoke twice; 5–10 invited users. |
| P3 | Observability, load evidence, accessibility, strict i18n, marketplace/admin, support runbook. |
| Post-beta | Database/search hardening, shared file authorities, queued email/uploads, indexed search, retention, load capacity. |

**Scale gates (post-beta, not launch blockers)**

| Gate | Current state | Task |
|---|---|---|
| File authorities | Deletion ledger, staged registry and agent workspace are local files | `replace-file-authorities-with-shared-adapters` |
| Catalog/database | ILIKE without trigram/FTS, creator N+1, default pool | `harden-catalog-and-database-for-scale` |
| Email/uploads | Identity email is synchronous; uploads buffer 25 MiB | `move-identity-email-and-uploads-off-the-request-path` |
| Search | Application-side scan of accessible courses | `replace-application-search-with-an-indexed-adapter` |
| Retention | Jobs, tasks, events and conversations grow unbounded | `add-job-and-agent-table-retention` |
| Capacity | No load test or measured baseline | `add-remaining-rate-limits-and-load-evidence` |

**Recorded in Context Rail**

- CTO note: `cto-review-2026-11-09-release-sequence-and-scale-gates`
- Decisions: `keep-the-python-core-and-react-frontend`,
  `free-profile-first-then-scale`,
  `langgraph-is-opt-in-and-the-tool-loop-stays-the-default`,
  `freeze-feature-work-until-the-baseline-is-tagged`,
  `no-langsmith-tracing-by-default`
- Critical risk: `uncommitted-baseline-blocks-the-release`
- High risks: `external-integrations-are-owner-blocked`,
  `exposed-llm-key-is-not-rotated`, `file-authorities-are-single-host`,
  `no-capacity-evidence-yet`

**Next action:** the owner authorizes the reviewed baseline commit. The commit
must include the integration-adapter and LangGraph work; use it to close those
two tasks, then tag.
