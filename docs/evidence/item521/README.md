# Item 521 — Agent activity drawer loads from the activity API

Branch: `nguyenhoanhson797/item521-activity-drawer`
Product commits on base `1eadaa27c1f64831a0391c9b44ba8234813da944` (`origin/main` when opened):

- `3f98c811` — `fix(activity-drawer): read sessions and events from the activity API (item 521)`
- `f997621a` — `docs(activity-drawer): drop the stale home-thread listing note on ActivitySession.status (item 521)`

Product diff: 3 files (`shared/agent-activity/httpAdapter.ts`, `shared/agent-activity/adapter.ts`,
`tests/agent-activity/http-adapter.spec.ts`).

## What changed and root cause

QA evidence (read-only reference: `C:\Users\LENOVO\.orca\bots\tutor-qa-security\reports\2026-12-20-item4-quiz-card-submit-422.md`
and `D:\temp\qa-item4-evidence\activity-probe.jsonl`) showed the drawer treating a conversation id
(`494d4f40-d379-476a-9cec-50167f42cd52`) as a task id:

- `GET /api/v1/agent/home/conversations?limit=50` → `200` (the old session listing)
- `GET /api/v1/agent/courses/494d4f40.../build` → `404`
- `GET /api/v1/agent/tasks/494d4f40.../events?after_seq=0&limit=200` → `404`
- Real task events returned `200`; the item 79 activity routes answered `404` because the backend
  flag was off and the client never called them.

The old adapter fetched events with `/agent/tasks/{conversationId}/events`, so the drawer entered
the `"Could not load the activity"` state. The fix rewires the adapter to the item 79 activity
history API:

- `GET /agent/activity/sessions` → session picker and current session
- `GET /agent/activity/sessions/{id}/events` → conversation-scoped event history, including
  opaque-cursor paging and server-side kind/search filters
- `GET /agent/tasks/{id}/stream` and `GET /agent/tasks/{id}/summary` stay for live task tailing and
  run summaries (task ids come from the event rows, not the conversation id)

`httpAdapter.ts` maps the activity session/event contract (including `task_id` on event rows,
activity statuses, kinds, cursor paging, and event-shape mapping) onto the existing
`AgentActivityAdapter` contract. The adapter contract comment was updated to match. The backend
required no code change; the activity routes are gated by
`PLATFORM_AGENT_ACTIVITY_ENABLED=true` on the API, whose desktop configuration belongs to
`desktop/src/config.js` (already merged in PR #541, `e908693f`).

## Verification

Checks were run on `9abc24d83b36758c004978b498ec0409788fcfe8` (the base at the time, with checked
product head `0e8a5ec044bc7bc40345b2a1f023a84d48c847b6`). The branch was then rebased onto
`1eadaa27c1f64831a0391c9b44ba8234813da944`; the only diff from `9abc24d8` to `1eadaa27` is
backend quiz code/tests and `docs/contracts/03-be-courses-learning.md` — `monolith/application/web`
is byte-for-byte identical (`git diff 9abc24d8..1eadaa27 -- monolith/application/web` is empty).
CI re-runs the full checks on the PR head.

| Stage | Result | Log |
|---|---|---|
| `npm ci` | exit 0, 1205 packages added | `npm-ci.txt` |
| Typecheck (`npm run typecheck`) | exit 0 | `typecheck.txt` |
| Vitest (`tests/agent-activity`) | exit 0, 9 files / 80 tests passed (retry; see notes) | `vitest-agent-activity.txt` |
| Lint (`npm run lint`) | exit 0, 111 warnings / 0 errors | `lint.txt` |
| Build (`npm run build`) | exit 0 | `build.txt` |
| Perf check (`npm run perf:check`) | exit 0, all 9 routes OK | `perf-check.txt` |
| Browser evidence (Playwright) | exit 0, all desktop + mobile flows OK | `browser-evidence-run.txt`, `browser-evidence.json` |

`npm ci` was run once before the mid-run base rebase. `package.json` and `package-lock.json` are
unchanged between the earlier base `55a2efa2` and tested base `9abc24d8`, so it was not repeated;
all other stages were rerun on `9abc24d8`.

### RAM gate samples

Every heavy stage sampled free physical RAM immediately before running and was gated at >= 3.0 GB.
Raw values are in `ram-samples.txt`.

| Stage (tested base `9abc24d8` unless noted) | Free physical RAM before | Exit |
|---|---:|---:|
| `npm ci` (earlier base) | 5.864 GB | 0 |
| Typecheck | 6.165 GB | 0 |
| Vitest (first attempt) | 6.265 GB | 1 (worker startup failure; see notes) |
| Vitest retry | 6.258 GB | 0 |
| Lint | 6.242 GB | 0 |
| Build | 6.003 GB | 0 |
| Perf check | 6.380 GB | 0 |
| Browser evidence | 6.463 GB | 0 |
| After teardown | 6.411 GB | — |

All heavy spawns were hidden: `Start-Process -WindowStyle Hidden` for stage commands, Next
`windowsHide: true`, and Playwright `chromium.launch({ headless: true })`. The first browser-script
iterations (5.726–6.118 GB free) were harness fixes (missing `/api/v1/ui/bootstrap` seed, mobile
detail-pane handling, and two unseeded lesson routes); they are logged in `ram-samples.txt`, and the
final run above is the committed evidence.

### Perf check raw numbers (constants unchanged)

From `perf-check.txt` on the tested base:

| Route | Raw production JS | Budget |
|---|---:|---:|
| `/learn/today` | 131 KB | 214 KB |
| `/learn/courses/[enrollmentId]/lessons/[lessonId]` | 255 KB | 321 KB |
| `/settings/[section]` | 111 KB | 117 KB |
| `/discover` | 45 KB | 45 KB |
| `/create/courses/[courseId]/[tab]` | 260 KB | 1230 KB |
| `/learn/courses` | 35 KB | 37 KB |
| `/learn/progress` | 15 KB | 15 KB |
| `/learn/planner` | 63 KB | 65 KB |
| `root-app-shell` | 689 KB | 1369 KB |

No route budget constants were changed.

## Browser evidence (production build, 1440×900 and 390×844)

Method: standalone Next production server built from this head, launched hidden on an ephemeral
loopback port with `PLATFORM_AGENT_ACTIVITY_ENABLED=true`; Playwright `chromium` headless with
`/api/**` requests fulfilled from deterministic seeds. No backend, database, Docker stack or owner
data was contacted. Full request/status detail, seed values, screenshots and assertions are in
`browser-evidence.json` and `browser-evidence.mjs`.

### Drawer open, history switch, and detail (both viewports)

- `/learn/today` returned `200`; `Activity` button opened via keyboard `Enter`; focus moved into
  the `Agent activity` dialog.
- Initial chat session loaded via:
  - `GET /api/v1/agent/activity/sessions?limit=50` → `200`
  - `GET /api/v1/agent/activity/sessions/494d4f40-d379-476a-9cec-50167f42cd52/events?limit=200` → `200`
  - `GET /api/v1/agent/tasks/a3debe92-1769-41b8-8c77-610c803b29d0/stream?after_seq=7` → `200`
    (live SSE tail for the task id carried by the event rows)
- Drawer rendered 7 chat rows, breadcrumb `chat › What should I study today?`, no
  `"Could not load the activity"` / `"Try again"`, no horizontal overflow.
- Picker switch to the teach session loaded:
  - `GET /api/v1/agent/activity/sessions/1e8a126a-5874-42ff-acc4-a613cfad2052/events?limit=200` → `200`
  - live task streams for the relevant task ids (`.../stream?after_seq=6` / `?after_seq=7`) → `200`
- Drawer switched to `teach › Lesson 1: How Plants Make Food`, 6 rows, picker value
  `1e8a126a-5874-42ff-acc4-a613cfad2052`, no error state.
- Pointer selection of `Reading the course outline` opened the Detail pane with the stored JSON
  payload (`"name": "outline.read"`, `"call_id": "seed-2"`), not the placeholder. Escape closed the
  detail without closing the drawer (on mobile, where detail is a second screen, this returned to
  the tree before keyboard row navigation).

### Keyboard, focus trap, and error/empty states (both viewports)

- Session picker `ArrowUp` switched back to chat (`494d4f40-d379-476a-9cec-50167f42cd52`);
  `ArrowDown` selected a row; `ArrowRight` opened detail; first `Escape` closed detail while the
  drawer stayed open; second `Escape` closed the drawer and focus returned to `Activity`.
- Reopened drawer: focus moved inside the dialog; 7 `Tab` presses stayed inside the dialog focus
  trap; `Escape` closed and focus returned to `Activity`.
- 404 events mock (`/events?... -> 404`, retry repeats `404`): shows
  `"Could not load the activity"` and `"Try again"`, and `Try again` repeated the request.
- Empty events mock (`/events?... -> 200`, empty list): shows
  `"Nothing recorded for this task yet"` with no error state.
- Blocked legacy calls observed: `0` for `/api/v1/agent/tasks/{conversationId}/events` and
  `/api/v1/agent/courses/{conversationId}/build`; unseeded calls: `0`; page errors: `0`; console
  errors in normal and lesson-surface flows: `0`.

### Chromeless lesson entry (`?mode=tutor`, both viewports)

- `/learn/courses/enrollment-1/lessons/lesson-1?mode=tutor` rendered the
  `Open agent activity` entry; opening it loaded:
  - `GET /api/v1/agent/activity/sessions?limit=50` → `200`
  - `GET /api/v1/agent/activity/sessions/494d4f40-d379-476a-9cec-50167f42cd52/events?limit=200` → `200`
  - `GET /api/v1/agent/tasks/a3debe92-1769-41b8-8c77-610c803b29d0/stream?after_seq=7` → `200`
- 7 rows rendered, no error state, no horizontal overflow, no blocked legacy calls, no unseeded
  calls, no page/console errors.

### Screenshots

All screenshots were captured from the final production build at 1440×900 and 390×844:

- `screenshots/drawer-page-{1440,390}.png` — `/learn/today` before opening
- `screenshots/drawer-chat-{1440,390}.png` — chat session loaded with 7 rows
- `screenshots/drawer-switched-{1440,390}.png` — switched to teach session with 6 rows
- `screenshots/drawer-detail-{1440,390}.png` — detail pane for `outline.read`
- `screenshots/drawer-error-404-{1440,390}.png` — mocked 404 error state
- `screenshots/drawer-empty-{1440,390}.png` — mocked empty event state
- `screenshots/drawer-lesson-surface-{1440,390}.png` — drawer opened from the lesson chromeless entry

Visual self-check: drawer layout is intact at both widths (desktop split tree/detail, mobile
single-pane tree with detail as a second screen); rows, badges, failed status, breadcrumbs,
filter/search controls, and close button all render without clipping or horizontal scroll. Error
and empty states show the expected copy and retry control.

## Notes, limits, and deviations

- Browser evidence is seed-mocked at the Playwright route layer, not a live API/desktop run. It
  proves the web client requests the item 79 activity endpoints with the expected contract,
  handles session switch/detail/keyboard/error/empty states, and never sends the old
  conversation-as-task events call or course-build call. A real desktop/API render with
  `PLATFORM_AGENT_ACTIVITY_ENABLED=true` remains a QA follow-up; the desktop flag owner is
  `desktop/src/config.js` (PR #541, already merged `e908693f`).
- While this evidence was being collected, PR #544 merged to `origin/main` (`9abc24d8`). The
  branch was rebased from `55a2efa2` onto `9abc24d8` with `git rebase --onto origin/main 55a2efa2`,
  and typecheck, vitest, lint, build, perf and browser evidence were rerun on that base (logs
  committed here). Then PR #545 merged (`1eadaa27`, backend quiz code/tests and one contract doc
  only); the branch was rebased onto `1eadaa27` and the web tree was confirmed byte-for-byte
  identical to the tested `9abc24d8` web tree.
- On the tested base, the first vitest invocation hit a transient forks-worker startup failure
  (`Failed to start forks worker`, 2 files passed / 7 worker errors); an immediate hidden retry
  passed all 9 files / 80 tests. Both attempts are recorded in `ram-samples.txt`; the committed
  `vitest-agent-activity.txt` is the passing retry.
- `next-env.d.ts` changed only as a generated side effect of Next build/typecheck and was restored
  before the evidence commit.

## Teardown verification

Verified after the final browser run and before committing evidence:

- Own processes remaining (matching `browser-evidence`, `playwright`, `chromium`, `next\dist`, or
  this workspace): `0`
- Own PIDs from all browser-script attempts (`11512`, `15152`, `13972`, `5384`, `12936`, `20204`,
  `13324`): all not alive
- Listening sockets on ephemeral/previous ports `59301`, `54249`, `63401`, `63402`: `0`
- No QA/owner processes, `D:/temp/qa-desktop`, `D:/temp/opencode/build051`, or owner postgres
  `47432` were touched.
- Final free physical RAM sample: `6.411 GB`.
- Local git tree clean after the evidence commit (only this evidence directory is added on top of
  the product commits).
