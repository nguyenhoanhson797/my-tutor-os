# Handoff — UX/UI review and Agentic-First redesign (2026-11-12)

Status: **analysis complete AND deliverable built + verified.**
Artifact: `docs/handoffs/agentic-ui-mockup.html` (see §9).
This file is the process handoff. Read it before continuing the work; do not
re-run the discovery steps below unless a file changed.

---

## 1. What the session was asked to do

| Turn | Request | Outcome |
| --- | --- | --- |
| 1 | "Review current UX/UI with your own vision/opinion" | Delivered: strengths + critique + north-star vision, grounded in real screenshots and code. |
| 2 | Pivot: make the product **agentic-chat-first by default**, with an optional switch to normal SaaS. Zero-state briefing lives *inside* the empty chat box; it disappears/morphs when chatting starts; courses, paths, quizzes render **inside chat**; a **dynamic sidebar** shows secondary info for the active in-chat feature. | Delivered: architecture analysis, 5 design rules, mode/sidebar matrix, master flow, 8 low-fi wireframes (ASCII), and an implementation mapping. |
| 3 | "Consider this other review" (a second, independent critique) and produce the **wireframe + user flow as HTML** | Interrupted three times. **The HTML artifact was never produced.** The synthesis of both reviews into the target architecture is captured in §5 below. |

---

## 2. Evidence base (what was actually inspected)

No dev server was running (`localhost:3000` refused). All visual evidence came
from committed capture sets, and code anchors from the repo.

Screens viewed:
- `check/*.png` — an older redesign pass: home, lesson, discover, builder, planner, progress, studio, companion, market detail, course overview.
- `.ui-audit-redesign/review-2026-11-11-fixes/*.png` — newest pass: `nav-today-1440`, `learn-today-gate-mytutor-dark-1440`, `discover-mytutor-light-1440`, `settings-appearance-mytutor-light-1440`, `settings-tools-mytutor-light-1440`, `nav-courses-390`.
- `.ui-audit-redesign/review-2026-11-11-after/*.png` — 162 files: every settings section across 4 themes, planner/progress/courses/paths, signed-out auth, invites, design gallery.
- `.ui-audit-redesign/check/after-signin.png`, `after-violet-builder-1440.png`.

Code read (anchors used in every claim):
- Shell: `application/web/features/app-shell/{AppShell,TopNav,SubNav,nav,AccountMenu}.tsx`
- Home: `features/learner-home/{AgentHomePage,HomeCards}.tsx`
- Lesson: `features/player/LessonPlayer.tsx`, `features/tutor/{LessonExperience,TutorTranscript}.tsx`, `features/tutor/tutor.module.css`
- Courses: `features/my-courses/{MyCoursesPage}.tsx`
- Studio: `features/studio/StudioCourseShell.tsx`, `features/product-shell/StudioShell.tsx`
- Settings: `app/(settings)/settings/layout.tsx`, `features/settings/components/SettingsMain.tsx`
- Design system: `application/web/DESIGN_SYSTEM.md`, `shared/design/theme.ts`, `shared/design/generated/tokens.ts`, `shared/design/themes/{pop,mytutor}.theme.json`
- Rules: `AGENTS.md` (root), `application/AGENTS.md`, `application/web/AGENTS.md`
- Architecture intent: `docs/02_INFORMATION_ARCHITECTURE_UX.md`, `.domain-ui-plan/{00-brief,05-flows}.md`

Capability facts established:
- `DEFAULT_THEME_ID = "pop"` (neo-brutalist pink, 2px ink borders, hard offset shadows) even though all review captures evaluate in `mytutor`.
- Nav is compiled from `ui/context`; authoring is an edit mode, not a top-level mode.
- `/learn/today` renders `AgentHomePage`; it swaps the entire dashboard for the thread when `messages.length > 0`.
- Lesson has two AI faces over one session store; `LessonPlayer` exposes both `Tutor view` and `AI Companion` buttons side by side.
- `TutorTranscript` mounts its own icon rail (`tutor.module.css`) and uses raw px type sizes, bypassing `@/shared/ui` tokens.
- `InspectorPanel` renders a disabled "Open AI Assistant" promo card.
- `MyCoursesPage` renders `agentAvailable={false}` on `CreateCourseDialog`.

---

## 3. Consolidated findings (both reviews merged)

### Genuinely strong — protect these
1. Token-compiled design system with a real contrast gate and 4 themes.
2. Compiled navigation (`Learn · Marketplace · Account`) with authoring as edit mode.
3. One session store behind Lesson view ↔ Tutor view; state survives switching.
4. Honest degraded states: reading, practice, grading, planning keep working with the agent down.
5. Responsive `SubNav` (left rail ≥1024, tab row on tablet, icon strip + scroll fade on mobile).

### Broken seams to fix (order = impact)
1. **Today destroys its own dashboard.** First message removes Today plan, Continue, Streak, Mastery; `pickTodayConversation` re-opens it next visit. Contradicts `docs/02` §2 ("answer four questions without a conversation").
2. **Studio split-brain editing.** Blocks are edited in the ~280px right inspector while the wide canvas is a read-only mirror; two formatting toolbars render at once; disabled AI promo stays visible.
3. **Two opaque AI entry points in the lesson header** (`Tutor view` vs `AI Companion`), plus an unlabeled icon rail that duplicates the shell.
4. **Learner/creator intent mixed in one list.** `My Courses → All` mixes enrolled, draft, and published rows; no "Created by me" tab; a `Bookmarks` tab exists only to say it doesn't exist.
5. **Settings is a fixed `inset-0` takeover** with 17 sections that mix human preferences with engine plumbing (Providers, Language models, Task Models, Embeddings, Multimodal, Document parsing, Data migration).
6. **Three shells with different chrome**: product shell, settings takeover, and the lesson's own rail.
7. **Duplicated / misleading degraded UI.** Two identical retry banners on Discover; Progress shows `0%` / `0` KPIs above red error cards with no per-card retry.
8. **Search is an 18px icon** in a mostly empty 1440px header, no ⌘K hint.
9. **Marketplace cramps 4 columns** between two rails at 1440, truncating titles and creators.
10. **Duplicated auth faces** (`/signin` vs legacy `/login`) still coexist behind flags.

---

## 4. The agreed direction (from turn 2)

> **"An Editorial Desk, not a chatbot."** Agentic chat is the default operating
> surface; classic SaaS is a first-class alternate skin over the *same* state.

Non-negotiables carried from the existing architecture:
- Chat stream renders **real deterministic widgets** (`BlockView`, server-graded quizzes, planner proposals, catalog cards, studio diff proposals) — never markdown imitations.
- Exactly **one artifact drives the dynamic sidebar** at a time.
- Switching modes must **teleport to the same entity**, never reset the learner.

### Five design rules (each one answers a specific failure above)
| Rule | Kills |
| --- | --- |
| **R1 Morph, don't erase.** On the first turn the zero-state briefing collapses into a 36px sticky *Today Context Pill* (`☀ Today: 1/2 done · Next: Spread & Variance ▾`) that re-opens on click. | Finding 1 |
| **R2 Receipt collapse.** Only the newest/active widget is expanded and owns the sidebar; completed ones become 1-line receipts (`✓ Completed: Mean & Median · 100% · Reopen`). Re-focusing a receipt re-opens it in the sidebar. | Chat scroll graveyard + sidebar ambiguity |
| **R3 Deterministic in-chat components.** Quizzes/flashcards/schedules reuse the same stores and grading paths as classic. | "AI hallucinated my grade" |
| **R4 One active-surface pointer.** `{ kind: idle|lesson|planner|catalog|studio, ids… }` drives both the sidebar and the `Tutor OS ↔ Classic` route resolver. | Mode-switch whiplash |
| **R5 Offline parity.** With the LLM down, briefing, chips, lesson blocks, quizzes, and plan actions still work; only free text pauses, with a `Switch to Classic` escape. | Fake AI affordances |

### Mode matrix (sidebar mapping)
| Active chat context | In-stream | Dynamic right sidebar | Classic twin |
| --- | --- | --- | --- |
| Cold open (empty chat) | Briefing canvas inside the chat frame | **Hidden** (full calm focus) | `/learn/today` |
| Q&A / triage | Bubbles + action chips | Collapsed; optional Threads/Streak drawer | `/learn/today` |
| Lesson & quiz | Step-by-step blocks, live graded quizzes | Outline · Notes · Key terms | `/learn/courses/[id]/lessons/[lessonId]#block-n` |
| Planner & goals | Proposed schedule card (accept/reschedule/snooze) | Calendar · daily budget · active goals | `/learn/planner` |
| Catalog | Real course/path cards | Syllabus · prerequisites · creator · enroll | `/discover`, `/courses/[id]` |
| Studio (if `canAuthor`) | Draft proposal diffs, inline preview | Outline tree · block config · publish gate | `/create/courses/[id]/builder` |

### How the second review's 6 recommendations land in this architecture
| Second review's rec | Where it is resolved |
| --- | --- |
| 1. Make the Studio canvas editable; kill duplicate toolbar + AI promo | Studio screen: inline editing on the card, one toolbar, sidebar holds *config only*; AI promo hidden until shipped |
| 2. Stop hiding the Today dashboard | R1 Context Pill + **Classic Today keeps the dashboard with a collapsible Companion drawer** |
| 3. Separate learning from created; remove Bookmarks | Classic My Courses tabs → `Learning · Shared · Completed · Created`; Bookmarks removed |
| 4. Unify Tutor view + AI Companion | One `Read │ Guided` switch + inline "Ask Tutor" on selection; no second AI button |
| 5. Split Settings into Preferences vs AI & System | `AI Runtime & Models` moved into a collapsed, deployment-gated group; settings open **inside** the shell |
| 6. Marketplace breathing room + one honest error surface | 3 columns while both rails are open; one coalesced retry banner, `—` instead of `0%` |

---

## 5. Screens designed (spec exists, artifact does not)

Turn 2 delivered ASCII wireframes for these; they are the build spec:

1. **Cold Open** — one centered briefing container inside the chat frame: greeting + streak, Next Move (single primary CTA), Today snapshot + mastery pulse, suggested-move chips, composer with `/` scopes.
2. **Chat Focus Morph** — briefing collapses to the Context Pill; clean conversation; inline action chips.
3. **In-chat Lesson + Quiz** — expanded block card owns the stage; sidebar = Outline / Notes; receipts above.
4. **In-chat Planner** — proposal card with accept/edit/dismiss; sidebar = calendar + goals + constraints used.
5. **In-chat Catalog** — compact real cards; `Inspect` loads syllabus + enroll in sidebar.
6. **In-chat Studio** — proposal diff (accept / edit inline / discard); sidebar = outline, block config, publish gate.
7. **Classic switch** — same lesson, same block, same quiz state; floating `Return to Tutor OS`.
8. **Mobile + degraded** — sidebar becomes a bottom-sheet pill above the composer; offline keeps deterministic surfaces.

---

## 6. What is DONE vs NOT DONE

**Done**
- Full evidence sweep (screens + code) and two-round critique.
- Consolidated findings with file anchors.
- Product direction, 5 design rules, mode/sidebar matrix, 8-screen spec, fix-mapping table.

**Not done (the actual remaining deliverable)**
- A single self-contained HTML file rendering these 8 screens as a clickable
  flow mockup (phone + desktop frames, light/dark, real tokens sampled from
  `mytutor.theme.json`), plus the classic-twin screens.
- No repo UI code was changed. Nothing was committed. `context-rail` records
  were **not** touched (the store has pre-existing uncommitted edits from other
  work — leave them alone).

---

## 7. Resume plan (do this next)

Single next action: build `docs/handoffs/agentic-ui-mockup.html`.

Build spec:
- One file, no build step, no external CDN (offline-safe). Inline CSS vars
  copied from `mytutor.theme.json` roles; Inter stack fallback; 8px scale.
- Shell per screen: 64px top bar (`brand · Learn/Marketplace or Agentic · search
  ⌘K · bell · account`), 240px context rail only in classic screens, one
  scroll container.
- Agentic screens: max 760px reading column centered; sticky Context Pill;
  sidebar 320px, collapsible; receipts as 36px rows; receipt click re-focuses.
- Interactions to demonstrate (vanilla JS, no framework): idle→chat morph,
  receipt expand/collapse, sidebar tab switch, `Tutor OS ↔ Classic` teleport
  keeping the lesson anchor, mobile sidebar bottom-sheet, offline banner toggle.
- Every widget must show **real-shaped data** (course "Statistics Basics",
  lesson "Spread and Variance", quiz `[2,4,6]` → s²=4, planner Nov 2026 dates,
  33% progress). No lorem ipsum, no invented prices/ratings.
- Accessibility: visible focus rings, `aria-current` on nav, labeled icon
  buttons, 44px touch targets on mobile, contrast from `mytutor` roles.
- Annotate each frame with a 1-line "what this fixes → finding #".

Constraints to respect while building:
- `application/web/AGENTS.md`: no raw hex/arbitrary px in **repo** code, `@/shared/ui`
  only, all copy through `t()`. (The standalone HTML mockup is a prototype
  artifact, not shipped UI — still prefer token vars over hex.)
- Never write into `.ui-audit/`; new evidence goes to `.ui-audit-redesign/`.
- Do not commit unless asked. `application/` is a submodule; commit there first,
  then the root pointer.

Verification for the artifact: open it in the in-app browser, screenshot at
1440/1024/390, confirm each of the 5 rules is visibly demonstrable, then present
with `browser.preview`.

---

## 8. Open questions for the owner (blocking nothing, but shape the mockup)

1. Default experience: `Agentic` for everyone, or learner-first with `Classic`
   default for creators/operators?
2. Should the Context Pill persist across days (i.e., is "today's thread" the
   unit), or does a fresh session always start at the cold-open briefing?
3. In-chat Studio: full authoring in chat, or chat only for proposals/drafts
   with all layout work handed to the classic 3-pane builder?
4. Do we keep `pop` as the default theme after this redesign, or promote
   `mytutor` and demote `pop` to an expressive option?

---

## 9. Deliverable built (2026-11-12, same session)

**Artifact:** `docs/handoffs/agentic-ui-mockup.html` — one self-contained file,
no build step, no CDN, offline-safe. Semi-low fidelity per owner request
("only need semi-low wireframe with user interactive flow, I need to see if
the UI layout really work"): flat token-colored surfaces, real-shaped data,
plus a **Layout guides** toggle that outlines every region with its intended
dimension (top bar 64px, icon rail 56px, reading column max 760px, context
pill/receipt 36px, dynamic sidebar 320px, classic rail 240px).

Contents:
- Mockup chrome: viewport 1440/1024/390 (auto-scaled, labelled), Light/Dark
  (mytutor roles), Agent online/offline simulation, Layout guides, Reset.
- Stepper S1–S8: Cold open · Chat morph · Lesson+quiz · Planner · Catalog ·
  Studio · Classic twin · Flow & rules. Arrow keys also navigate.
- Live interactions: idle→chat morph with sticky Context Pill + docked Today
  snapshot; inline warm-up and server-graded s² quiz ([2,4,6] → 4) shared
  across modes; receipt collapse/reopen; sidebar tabs (Outline/Notes/Terms,
  Calendar/Goals, Syllabus/Reviews, Outline/Publish) with a working add-note
  form; planner accept/snooze; catalog inspect/enroll (enrolment appears in
  Classic My Courses); studio proposal apply/discard feeding the live outline
  and publish gate; ⊞ Classic ↔ ✨ Agentic teleport preserving the lesson
  anchor (#block-2) and quiz state; Classic twins for today (companion
  drawer), lesson (Read│Guided), courses (Learning/Shared/Completed/Created,
  no Bookmarks), planner, market (3-col), studio (inline canvas, one toolbar,
  config-only rail), settings (Preferences vs collapsed AI Runtime);
  phone bottom-sheet for the dynamic sidebar; phone companion as full-screen
  drawer; offline parity (deterministic widgets live, free text paused with
  Classic escape).
- S8 flow map: clickable SVG node graph of the master flow, the five design
  rules, the mode/sidebar matrix, and the F1–F10 finding→fix table.
- Every frame carries a one-line annotation mapping it to the finding it fixes.

**Verification (real, not claimed):** Playwright (project chromium-1243) drove
the file headless; script + 31 PNGs + report in
`.ui-audit-redesign/agentic-mockup-2026-11-12/` (`capture.mjs`, `report.json`).
Final run: **24/24 interaction checks pass, 0 console/page errors**, exit 0.
Screens inspected by eye at 1440/1024/390 in light and dark, guides on/off,
offline on/off; three polish defects found and fixed (phone button wrapping
in offline banner + next-move card; Return-to-Tutor-OS FAB overlapping the
companion composer; companion column squeeze on phone → full-screen drawer).
Re-run anytime: `node .ui-audit-redesign/agentic-mockup-2026-11-12/capture.mjs`.

Nothing in `application/` was modified; nothing committed; Context Rail store
untouched.
