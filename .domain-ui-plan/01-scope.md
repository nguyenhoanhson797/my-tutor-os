# 01 — Scope and surface allocation (PO)

Status: review
Date: 2026-11-05
Owner: UI architecture
Readiness: **partial** — granular reads exist; a compiled `ui/context` read does not. See `09-context-contract.md`.

## Decision

One shell, four modes. The three mockups become the three frequent modes; operator work is a fourth, lower-frequency mode. Views are allocated to a **slot** (an intent) inside a mode. A mode is not a new shell; it changes the rail's sections, the visible labels, and the populations, not the grammar.

| Mode | Job | Mockup anchor | Default landing |
|---|---|---|---|
| Learn | Do today's work, resume, review progress | Learner dashboard | **Today** |
| Create | Build, validate, publish | Course/lesson editor | **Studio overview** |
| Discover | Evaluate and enroll | Marketplace | **Explore** |
| Operate | Moderate and curate | — (no mockup) | **Queue** |

`Operate` is absent for every non-operator. It is not a disabled nav row.

## Slots

Slots are intents, not screens. The order is fixed; labels and contents come from compiled facts.

| # | Slot | Learn | Create | Discover | Operate |
|---|---|---|---|---|---|
| 1 | **Today / Overview** | Today | Studio overview | Explore | Queue |
| 2 | **Work** | My Courses, Paths | Courses, Library | Browse results, Collections | Listings, Reports, Appeals |
| 3 | **Plan** | Planner, Progress | Releases, Proposals | — | Curation |
| 4 | **Context** | Companion | AI Assist (conditional) | — | Audit |
| 5 | **Account** | Profile, memory, privacy | Workspace settings | Sign in / account | Operator access |

Rules:

- A profile may rename slot 1 and slot 2, but cannot add nav rows beyond the five.
- Declared extra views become **lenses** in the content header, not nav rows.
- A slot with no compiled content is absent. `Companion` is absent when the agent is unavailable.

## In scope

### Learn

| View | Kind | Population | Grouping |
|---|---|---|---|
| Today | Primary | Accepted-plan items for today + assignments due + resume enrollment | Ordered by date/time; due before suggested |
| My Courses | Primary | Actor's enrollments (active + completed) | Course; active first |
| Course overview | Secondary | One enrolled release | Modules → lessons |
| Lesson reader | Primary (deep link) | One lesson in the pinned release | Block order |
| Paths | Secondary | Followed paths + authored paths | Path; following first |
| Path detail | Secondary | One path's visible items | Position |
| Planner | Secondary | Current goal, plan proposals, accepted plan | Day |
| Progress | Secondary | Mastery topics + evidence for one enrollment | Topic; evidence by date |
| Companion | Overlay / mode | Agent conversation scoped to lesson/course | Turn order |
| Profile & memory | Secondary | Memory facts + personalization preference | Category |

### Create

| View | Kind | Population | Grouping |
|---|---|---|---|
| Studio overview | Primary | Actor's drafts, published courses, pending proposals, jobs | Next action; then recent |
| Courses | Primary | Courses the actor may edit | Draft vs published release |
| Builder | Primary (deep link) | One draft revision + selected block | Global rail + Block Library + block canvas + block settings |
| Course settings | Overlay | One draft | Metadata fields |
| Preview | Overlay / route | Learner projection of the draft | Module → lesson |
| Releases | Secondary | Published releases of one course | Release number, newest first |
| Proposals | Secondary | Pending/accepted/discarded agent proposals | Status |
| Import / export | Overlay | One job | Job state |
| My listings | Secondary | Listings the actor created | Listing state |

The builder is **block-first**: the left column is the Block Library, not a permanent outline tree. Course structure stays in the course overview and the breadcrumb. The inspector edits the selected block; Preview uses the reader projection.

### Discover

| View | Kind | Population | Grouping |
|---|---|---|---|
| Explore | Primary | Approved listings | Featured, then filtered results |
| Listing detail | Primary (deep link) | One approved listing | Metadata, syllabus, reviews |
| Creator page | Secondary | Approved listings by one creator | Popular / newest |
| Collections | Secondary | Published catalog collections | Collection |
| Organization public page | Secondary | Published organization profile + its approved listings | Listing |

### Operate

| View | Kind | Population | Grouping |
|---|---|---|---|
| Listings queue | Primary | Listings filtered by state | State |
| Reports queue | Primary | Open moderation reports | Reason / age |
| Appeals | Secondary | `appealed` listings | Age |
| Curation | Secondary | Featured slots, collections, org profiles | Position |
| Audit | Secondary | Moderation + curation audit rows | Newest first |

### Organization (inside Learn, for `admin`/`owner`)

| View | Kind | Population | Grouping |
|---|---|---|---|
| Library | Secondary | Org library items | Course |
| Assignments | Secondary | Assignments in the active org | Due date |
| Reporting | Secondary | Aggregate counts + average progress | Cohort |

Organization views are **not** a fifth mode. They occupy the Work slot for an organization tenant, and are absent for a personal tenant.

## Out of scope

| Area | Why | Behavior |
|---|---|---|
| Commerce / price / checkout | Not compiled (`commerce_available=false`) | No price, no buy button, no payout screen |
| Course review/archive workflow | Not compiled; only `visibility` | No review/archive state, no review queue for courses |
| Roster / per-learner report | Not compiled; reporting is aggregate | No roster table, no individual row |
| Bulk assignment | No endpoint | No bulk bar |
| Forced upgrade | Explicit upgrade only | No policy notice; upgrade is a learner action |
| Per-preset completion rules | Not compiled | No rule editor; one course rule |
| Anonymous sample lesson | Anonymous detail returns metadata only | “Sign in to preview” |
| Notification preferences | Not implemented | No preferences screen |
| Group management reads | Write routes only | No group list; invites remain a dialog |
| Pack/vertical configuration | Axis is tenant/role/surface | No profile switcher beyond workspace |

## Build slices

| Slice | Delivers | Depends on | Demo |
|---|---|---|---|
| **S0 — Context** | `ui/context` read + shell bootstrap | auth/session, workspaces, agent status | Shell renders the right modes for each role |
| **S1 — Today** | Today, continue, resume, streak, recommendations | enrollments summary, plans/today, recommendations, streak | Learner opens the app and starts the next lesson |
| **S2 — Reader** | Course overview, lesson reader, block completion, attempts | releases, enrollment lesson, progress, attempts | Learner completes a quiz and resumes |
| **S3 — Builder** | Studio overview, builder, validate, preview, publish | courses, validate, publish, releases | Creator fixes a validation issue and publishes |
| **S4 — Explore** | Explore, listing detail, reviews, enroll | catalog listings/detail/featured/collections, enrollments | Visitor evaluates, signs in, enrolls |
| **S5 — Plan & progress** | Planner, Progress, Paths | goals, plans, mastery, paths | Learner accepts a plan and reviews evidence |
| **S6 — Organization** | Library, assignments, aggregate report | organizations library/assignments/reporting | Admin assigns and checks the cohort |
| **S7 — Operate** | Queue, reports, appeals, curation, audit | platform-admin reads | Operator removes a reported listing |

S0 is the first engineering task. It is the only slice that blocks the shell. S1–S4 are the mockup-anchored core.

## Responsive rules

The mockups are desktop. Mobile is not a scaled-down rail; the mode and the job decide the pattern.

| Mode | Desktop | Tablet | Mobile |
|---|---|---|---|
| Learn | Rail + content + right rail | Rail collapses; right rail below content | Bottom mode bar (Today, Courses, Planner, Progress, More); single column; lesson progress sticky |
| Create | Global rail + Block Library + canvas + inspector | Block Library and inspector become drawers | Desktop/tablet authoring; phone is preview + comments, not block editing |
| Discover | Filters left + grid + curated rail | Filters drawer; 2-column grid | Filters bottom sheet; 1-column cards; curated rail after results |
| Operate | Table + detail | Table + detail | Desktop-first; cards with state filter if needed |

Rules:

- The lesson reader is first-class on mobile: single content column, sticky progress/next, touch targets ≥ 44 px.
- Do not require drag-and-drop for reorder; keyboard and move buttons are the primary path.
- A filtered list keeps its filter state when the sheet closes.
- The mode bar has the same five slots; it does not invent a sixth destination.

## Acceptance of scope

- The three mockup surfaces are all reachable in ≤ 2 interactions from their mode's landing.
- Every row in **Out of scope** has an absence test in `07-tests.md`.
- No mode adds a nav row beyond the five slots.
- The operator mode is invisible to non-operators, not disabled.
