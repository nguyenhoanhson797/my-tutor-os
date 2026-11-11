# MyTutorOS — mockup-based UI plan

Status: review
Date: 2026-11-05
Owner: UI architecture
Source: `assets/mockups/01-learner-dashboard.png`, `02-course-lesson-editor.png`, `03-course-marketplace.png`
Scope: the UI plan only. The current web UI is explicitly **not** a source and is not audited here.

## Decision

Build **one shell** with four modes and five fixed slots. The three mockups become the three frequent modes:

| Mode | Mockup | Primary view |
|---|---|---|
| **Learn** | Learner dashboard | **Today** |
| **Create** | Course/lesson editor | **Builder** |
| **Discover** | Marketplace | **Explore** |
| **Operate** | — | **Queue** (operators only) |

The mockups supply **composition**, not facts. Prices, “Online”, course review states, rosters, bulk assignment, forced upgrades, per-preset completion, and anonymous previews are **absent** because the engine does not compile them. Every conditional control has a trigger and an absence behavior.

**Readiness: partial.** Granular reads exist; a compiled `ui/context` read does not. The shell layer is `blocked-on-compiler` until `09-context-contract.md` ships. The first build slice is S0 (context + shell), not a surface redesign.

**Evidence: provisional.** No user observation was available. Intents are marked `none`; run the validation plan before locking navigation.

## Read this first

- **Wireframe pages:** [`06-wireframes/index.html`](06-wireframes/index.html) — standalone Today, Builder, and Explore screens.
- **Visual board:** [`06-wireframes/decision-board.html`](06-wireframes/decision-board.html) — the 11-section decision board with annotated wireframes.
- **One-page decision:** this README.
- **What is absent and why:** [`04-impact.md`](04-impact.md).
- **What the server must expose:** [`09-context-contract.md`](09-context-contract.md).

## Map

| File | Purpose | Status |
|---|---|---|
| [00-brief.md](00-brief.md) | Problem, users, goals, non-goals, risks, success measures | review |
| [01-scope.md](01-scope.md) | Modes, slots, views, out-of-scope, build slices | review |
| [02-intents.md](02-intents.md) | Intent table, evidence status, validation plan | provisional |
| [03-model.md](03-model.md) | Fixed grammar, domain graph, profiles, readiness | review |
| [04-impact.md](04-impact.md) | Impact matrix, capability registry, absence tests | review |
| [05-flows.md](05-flows.md) | Learn, Create, Discover, Organize, Operate flows | review |
| [06-wireframes/](06-wireframes/) | Standalone Today/Builder/Explore pages, decision board, wireframe CSS | review |
| [07-tests.md](07-tests.md) | UAT, per-profile matrix, absence and non-functional gates | review |
| [08-decisions.md](08-decisions.md) | Decision records with rejected options and consequences | review |
| [09-context-contract.md](09-context-contract.md) | Target `GET /api/v1/ui/context`, failures, acceptance | proposed |

## The 10 findings that shaped the plan

1. The mockups show three different shells; one top bar + contextual rail unifies them.
2. The learner mockup's agent “Online” and “3/6 courses” goal progress have no compiled facts.
3. The marketplace mockup's prices contradict `commerce_available=false`.
4. The builder reference's Block Library includes types the engine does not compile; only the compiled set appears.
5. Course “In review / Archived” exists in docs, not in code; it is removed.
6. Anonymous preview is impossible: anonymous listing detail returns metadata only.
7. Reviews require authentication and verified enrollment; anonymous users cannot read them.
8. Mastery evidence is asynchronous; `/mastery` can be stale while attempts exist.
9. The organization report is aggregate-only; no roster read exists.
10. There is no compiled `ui/context`; the shell would otherwise derive permissions client-side.

## What this plan refuses to do

- Ship a price, checkout, or payout control for a free-only catalog.
- Render a steady “Online” agent.
- Add a course review/archive state, roster, bulk assign, or forced upgrade.
- Show `0%` or `0.0 ★` as a result.
- Widen “My Courses” to all accessible courses.
- Treat a done lesson as mastery.
- Build a client-side role → capability map.

## Open decisions

| ID | Question | Owner |
|---|---|---|
| O1 | Accept `ui/context` as the first slice? | Product owner |
| O2 | Allow “Free” as a listing fact, or remove all price language? | Product owner |
| O3 | Keep Discover and My Courses as separate slots after intent validation? | UX + PO |
| O4 | Operator mode in the first release or deferred? | Product owner |
| O5 | First surface after S0: Today or Builder? | PO + Engineering |

## How to view the board

Open `06-wireframes/index.html` for the three standalone screens, or `06-wireframes/decision-board.html` for the full decision board. Both are static, offline-safe, and responsive. The wireframes are CSS drawings, not screenshots, so they annotate composition and absence rather than color fidelity. The standalone pages have an **Annotations** toggle for a pure-wireframe view.

## Recording rule

This is the canonical set for this plan. Do not copy fragments into other docs; link here. If a decision changes, update `08-decisions.md` and the board together.
