# 03 — Model and fixed grammar (architecture)

Status: review
Date: 2026-11-05
Owner: UI architecture
Profiles: P1 Learner, P2 Creator, P3 Organization, P4 Catalog, P5 Operator

## Profile axis and maturity

The real axes are **tenant kind** (personal / organization), **role** (`owner|admin|creator|learner|viewer`), and **surface context** (Learn / Create / Discover / Operate). This is not a pack platform.

| Maturity | Meaning | This plan |
|---|---|---|
| L0 fixed | One hardcoded UI | Not the target |
| **L1 contexts** | Tenants/roles/surfaces vary; views hardcoded | **Current** |
| **L2 declared** | Views, populations, grouping, capabilities compiled | **Target** |
| L3 packs | Workflows, gates, execution compiled per pack | Out of scope |

The plan does not promise arbitrary verticals. It promises that **labels, populations, and conditional controls are compiled**, so a new role or tenant kind does not require a layout branch.

## Readiness

| Question | Answer |
|---|---|
| Is there a compiled context read the UI can consume? | **No.** `GET /auth/session` returns memberships and roles, but not the actor's effective capabilities; permissions are derived client-side today. |
| Do granular reads exist? | **Yes.** Courses, releases, enrollments, plans, mastery, catalog, organizations, agent status, notifications, jobs, admin queues. |
| Consequence | The **shell/capability layer is `blocked-on-compiler`** until `GET /api/v1/ui/context` exists (`09-context-contract.md`). Individual views can render from granular reads once the shell supplies the actor and mode. |
| First engineering task | S0 — context read and shell bootstrap. Not a surface redesign. |

## Fixed grammar

These are engine guarantees. A profile may change words, populations, and which optional surfaces exist. It may not change any row below.

| Area | Guarantee | Source |
|---|---|---|
| **Tenancy** | `platform_tenants.kind` is `personal` or `organization`; active tenant is explicit; cross-tenant access is limited to course/release/asset read/export. | `identity/models.py`, `context.py`, `permissions.py` |
| **Roles** | `owner`, `admin`, `creator`, `learner`, `viewer`; operator is a user flag, not a role. Denied controls are **absent**, not disabled. | `identity/service.py`, `admin/service.py` |
| **Course identity** | One `CourseDraft` with `content` JSONB, `revision`, `visibility` (`private|unlisted|public`), `imported`. No draft-status column, no review/archive state. | `courses/models.py`, `courses/service.py` |
| **Release** | `CourseRelease` is an immutable snapshot with `release_number`, `draft_revision`, `content_hash`. Updates are rejected. | `courses/models.py` |
| **Content hierarchy** | Course → Module → Lesson → Block are Pydantic schemas inside draft `content` / release `snapshot`; module/lesson/block have no tables. Stable UUIDs; duplicate IDs and positions rejected. | `courses/schemas.py` |
| **Block registry** | `heading`, `rich_text`, `callout`, `divider`, `quote`, `image`, `file_embed`, `video`, `code`, `diagram`, `quiz.single_choice`, `quiz.multiple_choice`, `quiz.true_false`, `quiz.fill_blank`, `flashcards`, `reflection`. Each has `completionPolicy {mode: view|answer|manual, required}` and `visibility: learner|instructor`. | `content/registry.py` |
| **Answers** | `ReleaseAnswer` is immutable and protected; the reader projection strips `answer`, `explanation`, and `instructor` blocks. | `courses/service.py` |
| **Enrollment** | Unique `(tenant, learner, release)`; `status active|completed`; `resume_lesson_id`, `completed_lesson_ids`, `progress_percent`. Enrollment pins one release. | `learning/models.py` |
| **Lesson completion** | A lesson is complete when every block with `completionPolicy.required` is in `completed_block_ids`. `answer` blocks require a passed attempt. | `learning/service.py` |
| **Course progress** | `progress_percent = completed lessons / total lessons in the pinned release`. Status becomes `completed` when all lessons are complete. | `learning/service.py` |
| **Path progress** | Completed course enrollments / path items (`/paths/following`). Path and course progress are different quantities. | `paths/service.py` |
| **Attempts** | Immutable; one row per `(enrollment, release, block, attempt_number)`; deterministic grading for objective types. | `learning/models.py`, `grading.py` |
| **Mastery** | `new|developing|strong` from graded attempts (`/mastery/topics`); evidence/confidence from `platform_mastery_evidence` (`/mastery`), written asynchronously. No attempts = `new`, never an invented level. | `mastery/service.py` |
| **Plan** | `proposed|accepted`; items are stored in `schedule.items` with `status scheduled|skipped|snoozed` and `rationale`. `/plans/today` returns a bare array. | `planner/models.py`, `service.py` |
| **Agent** | On-demand tasks with job states `queued|running|succeeded|failed|cancelled`; write tasks produce proposals (`pending|accepted|partially_accepted|discarded|stale`), never direct writes. Availability is `available/reason`, not a steady “online”. | `agent/tasks.py`, `policy.py` |
| **Listing** | `pending|approved|rejected|suspended|appealed|removed`; the normal submit path creates `approved`. `price` is `"free"`, `commerce_available` is `false`. | `catalog/service.py` |
| **Reviews** | Require an authorized active/completed enrollment for that exact release; one per learner; creator cannot review own listing. Review list requires authentication. | `catalog/service.py` |
| **Organization** | Reporting returns counts + average progress only; no learner identifiers, attempts, notes, or memory. | `organizations/service.py` |
| **Writes** | `ActorContext` on every route; `If-Match` revision for drafts; idempotency keys for progress, attempts, enrollment, plan accept, jobs. | `dependencies.py`, routers |
| **Refusal** | Typed `code`/`message`/`details`; stale revision → `revision_conflict`; cross-tenant → `not_found`; stale proposal → 409 `stale`. | platform errors |

## Documented but not compiled — absent

These appear in `docs/` or the mockups but have no compiled fact. The UI must not render a control, badge, lane, or placeholder for them.

| Not compiled | Evidence | UI behavior |
|---|---|---|
| Course `In Review`, `Archived`, `Superseded` states | `CourseDraft` has only `visibility`; releases are immutable, not stateful | No state badge, no review queue, no archive action |
| Forced upgrade | Only explicit `upgrade-preview` + `upgrade` | No policy notice; upgrade is a learner action with a diff |
| Per-preset completion rules | One course rule: all required blocks → all lessons | No rule editor, no per-module percentage |
| Roster | No read endpoint | No roster table |
| Bulk assignment | No endpoint; assignment is one learner + one release | No bulk bar |
| Per-learner organization report | Aggregate only | No individual row |
| Commerce / price / checkout | `commerce_available=false` | No price, no buy, no payout |
| Anonymous sample lesson | Anonymous listing detail returns metadata only | “Sign in to preview” |
| Agent “online” presence | `/agent/status` is `available` + `reason` | Ready / Working / Needs review / Failed, or absent |
| Notification preferences | No model/route | No preferences screen |
| Group list / members read | Write routes only | No group table; invite dialog only |
| `needs_review` progress state | Progress is `not_started → in_progress → completed` (derived) | No “needs review” chip |
| Course review/approval queue | Course has no review state | No course moderation queue |

## Domain graph

```text
Tenant (personal | organization) 1 ── * Membership * ── 1 User
  │                                                      │
  └─ owns ── Course 1 ── * CourseRelease (immutable)     │ is_operator
                  │            │                         │
                  │            ├─ * Module ── * Lesson ── * Block
                  │            │                         │
                  │            └─ * ReleaseAnswer       │
                  │
                  └─ * LearningPath 1 ── * PathItem * ── 1 CourseRelease

User 1 ── * Enrollment * ── 1 CourseRelease
  │             ├─ * LessonProgress
  │             ├─ * Attempt (immutable) ── * MasteryEvidence
  │             └─ * Note
  │
  ├─ * Goal 1 ── * LearningPlan 1 ── * PlanItem (schedule JSON)
  ├─ 1 LearningProfile
  ├─ * MemoryFact
  └─ * AgentTask 1 ── * AgentEvent
                    └─ * DraftProposal

CourseRelease 0..1 ── 1 CatalogListing 1 ── * CatalogReview
                                          └─ * ModerationReport ── * ModerationAudit
LearningPath  0..1 ── 1 CatalogListing
```

Relations and the question each answers:

| Relation | Answers | Where it is shown |
|---|---|---|
| Containment (tenant → course → module → lesson → block) | Where does this sit? | Builder outline, lesson breadcrumb |
| Publication (course → release → listing) | What is public, and which snapshot? | Releases, listing detail |
| Enrollment (user ↔ release) | What am I learning? | Today, My Courses, reader |
| Verification (attempt/evidence → mastery) | What proof is owed? | Progress, evidence hover |
| Ownership (tenant/user → course/listing) | Who may edit or publish? | Studio, My listings |
| Memory (goal/plan → item) | Why is this next? | Today rationale, Planner |
| Resolution (report → audit → state) | What happened to this listing? | Operate queue, audit |

## Profile inventory

One sample is used throughout: learner **Alex Carter**, creator **John Doe**, course **Fullstack Web Development**, organization **Northwind**. No profile mixes another sample's vocabulary into the same view.

| Fact | P1 Learner | P2 Creator | P3 Organization | P4 Catalog | P5 Operator | Source |
|---|---|---|---|---|---|---|
| **Scope** | Personal tenant | Personal or org tenant | Organization tenant | Public surface | Platform | `identity` |
| **Roles** | `learner`, `creator` can also learn | `creator`; `owner/admin` can manage | `owner/admin` manage; `learner` learns | anonymous or any signed-in | `is_operator` | `identity/service.py` |
| **Unit** | Lesson | Block | Assignment | Listing | Report / listing | — |
| **Container** | Course → module → lesson | Course draft → module → lesson → block | Org → assignment | Listing → release or path | Queue | `courses`, `organizations` |
| **Primary population** | My enrollments + today's plan items | My editable drafts + pending proposals | Org library + assignments | Approved listings | Listings by state / open reports | endpoints |
| **Grouping** | Course, day | Outline order | Due date | Featured, filters, sort | State | endpoints |
| **States** | Enrollment `active|completed`; plan `proposed|accepted`; item `scheduled|skipped|snoozed` | Draft revision; release published; proposal `pending…stale` | Assignment due/overdue (derived) | Listing `pending|approved|rejected|suspended|appealed|removed` | Report `open|dismissed|actioned` | models |
| **Completion** | Required blocks → lesson → all lessons; path = enrollments/items; mastery = evidence | Publish readiness = validation clean + verified email + revision match | Assignment is not a completion rule; learner completion is per enrollment | No completion; enrollment governs | No completion | services |
| **Evidence** | Attempts, progress, mastery evidence | Validation issues, release diff | Aggregate report only | Reviews (enrolled only) | Reports, audit | services |
| **Gates** | None beyond access | Validate, verified email, `If-Match`, listing state | Verified email for invites | Signed-in for preview/reviews | Operator access, legal transitions | routers |
| **Actions** | Enroll, resume, complete block, attempt, note, accept/skip/snooze plan, ask agent | Create, add/reorder, validate, preview, publish, export, list, appeal, grant | Invite, assign, switch workspace, publish profile | Sign in, preview, enroll, review, report | Approve, reject, suspend, restore, remove, dismiss, curate | routers |
| **Bulk** | None | None (multi-select only inside outline reorder) | None | None | None | no endpoints |
| **Notifications** | Narrow: invites; no progress/assignment kinds | Listing approved/rejected/removed/suspended/restored | Invite received | — | — | `notifications` |
| **Labels** | Course, module, lesson, path, plan | Course, draft, release, module, lesson, block | Organization, library, assignment, report | Course, path, listing, creator | Listing, report, appeal, audit | `ui/context` target |
| **Lifecycle** | Progress is append-only; upgrade explicit | Draft revisions; releases immutable; proposal stale on revision change | Membership revocation | Listing transitions; review remains | Audit immutable | models |
| **Portfolio** | Personal vs organization workspace switch | Same | Same | Public creator/org pages | Global queues | `workspaces` |

## Population and grouping per view

The declared population wins. A view must not silently widen to “all courses” or “all listings”.

| View | Pinned population | Declared grouping | Forbidden substitution |
|---|---|---|---|
| Today | Accepted-plan items dated today + assignments due + active enrollments with resume | Date/time, due first | All recommendations as a flat list |
| My Courses | Actor's enrollments | Active / completed | All accessible courses |
| Course overview | One pinned release | Module → lesson | Latest draft |
| Lesson reader | One lesson in pinned release | Block order | Whole course |
| Studio overview | Actor-editable drafts + pending proposals | Next action | All published courses |
| Builder | One draft revision + selected block | Block Library; block order in lesson; selected-block settings | Published release |
| Explore | Approved listings | Featured, then filtered result set | All listings including pending |
| Listing detail | One approved listing | Metadata → syllabus → reviews | Draft or unapproved |
| Operate queue | Listings in one state | State | All listings |
| Organization report | Aggregate for active org | Cohort | Individual learners |

## What the profile layer may change

| May change | May not change |
|---|---|
| Slot labels (“Today” → “My day”) | Slot count or order |
| Which optional slots exist (agent, organization) | A new nav row outside the five slots |
| Which populations are visible to a role | The population's definition |
| Field labels and plural forms | Field semantics or completion math |
| Which actions appear for a role | The action's preconditions |
| Which lenses a view offers | The view's declared grouping |
