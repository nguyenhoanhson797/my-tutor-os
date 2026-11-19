# 04 — Impact, absence, and capability registry (architecture)

Status: review
Date: 2026-11-05
Owner: UI architecture

Legend: **U** universal · **V** variant · **C** conditional · **A** absent · **I** invariant.

Rule: a conditional capability needs a **compiled trigger**, a **surface**, and an **absence behavior**. An absent fact removes the control; it never becomes a disabled placeholder.

## Impact matrix

| # | Fact | Surface | Class | Trigger | If absent | Profile example |
|---|---|---|---|---|---|---|
| 1 | Mode switcher | Shell | V | Actor's roles + operator flag | Mode not listed (never disabled) | P1 sees Learn/Discover/Create; P4 sees Learn/Discover |
| 2 | Global search | Shell | U | Authenticated or public search | Search field absent on sign-in only | All signed-in modes |
| 3 | Notifications | Shell | U | Notification row | Empty state, no badge | Invite only for P3 |
| 4 | Workspace switcher | Shell | C | >1 membership or org tenant | No switcher; tenant name static | P1 personal has no switcher |
| 5 | Today plan items | Today | C | Accepted plan with items dated today | Empty state: “No plan for today” + real next action | P1 with accepted plan |
| 6 | Resume card | Today | C | Active enrollment with `resume_lesson_id` | No resume card; My Courses becomes the entry | P1 mid-course |
| 7 | Streak | Today | C | `current_days > 0` or `longest_days > 0` | No streak card | P1 day 7 |
| 8 | Knowledge snapshot | Today / Progress | C | Graded attempts exist | “No graded evidence yet”; no invented levels | P1 with one quiz |
| 9 | Recommendations | Today | C | `/recommendations` returns items | Section absent; Explore link remains | P1 with goal |
| 10 | Agent rail | Today, Lesson | C | `/agent/status.available = true` | Whole rail absent, including ask box | Deployment without provider |
| 11 | Agent state | Agent surfaces | C | Task row | No chip; no “Online” | Ready / Working / Needs review / Failed |
| 12 | Plan proposal action | Today agent rail | C | Pending plan proposal | No “Add to plan”; “Review proposal” only when it exists | P1 with proposed plan |
| 13 | Goal card | Today | C | Goal row | “Set a goal” action for learners | P1 with no goal |
| 14 | Quick actions | Today rail | V | Compiled actions for actor | Individual action absent | Learner vs creator |
| 15 | Ask input | Agent rail | C | Agent available | No input | Agent disabled |
| 16 | Rating | Course card, listing | C | `rating_count > 0` | “No reviews yet”; never `0.0` | New listing |
| 17 | Price / currency | Listing, card | A | `commerce_available = false` | No price row, no currency, no checkout | All listings |
| 18 | Enroll action | Listing | C | Signed in + access + not enrolled | “Sign in to enroll” or “Start learning” | Anonymous vs enrolled |
| 19 | Preview | Listing detail | C | Signed-in actor | “Sign in to preview”; anonymous gets metadata only | Anonymous visitor |
| 20 | Reviews list | Listing detail | C | Authenticated + reviews exist | “No reviews yet” or “Sign in to read reviews” | Enrolled learner |
| 21 | Write review | Listing detail | C | Enrolled + not creator + not reviewed | No control | Creator viewing own listing |
| 22 | Report listing | Listing detail | C | Signed-in actor | No control | Anonymous |
| 23 | Course outline | Reader / course overview | U | Release or draft content | Empty state: add module/lesson | P2 draft |
| 24 | Block toolbar | Builder | V | Selected block type | No toolbar for read-only view | P2 editing |
| 25 | AI Assistant card / Generate with AI | Builder library + inspector | C | Agent available + creator role | Card and generate action absent; Properties remains | Agent disabled |
| 26 | Publish action | Builder header | C | Creator role + verified email | No Publish; Preview remains | Viewer reading draft |
| 27 | Validation issues | Builder | U | `POST /validate` report | “No issues” state | P2 with 2 issues |
| 28 | Save / dirty state | Builder | U | Draft changed | No save; header shows saved revision | Any edit |
| 29 | Release diff / upgrade | Releases, Course | C | Newer release + enrollment | No banner, no upgrade action | P1 pinned release |
| 30 | Assignment / due | Today, Course | C | Assignment row | No due chip, no “Assigned” label | P3 learner |
| 31 | Org library | Learn → Work | C | Org tenant + library item | Section absent | P1 personal |
| 32 | Org report | Learn → Work | C | `owner/admin` in org tenant | Tab absent | P3 admin |
| 33 | Roster | Organization | A | Not compiled | No table, no row | P3 |
| 34 | Bulk assign | Organization | A | Not compiled | No bulk bar | P3 |
| 35 | Forced upgrade | Course | A | Not compiled | No policy notice | P3 |
| 36 | Per-preset completion | Course / Path | A | Not compiled | No rule editor | All |
| 37 | Course review/archive state | Course | A | Not compiled | No state badge or action | All |
| 38 | Commerce | Listing / Studio | A | Not compiled | No price, payout, order | All |
| 39 | Notification preferences | Account | A | Not implemented | No screen | All |
| 40 | Plan focus chip | Shell / Today | C | Accepted plan | No chip | P1 without plan |
| 41 | Execution ledger | Studio, Import | C | Job row | No runs panel | P2 export job |
| 42 | Media canvas | Builder | C | Block types with media | No canvas lens | Text-only course |
| 43 | Prerequisite chip | Course, Listing | C | Non-empty prerequisite IDs | No chip | Course with none |
| 44 | License / attribution | Listing, Releases | C | License expression | No license row | Imported package |
| 45 | Mastery evidence | Progress hover | C | Evidence rows for enrollment | “No graded evidence yet” | New learner |
| 46 | Path progress | Paths | C | Followed path | No progress; “Follow” action | Unfollowed path |
| 47 | Agent proposal panel | Builder | C | Pending proposal | No panel; manual authoring remains | Agent write task |
| 48 | Stale proposal notice | Builder | C | Proposal `stale` | No notice | Revision changed mid-task |
| 49 | Hidden path item | Path detail | C | Item not readable | `hidden: true` placeholder, no title | Cross-tenant item |
| 50 | Maintenance / rate limit | All | C | 503 or `retry_after` | Error state with remedy | Catalog anonymous reads |

## Capability registry

| Capability | Trigger (compiled) | Surface | Absence behavior | Owner |
|---|---|---|---|---|
| Learn mode | Any signed-in actor | Shell mode switcher | Not listed | S0 context |
| Create mode | `creator|owner|admin` membership | Shell mode switcher | Not listed | S0 |
| Operate mode | `is_operator` | Shell mode switcher | Not listed | S0 |
| Workspace switcher | ≥2 memberships or org tenant | Shell top bar | Static tenant label | S0 |
| Agent rail | `agent.available` | Today, Lesson, Builder | Rail absent; no status dot | S0 |
| Agent state | Task row | Rail / inspector | No chip | S1/S3 |
| Plan focus | Accepted plan | Today header | No chip | S5 |
| Assignment due | Assignment row | Today, Course | No chip | S6 |
| Organization views | Org tenant + role | Learn → Work | Section absent | S6 |
| Org report | `organization.manage` | Learn → Work | Tab absent | S6 |
| Publish | Creator + verified email | Builder header | No action | S3 |
| Validation gate | Draft validation report | Builder | “No issues” | S3 |
| Release diff | Newer release + enrollment | Course / Releases | No banner | S5 |
| Proposal | Pending proposal | Builder | No panel | S3 |
| Execution ledger | Job row | Studio / Import | No panel | S3 |
| Rating | `rating_count > 0` | Card / listing | “No reviews yet” | S4 |
| Review list | Auth + rows | Listing detail | Auth prompt or empty | S4 |
| Preview | Signed-in | Listing detail | “Sign in to preview” | S4 |
| Price | `commerce_available` | Listing | No price | — (absent) |
| Roster | — | — | No control | — (absent) |
| Bulk assign | — | — | No control | — (absent) |
| Forced upgrade | — | — | No control | — (absent) |
| Course review state | — | — | No control | — (absent) |

## Absence tests (must pass)

| Test | Pass condition |
|---|---|
| Agent disabled | No rail, no status dot, no ask input, no AI Assistant card, no Generate with AI; lesson and builder fully usable |
| Commerce disabled | No `$`, no “Buy”, no “Checkout”, no payout; listing detail shows no price row |
| No reviews | No `0.0`, no star average; “No reviews yet” |
| Anonymous listing | No syllabus lessons, no preview button; “Sign in to preview” |
| No assignment | No due chip, no “Assigned” label |
| Personal tenant | No organization section, no report tab, no workspace switcher |
| One workflow | No workflow selector anywhere |
| No plan | No focus chip, no plan items; Today empty state |
| Zero lessons | Course progress explained as “No lessons yet”; never `0%` |
| No evidence | Mastery shows “No graded evidence yet”; no `new` percentage |
| Read-only role | No Publish, no edit toolbar, no AI write actions |
| Stale proposal | “This proposal is stale because the draft changed” + regenerate; no accept |
| Hidden path item | Placeholder with no title or link |
| Maintenance | Typed error with retry/contact; no partial shell |
| No job | No execution panel |

## Misleading substitutes to reject

| Rejected pattern | Why | Correct treatment |
|---|---|---|
| Disabled Publish for a viewer | Denied is absent | No Publish |
| `0%` for empty course | Invented result | “No lessons yet” |
| `0.0 ★` | Invented rating | “No reviews yet” |
| “Online” agent | Faux runtime | Ready/Working/Needs review/Failed |
| “Done” lane = mastery | Different quantities | Completion vs evidence labels |
| “In review” badge | Not compiled | No badge |
| Price “Free” with a buy flow | Commerce absent | No price row; enrollment is access, not purchase |
| Per-module completion percentage | Only course/lesson rules exist | Lesson checklist + course percent |
| Roster with aggregate numbers | Privacy + no read | Aggregate report only |
| “All courses” on My Courses | Population widened | Actor's enrollments only |
