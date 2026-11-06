# 08 — Decision records

Status: review
Date: 2026-11-05
Owner: UI architecture

Each record states the context, the chosen option, the rejected options, and the consequences. A decision is `accepted` only when the owner names it; otherwise it is `proposed`.

---

## D1 — One shell, four modes, five slots

**Status:** accepted (plan baseline)
**Context:** The three mockups show a left-rail dashboard, a top-nav editor, and a top-nav marketplace. Three shells would triple navigation, permissions, and responsive work.

**Decision:** One shell: a global top bar (brand, mode switcher, search, notifications, workspace/account) plus a contextual left rail. Modes are Learn, Create, Discover, Operate. Each mode has five slots; labels and populations vary.

**Rejected:**
- **Three separate shells** — consistent with each mockup literally, but users cross modes constantly (learn → create → discover) and would lose selection and identity.
- **One universal nav with every item** — fewer concepts, but a learner would see Create or Operate and hit a denial.

**Consequences:**
- Slot count is fixed; extra views must become lenses, tabs, or overlays.
- The mode switcher must be server-declared, not computed from role names in the client.
- The builder uses a breadcrumb + block canvas; course structure lives in the course overview, not a permanent outline column.

---

## D2 — Mockups supply composition, not facts

**Status:** accepted
**Context:** The mockups contain prices, an “Online” agent, a “3/6 courses” goal progress, a certificate, and “Top Organizations”. None are compiled.

**Decision:** Keep layout, hierarchy, and interaction patterns. Replace every unsupported value with either a compiled read or an absence state. Annotate each screen with question, read, action, and failure.

**Rejected:**
- **Literal port** — fast to draw, ships lies: users would try to buy, expect an agent, and see invented progress.
- **Ignore the mockups** — loses the composition the owner asked for.

**Consequences:**
- The plan must name every removed element (see `04-impact.md` and the board's mockup table).
- Visual review judges composition and honesty, not pixel parity with the mockups.

---

## D3 — No commerce in this release

**Status:** accepted
**Context:** `listing_view` hard-codes `price: "free"` and `commerce_available: False`. No checkout, refunds, tax, or payout models exist.

**Decision:** Render no price, currency, cart, checkout, order, or payout control. Enrollment is an access action. A listing may state “Free” as a fact only where the listing view provides it, never as a price tier.

**Rejected:**
- **Cosmetic price labels** — implies a transaction the product cannot complete.
- **Coming-soon checkout** — a dead control with a promise.

**Consequences:**
- Marketplace cards lose a visual element; density must be rebalanced with counts and level.
- If commerce ships later, it requires a new profile fact and a new decision record, not a hidden flag.

---

## D4 — No roster, bulk assignment, per-learner report, or forced upgrade

**Status:** accepted
**Context:** Assignment is one learner + one release + optional due date. Reporting is aggregate. No roster read, no bulk endpoint, no forced-upgrade policy.

**Decision:** Organization surfaces show library, assignments, and an aggregate report. No roster table, bulk bar, individual row, or forced-upgrade notice. One learner is assigned at a time.

**Rejected:**
- **Client-assembled roster** — would require N reads and leak individual data.
- **Disabled bulk bar** — teaches a workflow that cannot run.
- **Per-learner report** — violates the aggregate-only privacy contract.

**Consequences:**
- Large organizations cannot onboard a cohort from the UI; that is a product gap to state, not to fake.
- The report must label its population and “aggregate only” in words.

---

## D5 — The agent is on-demand

**Status:** accepted
**Context:** `/agent/status` returns `available` plus `reason`; tasks have job states; write tasks produce proposals. The learner mockup shows a steady green “Online”.

**Decision:** The agent rail exists only when `available`. Its state is Ready, Working, Needs review, or Failed. It has no permanent presence indicator. When unavailable, the rail, ask input, AI Assistant card, and Generate with AI are absent; reading and editing still work.

**Rejected:**
- **“Online” with a disabled input** — implies a runtime that does not exist.
- **Hide only the input, keep the rail** — leaves an empty panel that suggests a fault.

**Consequences:**
- Every agent surface is conditional; screenshots must be tested with the agent off.
- Recommendation provenance is required; a recommendation without a reason is not shown.

---

## D6 — Completion, path progress, and mastery are separate

**Status:** accepted
**Context:** Course progress = completed lessons / total lessons. Path progress = completed enrollments / path items. Mastery = graded evidence. The mockups use “38% complete”, “3/6 courses”, and “Strong/Developing” together.

**Decision:** Render each quantity with its own label and population. Never merge them into one “progress”. A done lane is not mastery. No attempts → “No graded evidence yet”.

**Rejected:**
- **One blended progress bar** — readable but false.
- **Mastery as a percentage of lessons** — confuses activity with evidence.

**Consequences:**
- The Today header may show course percent, while the goal card shows target date, not progress.
- Mastery evidence is asynchronous; the UI must show the evidence count and an “as of” signal when stale.

---

## D7 — `ui/context` is the first build slice

**Status:** proposed (owner acceptance needed)
**Context:** The shell needs actor, tenant, roles, capabilities, labels, and modes. Today `/auth/session` returns memberships and roles but not effective capabilities; the client would derive permissions from role names.

**Decision:** Define `GET /api/v1/ui/context` (`09-context-contract.md`) and build it in S0. Until it exists, the doc set is marked `blocked-on-compiler` for the shell layer; individual surfaces may use granular reads behind an adapter that does not invent capabilities.

**Rejected:**
- **Client-side role → capability map** — duplicates server policy and drifts.
- **Nine independent bootstrap reads** — the current pattern; couples every screen to session shape.

**Consequences:**
- S0 is a small backend task before any surface work.
- The contract must be cached/ETagged and actor-scoped; a stale context fails closed.

---

## D8 — Intents are provisional

**Status:** provisional
**Context:** No user observation or instrumentation was available. The ranking comes from the mockups, docs, and contract.

**Decision:** Mark every intent `none` for evidence. Do not lock navigation or remove a surface solely on this ranking. Run the validation plan in `02-intents.md` before declaring the shell final.

**Rejected:**
- **Present the ranking as fact** — would hide the evidence gap.
- **Skip ranking until research** — blocks the plan; the mockups already imply a hypothesis.

**Consequences:**
- The wireframes are hypotheses to test, not final IA.
- Instrumentation (time-to-first-lesson, resume click-through, validate→publish failures) is part of the build, not an afterthought.

---

## D9 — Publish is visible but gated; denied roles never see it

**Status:** accepted
**Context:** Publishing requires verified email, a clean validation report, and a matching revision. A viewer cannot publish at all.

**Decision:** For a creator, Publish stays visible with the blocking reason (“2 validation issues”, “Verify email”) and becomes enabled after the fix. For a viewer, Publish is absent. Validation issues are always visible before the action.

**Rejected:**
- **Hide Publish until everything is valid** — the creator cannot discover the gate.
- **Disable Publish for a viewer** — denial is absence, not disability.

**Consequences:**
- The publish dialog must show release summary, visibility, and license.
- A failed publish must preserve the draft and never claim success.

---

## D10 — Ratings only with verified reviews; no price

**Status:** accepted
**Context:** Listings carry `rating_avg`/`rating_count`; reviews require an authorized enrollment and authentication. Anonymous listing reads omit the release. Commerce is absent.

**Decision:** Show a rating only when `rating_count > 0`; otherwise “No reviews yet”. The review list requires authentication; anonymous users see a sign-in prompt, not an empty list. No price or checkout anywhere. Anonymous users see metadata and “Sign in to preview”.

**Rejected:**
- **`0.0 ★ (0)`** — invents a quality signal.
- **Show prices as marketing** — false commerce.
- **Anonymous preview** — no compiled endpoint.

**Consequences:**
- Cards must look complete without price or stars; use level, duration, counts, and creator.
- The listing detail must explain why reviews/preview require sign-in.

---

## D11 — Organization views live inside Learn, not a fifth mode

**Status:** accepted
**Context:** An organization member is still a learner. The mockups have no organization screenshot. A separate “Admin” mode would split the daily job from the context.

**Decision:** For an organization tenant, the Learn rail's Work slot gains Library and Assignments; Reporting appears for `admin`/`owner`. There is no fifth mode. The tenant switcher changes the population, not the shell.

**Rejected:**
- **A fifth “Admin” mode** — fragments the learner's day and adds a nav row.
- **A separate admin app** — out of scope and inconsistent with one shell.

**Consequences:**
- Organization capabilities are conditional slots, not a new grammar.
- A personal tenant never sees the section; no disabled state.

---

## D12 — Lens switching lives in the content toolbar

**Status:** accepted
**Context:** The current product has many routes; the mockups imply local views (course vs progress, grid vs list).

**Decision:** A view's lenses (Overview, Progress, Releases; grid/list) are tabs in the content header. They are URL-backed and keep the same selection. They never add a rail row.

**Rejected:**
- **A lens dropdown in the rail** — mixes navigation with projection.
- **Separate routes with no preserved selection** — breaks the “one selection” rule.

**Consequences:**
- Deep links include both entity and lens.
- Back/forward restore the previous lens; reload preserves it.

---

## D13 — The builder is block-first, not outline-first

**Status:** accepted (2026-11-05 builder reference)
**Context:** The first builder composition used a permanent course-outline column. The new reference makes the Block Library the left column, the lesson canvas the center, and block settings the right column. Course structure is carried by the breadcrumb.

**Decision:** The builder is block-first. The left column is the Block Library with compiled block types; the center is the lesson hero + block canvas; the right column edits the selected block. The course outline is not a permanent column; it lives in the course overview and the breadcrumb. Preview uses the reader projection.

**Rejected:**
- **Keep the outline tree as a permanent column** — it leaves no room for the block library and makes block insertion a modal.
- **Tabbed editor (Course / Builder / Settings / Preview)** — splits the object across tabs and hides the canvas while settings are edited.
- **Block library as a modal** — adds a step to every insertion and loses the “scan the palette” affordance.

**Consequences:**
- Selecting a block must be explicit; the inspector follows the selection.
- The course overview must carry structure and navigation.
- Block types are filtered by the compiled registry; unsupported types never appear in the library.
- Tablet uses drawers for the library and inspector; phone is preview + comments, not block editing.

---

## Open decisions

| ID | Question | Owner | Needed by |
|---|---|---|---|
| O1 | Does the owner accept D7 (`ui/context` first)? | Product owner | Before S0 |
| O2 | Is “Free” allowed as a listing fact, or is all price language removed? | Product owner | Before S4 |
| O3 | Should the learner rail keep “Discover” and “My Courses” as separate slots or merge? | UX + PO | After intent validation |
| O4 | Is operator mode in the first release or deferred? | Product owner | Before S7 |
| O5 | Which surface gets the first build after S0: Today or Builder? | PO + Engineering | After S0 |
