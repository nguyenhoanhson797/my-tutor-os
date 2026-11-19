# 00 — Brief (BA)

Status: review
Date: 2026-11-05
Owner: UI architecture
Source of truth: three visual references in `assets/mockups/` + compiled reads in `application/deeptutor/platform`
Out of scope: the current web UI. This plan does not audit, preserve, or migrate it.

## Problem

The product has three visual reference mockups:

1. **Learner dashboard** — daily agenda, continue-learning, knowledge snapshot, recommendations, agent rail.
2. **Course and lesson editor** — outline tree, block canvas, properties/AI inspector, preview/save/publish.
3. **Marketplace** — featured hero, filters, course cards, curated rail.

There is no UI architecture that turns those references into a view system grounded in what the backend actually compiles. Two failures follow:

- **Copying the mockups literally** would ship unsupported controls: prices and checkout, an “Online” agent, a per-course review state, a roster, bulk assignment, forced upgrades, and per-preset completion rules. None are compiled.
- **Designing from the current UI** would preserve a different information architecture than the one the mockups describe, and would carry current screens into the plan by default.

This brief treats the mockups as **composition references**, not specifications. The layout ideas are kept; invented facts are removed.

## Users and jobs

| Persona | Context | Job to be done | Primary question |
|---|---|---|---|
| Alex, personal learner | Personal tenant, `learner` | Finish the next lesson and keep momentum | What do I do today, and where did I leave off? |
| Priya, learner in an organization | Organization tenant, `learner` | Finish an assigned course before its due date | What is due, and what does my progress mean? |
| John, creator | Personal or organization tenant, `creator` | Turn a draft into a correct, publishable release | What must I build, fix, or publish next? |
| Sam, catalog visitor | Public surface, anonymous or `learner` | Decide whether a course is worth starting | What is this course, who made it, and can I preview it? |
| Mei, organization admin | Organization tenant, `owner`/`admin` | Give a group a consistent program and see aggregate health | Is the program on track? |
| Ravi, platform operator | `is_operator` | Keep public listings safe and accurate | Is this listing safe to stay public? |

## Pain and cost today

| Pain | Cost | Evidence |
|---|---|---|
| A learner cannot tell an assigned course from a personal or public one in one glance | Starts the wrong work; misses a due date | Assignment rows exist; no due chip is specified |
| A creator cannot see which validation issue blocks publish | Publishes late or with broken blocks | `POST /courses/{id}/validate` returns issues; the clause is not surfaced |
| A creator sees a “Publish” button with no stated gate | Failed publish, lost work | `publish` requires verified email, revision, and a clean validation report |
| A catalog visitor sees prices the product cannot charge | False expectation, support cost | `listing_view` hard-codes `price: "free"`, `commerce_available: false` |
| A visitor sees an “Online” agent that is not running | Broken trust | `/agent/status` is `available/reason`; the mockup has a steady green dot |
| An admin expects a roster or per-learner report | Privacy incident or invented data | Reporting is aggregate-only; no roster read exists |
| A learner mistakes a “done” lane for mastery | False confidence | Completion = required blocks/lessons; mastery = graded evidence |

## Goals

1. One fixed shell with four operating modes — **Learn, Create, Discover, Operate** — whose labels and visible facts vary by actor, not by screen.
2. Three mockup-anchored primary views: **Today**, **Builder**, **Explore**.
3. One selection carried across views; no view opens with a different entity than the one the user came from.
4. Every conditional control has a compiled trigger and an absence behavior. No dead buttons, no disabled placeholders for facts that do not exist.
5. Completion, mastery, path progress, and publish readiness are rendered as distinct quantities with named populations.
6. The agent is an on-demand capability with an honest state, never a permanent “online” presence.
7. A context contract that lets the shell render actor scope and capabilities without client-side permission derivation.

## Non-goals

- A visual theme, component library, or code. The mockups supply composition and tone only.
- Commerce, checkout, payouts, and paid listings. `commerce_available` is false in this release.
- Course review/archive workflow states. The engine has visibility, not a review workflow.
- Roster, bulk assignment, per-learner reporting, or forced upgrades.
- Pack/vertical configurability. The real axes are tenant kind, role, and surface context (maturity L1, target L2).
- Migrating or preserving the current UI. Current screens are not a source.
- Anonymous lesson preview. Anonymous reads return listing metadata only.

## Success measures

| Measure | Target | How measured |
|---|---|---|
| Time to first lesson from Today | ≤ 2 interactions | Task observation on the built UI |
| Publish attempts that fail on an unshown gate | 0 | UAT: every gate is visible before the action |
| Invented controls in a profile | 0 | Absence-test pass in `07-tests.md` |
| Learner can state why a lesson is next | 4 of 5 participants | Comprehension test on rationale chip |
| Creator can name the blocking issue before publish | 5 of 5 | UAT scenario C2 |
| Admin can tell aggregate from individual data | 5 of 5 | UAT scenario O2 |
| Catalog visitor never sees a price | 100% | Absence test + snapshot |

## Risks

| Risk | Mitigation |
|---|---|
| The mockups imply commerce and review states the engine lacks | Impact matrix marks them **Absent**; the board shows the replacement |
| The shell is designed before a compiled context read exists | Ship `09-context-contract.md` as the first engineering task; mark readiness |
| A learner’s “Today” is empty on first run | Empty state proposes a goal/plan or a course, never a blank dashboard |
| Agent availability varies by deployment | Capability registry hides the entire agent surface when unavailable |
| Organization data leaks into learner views | Actor-scoped populations; aggregate-only report |
| The plan drifts into visual redesign | The board annotates composition, not color or type |
