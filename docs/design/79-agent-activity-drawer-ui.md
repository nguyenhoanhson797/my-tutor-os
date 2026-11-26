# 79 — Agent activity drawer (UI memo)

Status: design only, no code. Item 79. Owner: tutor-ui. Backend counterpart: tutor-ai-agent, who owns the
event model, nesting, scope keys and API; every backend statement in this memo is marked **ask**, not fact.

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

Group key, in order: **mode > session > course > block**. Each level is a sticky group row with a count and a
collapse chevron; the block level is absent when the run has no block (build runs).

| Row kind | Content | Source |
|---|---|---|
| `run` | run started/finished, model, duration, status | fixture |
| `message` | user or agent text, truncated to 3 lines | `shared/chat/activity.ts` thinking/status shapes |
| `input` | chat turn, context entries, memory reads/writes, attachments | new; filtered by input kind |
| `tool` | name, argument summary ≤ 240 chars, result ≤ 200 chars, duration, ok/failed | existing `ToolActivity` |
| `proposal` | proposal card summary and decision | existing `shared/chat/proposal.ts` |
| `build.lesson` | lesson title, state, reason code | `shared/course-build/buildEvents.ts` states |
| `subagent` | nesting row, same children as the master | fixture; **ask** for the wire field |

Sub-agent calls render **exactly** like the master: same row components, same detail pane, no separate
"sub-agent" card. Distinction is indentation (16 px per depth, cap at 4 then a hairline) plus one collapsed
group row `sub-agent · planner · 6 events` that expands in place. This is the rule that keeps the tree
readable at depth.

Detail pane: kind, timestamps, duration, full arguments, full result, the input that triggered the event, and
a **Copy JSON** action. Anything the backend marks secret is redacted at the adapter, and the pane shows
`redacted` rather than an empty box — the UI never receives a key it must hide itself.

States: skeleton rows (3) on load; empty ("nothing recorded for this session yet"); error with retry;
`pruned` when the backend says the log was trimmed, shown once at the top of the group and never as a failure.

## 4. Behaviours

- **Follow live** is on by default for the current run: new events append and the list stays pinned to the
  bottom. Scrolling up turns follow off and shows a `Jump to live` pill; the pause button does the same
  explicitly. Resuming scrolls to the tail and re-subscribes.
- **Pause** holds the visible list still while events keep arriving (counted in the pill), so a row can be read.
- **Filter** by mode (chat/build/teach), by kind, and by input kind (chat, context, memory, attachments).
  Filters are a preset on open: the build pill opens with `mode=build`, a lesson opener with `mode=teach`.
- **Search** is client-side over the loaded page; when the adapter supports it, the same query goes to the
  server so history search is not limited to what is in memory.
- **Keyboard**: `↑`/`↓` move through visible rows, `→`/`←` expand/collapse a group or open/close the detail,
  `Escape` closes the detail first and the drawer second, `Cmd/Ctrl+C` on a focused row copies its JSON.
- **A11y**: `role="dialog"` + `aria-modal`, label from the scope breadcrumb, focus moves to the header on open
  and returns to the opener on close (both from `OverlayPanel`). Groups are `aria-expanded` buttons over `role="tree"`/
  `treeitem` with `aria-level`; the selected row is `aria-current="true"`. While paused, a polite live region
  announces only the count of new events, never each one.
- **Deep link** per event: `linkFor(event)` (block, lesson, course, build task) renders as "Open the block"
  and navigates in a new tab from the drawer. A drawer can also be opened from a URL (`?activity=<scope>:<id>`)
  so a trace can be shared inside the team.

## 5. Data contract I need from tutor-ai-agent

**ask.** The UI is written against this adapter; nothing below is claimed as an existing endpoint.

```ts
type ActivityMode = "chat" | "build" | "teach" | "background";
interface ActivitySession {
  id: string; mode: ActivityMode; title: string | null;
  courseId?: string; lessonId?: string; taskId?: string;
  startedAt: string; endedAt?: string; status: "running" | "done" | "failed" | "cancelled";
  eventCount?: number;
}
interface ActivityEvent {
  seq: number; at: string; type: string;
  sessionId: string; mode: ActivityMode;
  courseId?: string; lessonId?: string; blockId?: string; taskId?: string;
  parentEventId?: string;        // nesting; a sub-agent's events point at its spawn event
  actor?: string;                // agent name, "tutor", "orchestrator", "lesson-writer"
  input?: { kind: "chat"|"context"|"memory"|"attachment"; ref?: string };
  tool?: { name: string; args?: unknown; result?: unknown; ok?: boolean; ms?: number };
  payload?: Record<string, unknown>;
  redacted?: boolean; pruned?: boolean;
}

listSessions({ mode?, courseId?, lessonId?, limit, cursor }): Promise<{ items: ActivitySession[]; next?: string }>
loadEvents({ sessionId, afterSeq?, beforeSeq?, limit, kinds?, search? }): Promise<{ items: ActivityEvent[]; next?: string }>
subscribe({ sessionId | taskId }, onEvent): () => void      // live tail of the current run
getRunSummary({ scope, id }): Promise<{ status, total, done, failed }>   // the build pill
```

Questions the memo cannot answer and the UI needs:

1. One store or two: does a build run's event stream already carry `sessionId` and `mode`, or is it only the
   lesson/task state we read today through `buildEvents.ts`?
2. Nesting: is `parentEventId` enough, or do sub-agent events need a separate `runId` plus a spawn reference?
3. Ordering and cursor: monotonic `seq` per session, or timestamp + id? The drawer needs a stable cursor for
   `beforeSeq` paging when scrolling up.
4. Search: server-side or client-only? Over 5,000 events the difference is between a filter and a spinner.
5. Retention: when a log is pruned, does the API say so per session (`pruned: true`) or per event range?
6. Redaction: which fields arrive redacted, and is the redaction marker explicit or inferred from missing keys?

## 6. Modes, and what this replaces

The mode is a filter, a group key and a badge in the session picker. A build run and a teach run open the
same tree as a chat run; only their row kinds differ.

| Run | Writes events today (to confirm) | UI reads it here today | Missing for one history |
|---|---|---|---|
| Chat turn | **ask** | `shared/chat/activity.ts` from the conversation transcript | mode/session id on the event; cursor paging |
| Build run | **ask** (your note: `course_build.*` on `platform_agent_events`) | `shared/course-build/buildEvents.ts` → `useCourseBuild` | the same event shape as chat; session id |
| Teach run (lesson) | **ask** | `features/tutor/LessonThread.tsx` transcript | mode/session id; tool and memory rows |
| Background / eval | **ask** | nothing | listing at all |
| Sub-agent call | **ask** | the build panel's agent line | nesting fields |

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

- Running percent is `buildProgressPercent` (already in `buildEvents.ts`) when the events are in hand, and
  `getRunSummary` otherwise. One source: the same event stream feeds the pill and the drawer, so the pill's
  percent and the drawer's tree cannot disagree.
- Opener: `openActivity({ scope: "task", id: taskId, mode: "build", preset: "build" })`.
- Retry-failed-lessons (item 54) appears as events in the same run, so a retry shows in the tree and moves the
  pill, rather than being a separate dialog.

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
| B | One real opener: Home chat's turn view, replacing nothing yet (a "Trace" action), against the adapter tutor-ai-agent builds | the session/event contract from §5 |
| C | The build pill + opener, then the removal of the bar and expansion in the PR after that | one real build run inspected |

Nothing merges without the CTO. No surface changes in this memo.
