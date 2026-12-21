# Wave B1 - outline-first studio rows and tutor-first course creation

Evidence for the owner review wave B1 batch: issues **588**, **589**, **597** and **587**,
one PR.

| Issue | Brief (CTO-confirmed) | What this batch does |
|---|---|---|
| 588 | Outline-first full view: Add module / Add lesson creates outline rows only (no mockup lesson, no forced builder); each lesson row has a Build button that opens the builder. | Adding dispatches only `add_module` / `add_lesson` (an empty module, a lesson with no blocks) and never navigates. Every lesson row carries a **Build** button that selects the lesson and opens `/create/courses/{id}/builder?lesson={lessonId}`. |
| 589 | Clean outline rows: no folder / plus / delete inline controls; delete shows on hover only and asks for confirmation; an add-lesson row sits at the bottom of each module and add-module below the last module. | The folder marker and inline plus are gone. Delete is an action revealed by `group-hover` / `group-focus-within` and keeps its Popconfirm. `OutlineList` gained `renderModuleFooter` and `footer` slots; the tree renders **+ Add lesson** under each module's lessons and **+ Add module** under the last module. |
| 597 | Whole row is draggable (no drag-handle icon) and reordering works from the keyboard. | The row frame is the dnd-kit drag source (`onPointerDown` starts the drag anywhere but in a text field or link); the `GripVertical` handle is removed. The frame is focusable and keeps Space/Enter pick-up, arrow move, Space drop, Escape cancel with the same live-region announcements. |
| 587 | The Create-course dialog gains "Build with your tutor", which opens the chat and auto-sends the first message once (the course title included in it). | A third dialog mode, always offered, navigates to `/learn/today?prompt=…&send=1` with `Build the course “{title}” with me.`. The home chat sends that message exactly once, opens a fresh thread, then replaces the URL with `/learn/today` so a reload cannot resend. No course is created by the dialog in this mode: the tutor stages it in chat (contract 05). |

## Method - what this is, and what it is not

- **Real production build, seed-mocked reads.** The web app was built once from this
  branch's tree (`npm run build`, Next.js 16.4.6 webpack standalone, exit 0; the
  AgentHomePage lint fix was in the working tree at build time and is commit
  `94e78d3e`). It was served from `.next/standalone/server.js` on
  `http://127.0.0.1:32481`. Every `/api/**` request the browser made was answered in
  Playwright from `seed.mjs` (a fixture course, release, enrollment, user and
  tenant; no owner or account data). No live API, database, Docker stack or owner
  data was used. Auth is off by default in this build; the shell still received the
  seeded `/api/v1/ui/bootstrap` session and context.
- **Browser:** Playwright driving the repo's bundled Chromium with
  `chromium.launch({ headless: true })` explicitly. Contexts use
  `reducedMotion: "reduce"`, `locale: "en-US"`, `colorScheme: "light"`, device
  pixel ratio 1 and viewport **1440x900** or **390x844**. Screenshots are unedited
  viewport captures with `animations: "disabled"`; the production build has no
  Next.js dev overlay (`nextjs-portal` absent).
- **Driver location:** `D:/temp/opencode/wave-b1-capture/`
  (`seed.mjs`, `capture-wave-b1.mjs`, `probe.mjs`, `run-capture.ps1`, `results.json`),
  outside the repo. `results.json` is copied here as the raw JSON metrics.
- **Reads seeded:** `/api/v1/ui/bootstrap`, `/api/v1/agent/status`,
  `/api/v1/agent/models`, `/api/v1/agent/settings`, `/api/v1/agent/home/conversations`,
  `/api/v1/me/today`, `/api/v1/me/streak`, `/api/v1/plans/today`,
  `/api/v1/enrollments`, `/api/v1/mastery/topics`, `/api/v1/goals`,
  `/api/v1/recommendations`, `/api/v1/courses`, `/api/v1/courses/accessible`,
  `/api/v1/learning-profile`, `/api/v1/onboarding`, `/api/v1/memory/preferences`,
  `/api/v1/catalog/listings`, `/api/v1/catalog/my-listings`,
  `/api/v1/notifications`, `/api/v1/courses/{id}`,
  `/api/v1/agent/courses/{id}/build`. Writes exercised: the builder
  `POST /api/v1/courses/{id}/ops` (seed state only) and one
  `POST /api/v1/agent/tasks` per chat viewport. 0 unhandled paths in the final run.

## Shots (16 files, all in this directory)

| File | Viewport | Surface / state |
|---|---|---|
| `outline-1440.png` | 1440x900 | Builder, Structure column: 2 modules / 5 lessons, no folder markers, no handles, no inline plus, Build on every lesson, add-lesson under each module, add-module last. |
| `outline-added-1440.png` | 1440x900 | After **Add module** + **Add lesson**: Module 3 with one empty lesson row; URL unchanged. |
| `outline-hover-delete-1440.png` | 1440x900 | The new lesson row hovered: the trash action is revealed, every other row shows none. |
| `outline-delete-confirm-1440.png` | 1440x900 | The Popconfirm for that lesson ("Delete this lesson?" / Cancel / Delete). |
| `outline-keyboard-reorder-1440.png` | 1440x900 | After Space -> ArrowDown -> Space on the focused row frame: module order changed, announcement in the live region. |
| `outline-build-1440.png` | 1440x900 | **Build** pressed: builder open with `?lesson=` for that lesson. |
| `outline-390.png` | 390x844 | Builder left drawer (opened from More actions -> Show block library), Structure: same clean rows, full titles, 40px controls. |
| `outline-added-390.png` | 390x844 | Add module + add lesson at 390; rows only. |
| `outline-hover-delete-390.png` | 390x844 | Hover-revealed delete at 390. |
| `outline-delete-confirm-390.png` | 390x844 | Delete confirmation at 390. |
| `outline-keyboard-reorder-390.png` | 390x844 | Keyboard reorder at 390. |
| `outline-build-390.png` | 390x844 | Build at 390: builder opened on the lesson, drawer closed. |
| `create-course-tutor-1440.png` | 1440x900 | Create-course dialog: title "Physics", **Build with your tutor** selected. |
| `chat-first-message-1440.png` | 1440x900 | Tutor chat after the auto-send: one user message with the title, one reply, composer cleared. |
| `create-course-tutor-390.png` | 390x844 | The same dialog at 390. |
| `chat-first-message-390.png` | 390x844 | The same chat at 390. |

## Checks (74/74 PASS in the final run)

Recorded in `results.json` (`checks`): 19 for `studio-1440`, 19 for `studio-390`,
10 for `chat-1440`, 10 for `chat-390`, 16 overflow checks (one per shot). The ones
that carry the issues:

| Group | Check | Observed |
|---|---|---|
| studio | outline lists 2 modules and 5 lessons | 7 reorder groups |
| studio | module rows carry no folder marker | 0 `.lucide-folder` in `#builder-outline` |
| studio | rows carry no drag-handle control | 0 buttons named `Move module/lesson …` |
| studio | add module creates a module row | 3 module groups after the click |
| studio | add lesson creates a lesson row | 6 lesson groups after the click |
| studio | add module/lesson stays in the outline (no navigation) | URL identical before/after |
| studio | a new lesson row has its own Build action | `button[aria-label^="Build lesson"]` present |
| studio | one add-lesson row per module | 3 (one per module) |
| studio | module row has no inline plus control | 0 |
| studio | delete is hidden until hover | wrapper opacity `0` -> `1` |
| studio | confirming the delete removes the lesson | 6 -> 5 lesson groups |
| studio | a row frame is reachable by keyboard with a focus ring | `:focus-visible` true, ring 2px |
| studio | keyboard reorder changes the outline order | order changed, "Moved … down" announced |
| studio | pointer drag from the row body reorders | order changed after a press-move-release on the row |
| studio | Build opens the builder on that lesson | URL `…/builder?lesson={L1}` |
| chat | the dialog opens the tutor chat with the first message | `/learn/today?prompt=…&send=1` |
| chat | the chat received the first turn / is sent once | exactly 1 `POST /agent/tasks` |
| chat | the first message carries the course title | `home_chat`, message `Build the course “Physics” with me.` |
| chat | the URL drops the prompt after sending | `/learn/today` |
| chat | no second message is sent | still 1 turn after the reply rendered |
| chat | the sent message appears once in the thread | 1 |
| all | no horizontal overflow (every shot) | `scrollWidth <= innerWidth` on all 16 |
| all | no console errors / no page errors / no unhandled API paths | 0 / 0 / 0 |

### Self-judge against the four issues

| Issue | Verdict | Why |
|---|---|---|
| 588 | **PASS** | Add module and Add lesson dispatch only and do not navigate; the created rows are an empty module (`lessons: []`) and a lesson with no blocks; each lesson row has Build, and Build opens the builder on that lesson. |
| 589 | **PASS** | No folder marker, no inline plus, delete revealed on hover/focus and confirmed; add-lesson rows sit at each module's bottom and Add module below the last module. |
| 597 | **PASS** | No handle icon remains; a pointer press on the row body starts the drag; the focused row frame reorders with Space/arrows/Space/Escape and announces each step. |
| 587 | **PASS** | The dialog offers Build with your tutor at both viewports, opens `/learn/today` with the title-bearing prompt, and exactly one first message is posted before the URL is cleaned. |

## Tests and checks

| Stage | Result |
|---|---|
| `npm run typecheck` | pass (exit 0) |
| Targeted vitest, 5 files (`outline`, `create-course-dialog`, `agent-home`, `outline-rows`, `builder-deferral`), `--maxWorkers=1` | 5 files / 83 tests: 82 passed, 1 failed - my own new assertion read antd's trigger span instead of the hover wrapper; fixed to `closest("[class*='group-hover:opacity-100']")`. `outline.spec.tsx` re-run: 15/15 passed. |
| `agent-home.spec.tsx` retry | Forks pool failed to start a worker twice (`Timeout waiting for worker to respond`, 60 s each) - the known startup flake. Threads pool run 1: 37/38, one timing failure in the pre-existing "starts a new chat…" test; immediate threads retry: **38/38 passed**. |
| `npm run lint` (full) | pass: **0 errors**, 112 warnings (all pre-existing) |
| `npm run build` (once) | pass (exit 0) |
| `npm run perf:check` | pass, constants unchanged (`route_budgets.mjs` untouched) |

### Route budgets (raw production JS; framework and root app shell excluded)

| Route | Measured | Budget |
|---|---:|---:|
| /learn/today | 131 KB | 214 KB |
| /learn/courses/[enrollmentId]/lessons/[lessonId] | 117 KB | 321 KB |
| /settings/[section] | 111 KB | 117 KB |
| /discover | 45 KB | **45 KB (not grown)** |
| /create/courses/[courseId]/[tab] | 144 KB | **1230 KB** |
| /learn/courses | 36 KB | 37 KB |
| /learn/progress | 15 KB | **15 KB (not grown)** |
| /learn/planner | 63 KB | 65 KB |
| root-app-shell | 404 KB | 1369 KB |

All 9 rows OK. `perf-check.txt`, `build.txt` and `lint.txt` are in this directory.

## RAM samples (free physical MB immediately before each stage)

| Stage | Time (+07) | Free MB |
|---|---|---:|
| `npm ci` attempt 1 | 12:00 | 3285 |
| `npm ci` retry | 14:12 | 3134 |
| `npm install` run 3 (ended ENOTEMPTY) | 15:46 | 4837 |
| `npm install` repair (succeeded, 914 packages) | 16:37 | 5619 |
| typecheck | 17:24 | 6231 |
| targeted vitest | 17:28 | 6325 |
| outline vitest retry | 17:31 | 5764 |
| full lint | 18:06 | 3846 |
| production build | 18:09 | 4391 |
| perf:check | 18:45 | 4581 |
| browser capture (final run) | 18:59 | 5978 |
| capture contexts: studio-1440 / studio-390 / chat-1440 / chat-390 | - | 5765 / 5613 / 5612 / 5626 |

Earlier diagnostic install attempts were also started at 2641–2811 MB while the
hang was being diagnosed; none ran out of memory, but they were below the 3072 MB
gate and are recorded here rather than dropped.

## Deviations

- **Issues not readable.** `gh issue view 588/589/597/587 -R nguyenhoanhson797/my-tutor-os`
  answers "Could not resolve to an issue": the public mirror's issue/PR counter ends at
  571, and no accessible repo (public or private) has those numbers. The batch was
  implemented from the CTO-confirmed brief; exact issue wording could not be checked.
- **npm ci hung twice** in `monolith/application/web` (0 CPU and 0 IO for minutes after
  partial extraction). Each hung npm PID was printed and killed by exact PID; a hidden
  `npm install` with the same package-lock was used instead. npm rewrote
  `package-lock.json`; it was reverted and is **not** part of this change
  (`git diff origin/main -- package-lock.json` is empty).
- **Full `npm run test:unit` was not run** (targeted specs only); CI's web vitest shards
  cover the rest.
- The forks pool could not start workers during the retry window, so the agent-home
  retries ran with `--pool=threads`; the run and its retry are logged above.
- The pointer-drag evidence uses synthetic mouse events in Chromium; touch dragging is
  not covered.

## Teardown

- The standalone server was started hidden for the capture and stopped by exact PID after
  the run: `port 32481 listeners = 0`, no `standalone`, Playwright or Chromium processes of
  this batch remain, and no npm/vitest process of this worktree is running.
- No other worktree or process was touched: the vmmemWSL process and other agents'
  node/vitest processes were left alone; only this batch's own PIDs were stopped.
- Final sample after teardown: **FreeMB=5915** (18:59 local).
- The working tree holds only this evidence directory on top of the two product commits
  (`e38084795` + `94e78d3e`).
