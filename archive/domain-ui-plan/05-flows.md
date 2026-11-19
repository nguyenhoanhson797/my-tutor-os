# 05 — Flows (UX)

Status: review
Date: 2026-11-05
Owner: UI architecture
Sample: Alex Carter (learner), John Doe (creator), Northwind (organization), Fullstack Web Development (course)

## Flow map

```text
LEARN
  Today ──resume──> Lesson reader ──attempt──> Feedback ──> Progress
    │                   │                                      ▲
    └──select course──> Course overview ──lens──> Progress ────┘
    └──plan──────────> Planner ──accept──> Today

CREATE
  Studio overview ──open draft──> Builder ──validate──> Issues ──fix──> Builder
       │                            │                                  │
       │                            └──preview──> Reader projection    │
       └──publish gate───────────────────────────────────────────────> Publish
                                                                       │
                                                                  My listings

DISCOVER
  Explore ──open card──> Listing detail ──sign in──> Preview ──enroll──> Lesson reader
     │                         │
     └──filter/sort──> results └──reviews (auth) / report

ORGANIZE
  Library ──assign──> Assignments ──learner completes──> aggregate Report

OPERATE
  Queue ──open report──> Evidence ──takedown/dismiss──> Audit ──appeal──> Queue
```

## A — Learn today

| Step | Actor sees | Read | Action | Failure / branch |
|---|---|---|---|---|
| A1 | Today with plan items, due assignments, resume card | `plans/today`, `enrollments?summary`, assignments, `streak` | — | No plan → empty state with “Set a goal” / “Explore courses” |
| A2 | Rationale chip on the next item | plan item `rationale`, `minutes` | Start | Item skipped/snoozed → next item; no silent reorder |
| A3 | Lesson reader at the stored block | enrollment lesson, progress | Complete block | `answer` block without attempt → completion refused with reason |
| A4 | Quiz block; submit | attempt endpoint | Submit | `max_attempts` reached → feedback only, no new attempt |
| A5 | Feedback (immediate or after completion) | attempt + policy | Continue | `after_completion` withholds answer until lesson complete |
| A6 | Lesson complete; next lesson or course complete | enrollment progress | Next | All lessons complete → course completed, not “mastered” |
| A7 | Progress view | `mastery/topics`, `mastery` | Review evidence | No evidence → “No graded evidence yet” |

**Selection rule:** selecting the course on Today opens Course overview; switching to Progress keeps the same course/enrollment selected. Selecting a lesson opens the reader; Back returns to the overview, not Today.

**Offline/degraded:** the published lesson renders without an agent call. If the agent is down, the reader still completes.

## B — Create and publish

| Step | Actor sees | Read | Action | Failure / branch |
|---|---|---|---|---|
| B1 | Studio overview: drafts, published, pending proposals, jobs | courses, proposals, jobs | Open draft | No drafts → “Create course” empty state |
| B2 | Block Library: pick a block, then canvas + block settings | course draft | Edit block | Revision conflict on save → reload/diff, no silent overwrite |
| B3 | Unsaved changes marked | draft `revision`, `updated_at` | Save | Save fails → keep local state, show retry; never claim saved |
| B4 | “Validate” issues list with paths | `POST /courses/{id}/validate` | Fix issue | Issues remain → Publish stays gated with the reason |
| B5 | Preview as learner | `GET /courses/{id}/preview` | Back to edit | Preview never shows answer keys |
| B6 | Publish dialog: release summary, visibility, license | validation report, revision | Publish | Email unverified → “Verify email” remedy; stale revision → conflict |
| B7 | Release created; optional listing | `GET /courses/{id}/releases` | Publish listing | Listing submit fails → draft/release issue shown, no partial listing |
| B8 | Listing state | `my-listings` | View listing | State `approved` is normal; no “In review” lane |

**AI branch:** if the agent is available, the AI Assistant card or Generate with AI can stage a proposal. Accept is explicit and revision-checked. If the draft changes while the task runs, the proposal becomes `stale` and cannot be accepted; the UI says why.

## C — Discover and enroll

| Step | Actor sees | Read | Action | Failure / branch |
|---|---|---|---|---|
| C1 | Explore: featured, filters, result grid, curated collections | `catalog/featured`, `catalog/listings`, `catalog/collections` | Filter/sort | No results → clear filters; no invented “recommended” fill |
| C2 | Card: title, creator, level, duration, counts, rating if any | listing view | Open | `rating_count = 0` → “No reviews yet” |
| C3 | Listing detail (anonymous): metadata, creator, outcomes, no price | anonymous listing detail | Sign in | No preview, no syllabus lessons |
| C4 | Listing detail (signed in): syllabus + preview | listing detail + release reader | Preview | No access → request/grant path, not a fake preview |
| C5 | Enroll | enrollment POST | Start learning | Already enrolled → “Continue”, not duplicate enroll |
| C6 | First lesson | enrollment lesson | Complete | Enrollment pins this release; later releases do not change it |

**Commerce:** no price, no buy, no checkout at any step. “Enroll” is an access action.

## D — Organize and report

| Step | Actor sees | Read | Action | Failure / branch |
|---|---|---|---|---|
| D1 | Organization library | `organizations/library` | Assign | No library items → import/create course |
| D2 | Assign one learner + release + due date | assignments | Assign | No bulk, no roster; one learner at a time |
| D3 | Assignments list by due date | `organizations/assignments` | — | Overdue is derived from due date; no stored overdue state |
| D4 | Aggregate report: counts, average progress | `organizations/{id}/reporting` | — | No learner rows, no attempts, no notes |

**Privacy:** the report never names a learner. A drill-down is absent, not disabled.

## E — Operate

| Step | Actor sees | Read | Action | Failure / branch |
|---|---|---|---|---|
| E1 | Queue filtered by state | `platform-admin/listings?state=` | Open | Non-operator → mode absent |
| E2 | Evidence: listing metadata, reports, audit | listing preview, reports, audit | Suspend / remove / dismiss | Illegal transition → no control; legal transitions only |
| E3 | Audit row written | audit | — | Immutable; no edit |
| E4 | Creator appeal | creator `appeal` | Appeal | Appeal only from `suspended|rejected|removed` |
| E5 | Operator restores or rejects appeal | queue `state=appealed` | Restore / reject | Restore only from `removed|suspended` |

**No bulk actions, no claim/assign.** One report at a time.

## F — Plan and today

| Step | Actor sees | Read | Action | Failure / branch |
|---|---|---|---|---|
| F1 | Planner: goal, availability, proposed plan | goals, plans, profile | Accept / edit / skip / snooze | No goal → “Set a goal” |
| F2 | Accepted plan becomes Today's items | `plans/today` | Start item | Missed item → ask, don't silently reschedule |
| F3 | Focus chip shows the active plan | plan state | Change plan | Plan revision changes → Today refreshes; no stale items |

## One selection, every view

| Start | Switch | Must keep |
|---|---|---|
| Course selected on Today | Course overview → Progress → Paths | Same course/enrollment |
| Lesson open in reader | Agent rail → Progress | Same lesson/enrollment |
| Draft open in Builder | Preview → Releases | Same course/draft |
| Listing open | Creator page → back | Same listing |
| Report open | Audit → Queue | Same report/listing |

## Failure states

| State | UI | Never |
|---|---|---|
| Stale revision (`409`) | “This draft changed” + reload/diff | Overwrite silently |
| Stale proposal | “Proposal is stale” + regenerate | Accept stale ops |
| Agent unavailable | Rail absent; reader/editor work | “Online” or a dead ask box |
| Rate limited | Retry after `retry_after`; keep current view | Spinner forever |
| Maintenance | Typed error + retry/contact | Partial shell |
| Empty population | Explain + real next action | `0%` or fake rows |
| Hidden path item | Placeholder, no title | Leak a title or link |
| Network loss on progress write | Retry idempotently; keep local completion | Double-count or lose |
