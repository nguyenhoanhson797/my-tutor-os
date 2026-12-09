# 79 — Agent activity drawer (UI memo)

Status: design only, no code. Item 79. Owner: the web UI. Backend counterpart: the agent backend, who owns the
event model, nesting, scope keys and API. Their answers (memo `docs/design/79-agent-activity-drawer.md`, PR #167)
are folded in and §5 is now the agreed contract; anything still unverified is marked **ask**.

What the owner asked for: one reusable drawer, like a Langfuse trace, openable from any view; streams the
current run live and shows the log of every agent event; history across chat, build and teach; grouped,
filterable, searchable; shows the agent's inputs (chat, context, memory) as filters; tool use with duration
and outcome; sub-agents rendered exactly like the master, distinguished only by indentation.

Mocks: `docs/evidence/agent-activity/mock-1440.html` and `mock-390.html` (open in a browser, no build).

---

## 1. Where it lives

| Piece | Path | Why |
|---|---|---|
| Drawer shell | `shared/ui/AgentActivityDrawer.tsx` | Renders on top of the existing `shared/ui/OverlayPanel`: right-hand panel at `lg` and up, bottom sheet below it, same focus trap, Escape and backdrop contract. One addition to `OverlayPanel`: a `size="wide"` variant for the two-pane desktop layout. |
| Provider + hook | `shared/agent-activity/AgentActivityProvider.tsx` | `useAgentActivity().openActivity({ scope, id, mode?, preset? })`. Mounted once in the app shell next to the other providers. |
| Model | `shared/agent-activity/model.ts` | Row kinds, grouping, filters, search matching. Wraps the existing `shared/chat/activity.ts` reducer (`reduceActivityEvents`, `applyActivityEvent`, `buildRowText`, `countSteps`, `formatDuration`) instead of re-parsing events; that reducer already knows the `course_build.*` codes. |
| Data | `shared/agent-activity/adapter.ts` | The four async operations in §5, injected by the provider, with a fixture implementation for tests and the lab. |
| Rows | `shared/agent-activity/rows/` | One component per row kind; the sub-agent tree reuses the same components. |
| Strings | `locales/<lang>/activity.json` | New namespace, all seven locales, per the chat.json rule. No `app.json` edit. |

**The rule:** `features/*` may import `shared/agent-activity` and call `openActivity`; it may not copy rows,
filters or the event reducer. A view that needs a new row kind asks for it in `shared/agent-activity/rows`,
so chat, build and teach cannot drift apart the way the two outlines did.

## 2. Layout

Desktop 1440 (mock 1): drawer 720 px wide on the right, two panes.

```
┌ drawer ────────────────────────────────────────────────────────────────┐
│ Activity                                        live ●  ⏸  ✕           │  header, 56px
│ Home chat › Session 21 Nov 14:02 [chat] ▾                              │  scope breadcrumb + session picker
│ [chat] [build] [teach]  |  kinds ▾  inputs ▾  |  🔍 search…  47,213    │  filters, 44px
├──────────────────────────────────┬─────────────────────────────────────┤
│ tree (scroll)                    │ detail (one event)                  │
│  ▾ 14:02 run started             │  tool · read_file                   │
│  ▾ 14:02 thinking                │  started 14:02:11 · 412 ms · ok     │
│    14:03 tool read_file  412 ms  │  args     { path: "…" }             │
│    ▸ 14:03 sub-agent planner (6) │  result   1,204 chars (redacted)    │
│    14:04 memory write            │  input    chat turn + 3 context …   │
└──────────────────────────────────┴─────────────────────────────────────┘
```

Phone 390 (mock 2): the whole screen. The tree is the page, the detail is a second screen inside the sheet
(opened by tapping a row, with a back button that keeps the scroll position). Header wraps to two lines:
breadcrumb + `live`, then the filter row scrolling horizontally.

Detail pane width: 40% of the drawer on desktop, minimum 320 px. Below `lg`, list and detail never share
the screen.

## 3. Tree, rows, detail

Group key, in order: **mode > session > turn (task) > course > block**. Each level is a sticky group row with a
count and a collapse chevron. A session is a conversation (or a build task when there is no conversation), so its
turns are the tasks under it, not separate sessions. The block level is absent when the run has no block (build
runs), and the turn level collapses to nothing for a single-turn session so the tree does not add a click for a
one-turn chat.

| Row kind | Content | Source |
|---|---|---|
| `run` | run started/finished, model, duration, status | `agent.started` / `agent.finished`, `course_build.started` / `.done` |
| `message` | user or agent text, truncated to 3 lines | `shared/chat/activity.ts` thinking/status shapes |
| `input` | chat turn, context entries, memory reads/writes, attachments | new; filtered by input kind |
| `tool` | name, argument summary ≤ 240 chars, result ≤ 200 chars, duration, ok/failed | existing `ToolActivity` |
| `proposal` | proposal card summary and decision | existing `shared/chat/proposal.ts` |
| `build.lesson` | lesson title, state (writing, authoring_quiz, reviewing, revising, done, failed + reason) | `course_build.lesson` rows, folded by `buildEvents.ts` |
| `subagent` | span boundary row; children are the same components | `agent.started` / `agent.finished` with `span_id` |

Sub-agent calls render **exactly** like the master: same row components, same detail pane, no separate
"sub-agent" card. Distinction is indentation (16 px per depth, cap at 4 then a hairline) plus one collapsed
group row `sub-agent · planner · 6 events` that expands in place. Depth is a walk over `parent_span_id`; the
group row's duration and cost are the difference between the span's `agent.started` and `agent.finished`, so a
delegation to the same agent twice in one turn stays two trees.

Detail pane: kind, timestamps, duration, full arguments, full result, the input that triggered the event, and
a **Copy JSON** action. Text arrives already redacted (`<redacted>`, `<email>`, `<truncated>`); the pane shows
it as received and never hides a field itself.

States: skeleton rows (3) on load; empty ("nothing recorded for this task yet"); error with retry;
`pruned` (the task's events start above `seq` 1) shown once at the top of the group and never as a failure;
`truncated` (a page cut by limit or bytes) handled by "load more".

## 4. Behaviours

- **Follow live** is on by default for the current run: new events append and the list stays pinned to the
  bottom. Scrolling up turns follow off and shows a `Jump to live` pill; the pause button does the same
  explicitly. Resuming scrolls to the tail and re-subscribes.
- **Pause** holds the visible list still while events keep arriving (counted in the pill), so a row can be read.
- **Filter** by mode (chat/build/teach), by kind, and by input kind (chat, context, memory, attachments).
  Filters are a preset on open: the build pill opens with `mode=build`, a lesson opener with `mode=teach`.
- **Search** is server-side: the query becomes `q` on the events call (payload text) or on the sessions call
  (title/first message). The rows already loaded are filtered locally too, so typing feels instant, but the
  count in the header is the server total — the local filter is a viewer, not the search.
- **Keyboard**: `↑`/`↓` move through visible rows, `→`/`←` expand/collapse a group or open/close the detail,
  `Escape` closes the detail first and the drawer second, `Cmd/Ctrl+C` on a focused row copies its JSON.
- **A11y**: `role="dialog"` + `aria-modal`, label from the scope breadcrumb, focus moves to the header on open
  and returns to the opener on close (both from `OverlayPanel`). Groups are `aria-expanded` buttons over `role="tree"`/
  `treeitem` with `aria-level`; the selected row is `aria-current="true"`. While paused, a polite live region
  announces only the count of new events, never each one.
- **Deep link** per event: `linkFor(event)` (block, lesson, course, build task) renders as "Open the block"
  and navigates in a new tab from the drawer. A drawer can also be opened from a URL (`?activity=<scope>:<id>`)
  so a trace can be shared inside the team.

## 5. Data contract

**Answered by the agent backend (memo `docs/design/79-agent-activity-drawer.md`, backend PR #167) on 2026-11-26.**
What was asked as *ask* is now settled; the six points below are their answers, restated in UI terms, and the
adapter is written against them.

| Question | Answer | What the UI does with it |
|---|---|---|
| One store or two | one store, one envelope: `platform_agent_events` holds `{task_id, seq, type, payload}` for chat and build alike. A session is `coalesce(conversation_id, id)`: every turn of a conversation carries the same `conversation_id`, so **one conversation is one session with N task rows**, not N sessions; a build task has no conversation, so a build session is its task. Mode is not stored per event; the session row carries `mode` and `surface`, derived from `MODE_BY_TASK_TYPE` (`course_build`/`builder_chat`/`assist_*` → build, `learner_chat` → teach, `home_chat`/`recommend` → chat). Only `last_mode` after a `mode.switch` needs a column. | One session list, one row envelope. Turn/task is the **child** of session: turns are nested under the session row (grouped by `task_id`), never promoted to sessions. `reduceCourseBuild`/`buildEvents.ts` stays the build-specific fold; the drawer's generic tree reads the envelope. |
| Nesting | `parentEventId` + `actor` is not enough: two delegations to the same agent would merge. Every event carries `span_id` (master span = the task id, a fresh span per delegation) and `parent_span_id` (null for master), closed by `agent.started {agent_key, span_id}` … `agent.finished {span_id, status, tokens, cost}`. | Depth and parentage are a walk over `parent_span_id`; the indent, the collapsed `sub-agent · <key> · n events` row and the duration all come from the span pair. No child task, no run id, no spawn join. |
| Cursor | `seq` is allocated per **task**, not per session, so there is no session-monotonic counter in v1. Paging uses the opaque `cursor` encoding `(created_at, task_id, seq)`; `task_id` + `seq` makes same-millisecond duplicates impossible. `after_seq` is accepted only together with `task_id` (single-task replay). | Upward paging is `beforeCursor`; live tail is `after {task_id, seq}`. The model never synthesises its own cursor. |
| Search | server-side: repeatable `kinds`, plus `q` over payload text; the sessions call takes `q` over title/first message. `q` starts as `payload::text ILIKE`, GIN only after a measurement. | Search and kind filters are query parameters, not in-memory filters. The client-side filter stays only for the rows already loaded (instant feedback on the page), and the counter shows the server total. |
| Retention | per task the signal is `min(seq) > 1` (prune deletes old rows, keeps the newest); the session aggregates it into one `pruned: true`. A page cut by limit/bytes is `truncated: true` — a different thing. | One banner per group for `pruned`; "load more" handles `truncated` silently. Neither is an error state. |
| Redaction | explicit placeholders, never silent absence: `append_event` refuses payloads with a known secret, and at read `redact_text` returns `<redacted>` / `<email>` / `<truncated>`; a cut payload sets `truncated: true`. | The drawer renders text as received and adds **no** hiding of its own. The detail pane's "Secrets" line says `redacted` only because the string says `<redacted>`, never because the UI judged a key sensitive. |

Adapter shape the UI codes to (types unchanged from the design; this is the call surface the answers pin down):

```ts
type ActivityMode = "chat" | "build" | "teach" | "background";
interface ActivitySession {
  id: string;                 // coalesce(conversation_id, id): constant across a conversation's turns; a build session is its task
  mode: ActivityMode;         // from MODE_BY_TASK_TYPE; last_mode after a switch
  surface?: string;           // "home" | "builder" | "learner" | …
  title: string | null;
  courseId?: string; lessonId?: string; taskId?: string;
  startedAt: string; endedAt?: string;
  status: "running" | "done" | "failed" | "cancelled";
  counts?: { events: number; turns: number };  // turns = distinct task_id in the session
  pruned?: boolean;           // min(seq) > 1 in any task
  lastMode?: ActivityMode;
}
interface ActivityEvent {
  taskId: string;             // the store's task_id
  seq: number;                // per task
  at: string;                 // created_at
  type: string;               // course_build.*, agent.*, tool.*, …
  spanId: string;             // master span = taskId
  parentSpanId?: string | null;
  actor?: string;             // agent key, "tutor", "orchestrator", "lesson-writer"
  input?: { kind: "chat" | "context" | "memory" | "attachment"; ref?: string };
  tool?: { name: string; args?: unknown; result?: unknown; ok?: boolean; ms?: number };
  payload?: Record<string, unknown>;
  truncated?: boolean;
}

listSessions({ mode?, courseId?, lessonId?, q?, limit, cursor }): Promise<{ items: ActivitySession[]; next?: string; truncated?: boolean }>
loadEvents({ sessionId, taskId?, cursor?, after?: { taskId: string; seq: number }, limit,
             kinds?: string[], q? }): Promise<{ items: ActivityEvent[]; next?: string;
                                            truncated?: boolean; total: number | `${number}+` }>
subscribe({ sessionId, taskId?, after: { seq } }, onEvent): () => void   // live tail of the current task
getRunSummary({ taskId }): Promise<{ status: string; total: number; done: number; failed: number }>
```

`total` on the events page is the count matching `kinds`/`q` on the same predicate, capped and reported as
`"5000+"` rather than run unbounded. That is the M in the header's "N of M"; unfiltered, the session row's
`counts.events` already is that total, so the drawer never asks twice.

Three consequences for the UI code, recorded here so they are not rediscovered in PR A:

- **A conversation is one session, and its turns are tasks under it.** The grouping key is
  `mode > session > course > block`, with a turn (task) level inside a chat session where a run has no block.
  Three turns means one session row with three expandable turn rows — promoting them to sessions would triple
  the picker and make `counts.turns` meaningless.
- `parent_span_id` walk needs a guard: a page boundary can cut a span open. The model treats a child whose
  `agent.started` is outside the loaded window as a depth-1 row with no collapse, instead of faking the parent.

## 6. Modes, and what this replaces

The mode is a filter, a group key and a badge in the session picker. A build run and a teach run open the
same tree as a chat run; only their row kinds differ.

| Run | Writes events (per the agent backend) | UI reads it here today | What the drawer adds |
|---|---|---|---|
| Chat turn | `platform_agent_events`, type `home_chat` / `builder_chat` / `learner_chat`, session key = the conversation | `shared/chat/activity.ts` from the conversation transcript | the same envelope plus cursor paging and `q` |
| Build run | type `course_build`, codes `course_build.started/.lesson/.agent/.usage/.done/.cancelled`, session key = the build **task** | `shared/course-build/buildEvents.ts` → `useCourseBuild` | the same rows as chat; task id as the session; retry as a new task |
| Teach run (lesson) | `learner_chat` | `features/tutor/LessonThread.tsx` transcript | tool, memory and span rows |
| Background / eval | `assist_*`, `recommend` → mode build/chat by `MODE_BY_TASK_TYPE` | nothing | listing at all |
| Sub-agent call | `agent.started` / `agent.finished` with `span_id` + `parent_span_id` | the build panel's agent line | the indent, the span duration and cost |

Today's chat history is `features/learner-home/HomeHistory.tsx` over
`GET /agent/home/conversations?limit=20` and `GET /agent/conversations/{id}`: chat only, no mode, no tools, no
build or teach. The drawer's session picker replaces that list for the trace view. Home keeps its own history
dialog for resuming a conversation — the drawer is not a conversation switcher — but the same
`ActivitySession` list should power both so the two cannot disagree about what happened.

## 7. Build progress becomes a pill

**Inventory (what the pill replaces).**

| Component / route | Path | What it does today |
|---|---|---|
| Build strip | `features/studio/course-build/CourseBuildStrip.tsx` | One line: status, progress, details toggle; expands in place; polls the latest build and calls `onLessonCommitted` |
| Building panel | `shared/course-build/BuildingCoursePanel.tsx` | The expansion: agents, every planned lesson with live state, tokens/cost, cancel, retry |
| Build model | `shared/course-build/buildEvents.ts`, `useCourseBuild.ts` | State machine, percent, lesson states, reasons, token stops |
| Proposal build line | `shared/course-build/ProposalBuild.tsx` | The same summary inside a proposal card |
| Route | `/create/courses/[courseId]/[tab]` (`BuilderTab` mounts the strip) | Where the strip appears |
| Tests | `tests/studio-build/build-panel.spec.tsx`, `build-events.spec.ts`, `activity-build-row.spec.ts`, `builder-committed-lessons.spec.tsx`, `proposal-build-line.spec.tsx` | Behaviour of the bar, the panel and the build row |

**Pill.** 28 px tall, in the builder header where the strip is; no expansion, no chevron.

| State | Text | Tone |
|---|---|---|
| queued | `Queued` | muted |
| running | `Building 42%` + 2 px brand bar inside the pill | brand |
| failed | `2 lessons failed` | danger |
| done | `Built` | success |

At 390 the pill keeps the percent and drops the word (`42%`), 44 px minimum touch height including padding.
It is a button, `aria-label` "Open build activity", `aria-expanded` false.

- Running percent is `buildProgressPercent` — `(done + failed) / lessonCount` over the same `course_build.lesson`
  rows the drawer draws, **not** `usage.lessons_done`, which counts `done + skipped` and would drift. That
  function already matches the formula; when the events are in hand it reads them directly, and
  `getRunSummary` gives the same numbers to a cold pill. One source: the pill's percent and the drawer's tree
  cannot disagree.
- Opener: `openActivity({ scope: "task", id: taskId, mode: "build", preset: "build" })`.
- Retry-failed-lessons (item 54) starts a **new** task: the tree shows the new run with its own percent from 0,
  and the pill follows the newest task. The old run stays readable in history, which is the whole point of
  having the drawer; nothing is rewritten in place.

**Removal plan.** Never before the drawer works for build runs.

1. Drawer PR A + the real build opener (mode `build`, scope = task id) land, with the pill.
2. One full build run is inspected in the drawer: agents, lessons, failures, retry, tokens.
3. Then, in a separate PR: `CourseBuildStrip` drops the toggle and the `BuildingCoursePanel` embed; the strip
   keeps only the pill and `onLessonCommitted`. `BuildingCoursePanel` stays for the proposal card until that
   surface has an opener too. Strings removed with it: the panel's titles, agent line, cancel/retry labels and
   the strip's expand/collapse labels; the tests listed above either move to the pill (states, percent,
   aria-expanded, opener call) or are deleted with the panel.

## 8. Cost

- **Bundle:** the drawer is `next/dynamic` with `ssr: false` and only imported by the provider's opener hook;
  no route's first load grows until the drawer is opened. Target ≤ 25 KB gzip for the drawer chunk plus the
  rows; measured in the PR with `route_budgets` before/after on the builder route.
- **Render:** 5,000 events. Virtualize: window of 150 rows with a sentinel (`IntersectionObserver`) for
  "load more" instead of a library. If that is not enough once real data exists, the one candidate is
  `@tanstack/react-virtual` (MIT, ~6 KB gzip); **no dependency is installed by this memo**, and I will ask
  before adding one.
- **Live tail:** the reducer appends and re-renders only the visible window; a test with 5,000 events and a
  1,000-event burst pins the budget (≤ 16 ms per append on the reference machine).

## 9. One PR plan

| PR | Content | Gate |
|---|---|---|
| A | `shared/ui` drawer shell on `OverlayPanel` + `shared/agent-activity` with the fixture adapter, rows, filters, search, detail, keyboard/a11y, `activity.json`, the lab opener, and the 5,000-event perf test | design review against the mocks; no product surface uses it yet |
| B | One real opener: Home chat's turn view, replacing nothing yet (a "Trace" action), against the adapter in §5 | the events/sessions calls land behind the contract in §5 |
| C | The build pill + opener, then the removal of the bar and expansion in the PR after that | one real build run traced in the drawer, including a retry as a new task |

Nothing merges without the engineering lead. No surface changes in this memo.
