# 07 — Tests and acceptance (QA/UX)

Status: review
Date: 2026-11-05
Owner: UI architecture
Note: this is a **plan** test matrix. Run it on the built UI; it is not evidence that the current UI passes.

## UAT scenarios

Each scenario names the actor, the steps, the expected result, the evidence to capture, and the sign-off role.

| ID | Actor | Steps | Expected result | Evidence | Sign-off |
|---|---|---|---|---|---|
| **U1** | New personal learner | Sign in → Today | Today shows a real empty state: “No plan for today” + Set a goal / Explore. No fake agenda, no `0%`, no streak card. | Screenshot + DOM assertion that no plan rows exist | PO |
| **U2** | Learner mid-course | Today → Start first item → leave → return | Returns to the stored `resume_block_id`; the selected course stays selected when switching to Progress. | Screen recording; network shows one progress write with idempotency key | UX |
| **U3** | Learner in a quiz | Open lesson → answer → submit | Attempt graded deterministically; feedback follows `assessment_policy`; `answer` block cannot complete without a pass. | Attempt response + UI state | BA |
| **U4** | Learner with a proposed plan | Planner → accept → Today | Today shows accepted items with rationale and minutes. Skipping an item does not silently reorder the rest. | Plan `schedule.items` + Today screenshot | PO |
| **U5** | Creator with 2 issues | Builder → Publish | Publish is visible but gated with the two issue paths; after fixing and validating, publish succeeds and creates a release. | Validation report + release number | BA |
| **U6** | Creator on a stale draft | Open builder in two tabs → save in one → save in the other | Second save shows “This draft changed” with reload/diff. No silent overwrite. | `409 revision_conflict` + UI | Engineering |
| **U7** | Creator with a running AI task | AI Assistant → Generate with AI → edit draft before accept | Proposal becomes `stale`; accept is absent; “Regenerate” is offered with the reason. | Task status + proposal status `stale` | Engineering |
| **U8** | Anonymous visitor | Open a public listing | Metadata, creator, counts; no price; no preview; “Sign in to preview”. | Anonymous response has no `release_id`; screenshot | PO |
| **U9** | Signed-in learner | Listing → Preview → Enroll | Preview is the reader projection (no answers); Enroll pins the release; second visit shows Continue, not Enroll. | Enrollment row + reader payload | BA |
| **U10** | Org admin | Library → assign one learner → Reporting | Assignment has a due date; report shows counts + average only, no learner identifiers. | Report response keys + screenshot | PO |
| **U11** | Operator | Reports queue → open → takedown | Only legal transitions appear; takedown sets listing `removed` and report `actioned`; an audit row is written. | Audit row + state transition | BA |
| **U12** | Any actor, agent disabled | Open Today, Lesson, Builder | No agent rail, no status dot, no ask input, no AI Assistant card, no Generate with AI. Reader and builder remain fully usable. | `/agent/status.available=false` + screenshots | Engineering |
| **U13** | Creator with an empty course | Open course overview | “No lessons yet”; no `0%`; add-module action. | Screenshot + text assertion | UX |
| **U14** | Visitor on a new listing | Open listing with `rating_count=0` | “No reviews yet”; no stars, no `0.0`. | Screenshot + text assertion | PO |
| **U15** | Any actor under maintenance | Open any route | Typed 503 with retry/contact; no partial shell; request ID visible. | Response + screenshot | Engineering |
| **U16** | Learner with a newer release | Open course | Pinned release unchanged; “Newer release available” with diff/upgrade, not an automatic switch. | Enrollment release ID + UI | BA |
| **U17** | Path follower | Paths → open path | Items the viewer cannot read are placeholders with no title; progress is completed enrollments / items. | Response `hidden: true` + UI | PO |
| **U18** | Read-only viewer | Open a draft preview | No edit toolbar, no Publish, no AI write actions. Preview works. | Screenshot + absent DOM nodes | Engineering |

## Per-profile test matrix

| Dimension | P1 Learner | P2 Creator | P3 Organization | P4 Catalog | P5 Operator |
|---|---|---|---|---|---|
| Question/evidence fit | Today answers “what now” | Studio answers “what is blocked” | Report answers “is the cohort on track” | Explore answers “is this worth it” | Queue answers “is this safe” |
| Population pinned | My enrollments | My editable drafts | Org library | Approved listings | One state |
| Grouping honored | Course/day | Outline | Due date | Featured + filters | State |
| Impact/absence | No roster/commerce | No review state | No individual row | No price | No bulk |
| Completion/proof | Lessons, evidence | Validation + publish gate | Aggregate only | Enrollment only | Audit trail |
| Scale/nav/a11y | Capped plan; reader keyboard | Paginated drafts; builder keyboard | Paginated tables | Cursor listings | Capped queue |
| Genericity | No role-name branch | No state-name branch | No tenant-name branch | No listing-name branch | No action-name branch |

## Absence tests

| # | Condition | Assertion |
|---|---|---|
| A1 | Agent unavailable | No rail, status dot, ask input, AI Assistant card, Generate with AI, or write action |
| A2 | Commerce disabled | No `$`, “Buy”, “Checkout”, “Payout”, or price row |
| A3 | Zero reviews | No `0.0`, no stars; “No reviews yet” |
| A4 | Anonymous listing | No syllabus lessons, no preview button; “Sign in to preview” |
| A5 | No assignment | No due chip, no “Assigned” label |
| A6 | Personal tenant | No organization section, report tab, or workspace switcher |
| A7 | One workflow | No workflow selector |
| A8 | No plan | No focus chip, no plan items; Today empty state |
| A9 | Zero lessons | “No lessons yet”; never `0%` |
| A10 | No evidence | “No graded evidence yet”; no invented mastery level |
| A11 | Read-only role | No Publish, edit toolbar, or AI write action |
| A12 | Stale proposal | “Proposal is stale” + regenerate; no accept |
| A13 | Hidden path item | Placeholder with no title/link |
| A14 | No job | No execution panel |
| A15 | Maintenance | Typed error + retry; no partial shell |
| A16 | No notification rows | Empty state; no badge |

## Non-functional gate

### Accessibility (WCAG 2.2 AA)

| Check | Pass condition |
|---|---|
| Keyboard | Every reader action, quiz option, builder control, filter, and dialog is reachable in order; no trap except modal; Esc closes overlays |
| Focus | Visible focus ring on all interactive elements; focus returns to the trigger on close |
| Names/roles | Buttons, tabs, progress bars, and quiz groups expose name/role/value; `aria-current` on rail |
| Contrast | Text ≥ 4.5:1; large text ≥ 3:1; status not by color alone (icon + label) |
| Motion | `prefers-reduced-motion` honored; no essential animation |
| Zoom | 200% with no content loss; text reflows |
| Quiz | Radio/checkbox semantics; error identified in text; answer feedback announced |

### Performance

| Check | Pass condition |
|---|---|
| Read budget | Today ≤ 6 reads; lesson ≤ 4; builder ≤ 3; listing ≤ 3 |
| First render | Lesson shell renders from the release without an agent call |
| Large lists | Cursor pagination or cap + omitted count; no unbounded query |
| Counts | No count that forces a full scan; cached/derived counts labeled |
| Baseline | Record p95 before setting a hard target; report it in the slice |

### Navigation and state

| Check | Pass condition |
|---|---|
| Deep links | Course, lesson, draft, listing, report each have a stable URL |
| Stale link | Explains “not found or no access”; offers a safe destination |
| Back/forward | Lens changes are history entries; back restores the previous lens |
| Reload | Selection and lens survive reload where the URL carries them |
| Overlay | Close returns to the trigger; Esc and backdrop close; no data loss prompt without a choice |
| Conflict | `If-Match` failure shows reload/diff; no silent overwrite |
| Offline write | Progress retries idempotently; no double count |

### Responsive

| Check | Pass condition |
|---|---|
| Learn mobile | Bottom mode bar + single column; lesson progress sticky; no horizontal scroll |
| Reader mobile | Content first; outline as sheet; quiz controls fit touch targets |
| Create tablet | Outline and inspector as drawers; canvas usable without drag |
| Discover mobile | Filters bottom sheet; state persists on close; cards single column |
| Operate mobile | Queue readable as cards; no clipped state or action |

### Localization

| Check | Pass condition |
|---|---|
| Labels | Compiled singular/plural; no string concatenation of plurals |
| Dates/numbers | Locale formats; time zone from learning profile |
| RTL | Layout mirrors; icons with direction are mirrored |
| Expansion | 30% text expansion does not clip controls |

### Permissions and privacy

| Check | Pass condition |
|---|---|
| Actor scope | Every field/action checked as the actor; denied is absent |
| Cross-tenant | Course/release/asset read only with grant; other entities return `not_found` |
| Answer keys | Never in reader payload before submission |
| Org report | Counts + average only; no learner identifiers |
| Memory | Inspect, correct, export, delete; personalization off suppresses context |
| Bulk | Out of scope; no control |

## Test data

Use one consistent sample per profile:

| Profile | Sample |
|---|---|
| P1 | Alex Carter; Fullstack Web Development; one active enrollment at 38%; one graded attempt; one accepted plan |
| P2 | John Doe; same course as draft Revision 7 with 2 validation issues; one pending proposal; one stale proposal |
| P3 | Northwind; 12 members; 3 assignments; aggregate report |
| P4 | Fullstack listing approved with 128 ratings; one listing with 0 ratings; one anonymous session |
| P5 | One open report; one suspended listing; one appeal; audit rows |

Do not mix samples in one screenshot.

## Exit criteria

- Every UAT scenario passes with evidence linked.
- Every absence test passes.
- Accessibility gate has keyboard + screen-reader evidence, not a checklist claim.
- Performance baseline recorded; caps in place.
- No control exists without a compiled trigger.
- Open decisions in `08-decisions.md` are accepted or explicitly deferred.
