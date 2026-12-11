# Agent activity drawer — events, storage and API (item 79)

Status: **design memo, no code**. One reusable drawer, openable from any surface, that streams the
current run and shows the stored log of past runs, grouped mode > session > course > block.

Owner's asks are in §0. The short answers are: the event log already carries most of what the
drawer draws, but it lacks a run's mode, its input/context, per-call model and cost, and any
parent/child link for sub-agents; history is chat-only and has no paging. Everything else is API
and UI work on the same append-only log.

---

## 0. What the owner wants

- Stream the **current** run live and show the **log** of any past session, picked from history.
- Group and filter: mode > session > course > block (lesson and task where they exist).
- Show what the agent is doing **and its input**: chat message, context pieces, memory. Each input
  kind has a show/hide filter.
- Tool use: name, argument summary, result, duration, ok/failed.
- Sub-agent calls shown like the master, only indented, at the same detail, for every depth we
  allow (today: one).
- One component, any surface (chat, builder, lesson, course build, settings), given a scope
  (session / course / block / task id).

Addenda: history must include **build** and **teach**, not only chat, with the mode as filter and
group key; the course-build progress bar becomes a small **pill** that opens the drawer on that
build (§10).

---

## 1. What exists today (verified)

| piece | today | where |
| - | - | - |
| Event log | append-only, `(task_id, seq)` primary key, JSONB payload, one of 12 types, owner-read only | `platform_agent_events`, `platform/agent/events.py` |
| Types | `status`, `content`, `tool_call`, `tool_result`, `thinking`, `content_delta`, `ask_user`, `proposal`, `navigate`, `remembered`, `error`, `done` | `EVENT_TYPES` |
| Live | SSE tail of one task from a seq cursor, 1 s poll, heartbeats, 600 s cap | `GET /agent/tasks/{id}/stream` |
| Replay | same log replayed through a cursor; AG-UI translation of a recorded task | `events.list_events`, `agui.py` (#156) |
| Secrets | `append_event` refuses a payload containing a key or system prompt; `tracing/redaction` for text/keys/emails | `events.py`, `tracing/redaction.py` |
| Retention | 7 days, prune keeps each task's newest event | `prune_events`, `RETENTION` |
| Build | same stream: `status` events coded `course_build.started` / `.lesson` / `.agent` / `.usage` / `.done` / `.cancelled`, plus tool narration | `course_build.py` |
| History | chat only: `GET /agent/home/conversations?limit=20`, newest 20, title = first message, no cursor | `list_home_conversations`, `conversation_view` |
| Web reducer | tool / thinking / status rows; `course_build.*` collapses into one build row; live and replay through one event shape | `web/shared/chat/activity.ts` |
| Sub-agents | `status` event `subagent_started` with the agent name; child tool calls share the parent stream | `deepagents_runner.py` |
| Mode | runtime only: `status` event `mode_changed {from,to,reason}`; trace metadata | `loop.apply_mode_switch` |

One sentence: the log is a good **activity** stream and a weak **run** record. The drawer needs
both, so this memo adds a thin run envelope and a history API on top of the existing log.

---

## 2. Event taxonomy against what the drawer needs

`exists` = emitted today and sufficient; `partial` = emitted but missing a field the drawer needs;
`missing` = nothing in the log.

| drawer row | today | gap |
| - | - | - |
| run started (mode, surface, model) | **partial** — task row has type/inputs, trace has mode | no `run.started` event; start mode only in the trace |
| run finished (status, duration, tokens, cost) | **partial** — `done`/`error`, task `usage` | no single terminal event with counts; cost is per task, not per call |
| input: user message | **partial** — `AgentTask.inputs.message` | not an event, so a replay cannot draw it in order |
| input: context pieces (course, lesson, block, learner profile, memory) | **partial** — ids in inputs; profile text is built and discarded | no event; memory reads leave no trace |
| memory write | **exists** — `remembered` | — |
| model call (model, tokens, cost, latency) | **missing** — tracing generations only | the drawer cannot show it from the log |
| tool call / result | **exists** — name, label, kind, redacted args, summary, ok, duration | arguments are intentionally a summary, not raw |
| sub-agent start / end | **partial** — `subagent_started` only | no end, no id, no parent link |
| error / retry | **partial** — `error`; tolerant-client `status` notices | retry code is not standardised |
| mode switch | **exists** — `status mode_changed` | mode never lands on the task row |
| proposal | **exists** — `proposal`; durable row in `platform_draft_proposals` | — |
| navigation / ask_user | **exists** — `navigate`, `ask_user` | — |
| build lesson progress | **exists** — `course_build.lesson` states + `.usage` counts | lesson titles are in `text`, not structured |
| quiz card / result | **partial** — no quiz type in the log; the card travels on the tool payload | the AG-UI mapper (#156) already maps it to a custom `quiz` row; the drawer reuses it |

Missing rows are the slice-2 work in §9; each is additive and needs no change to stored history.

---

## 3. Nesting: sub-agents and the same shape

Today a sub-agent's model and tool calls are written to the **parent task's** log, interleaved. The
only marker is a `status` event:

```
{"type":"status","payload":{"code":"subagent_started","text":"Delegating to researcher","agent":"researcher"}}
```

It is emitted by the model wrapper when it sees a `task` tool call, not at the sub-agent boundary
(`deepagents_runner.py`), and the course build's narrator consumes it to drive lesson states. That is
enough to draw "a sub-agent started" and nothing else: no end, no id, no guarantee which tool calls
belong to it, and two delegations to the same agent are indistinguishable. The drawer's "same row
kinds, nested by padding" needs a link, not a guess.

Proposal — two optional fields on the event envelope, both nullable:

| field | meaning |
| - | - |
| `span_id` | the agent invocation this row belongs to: the run's own id for the master, a fresh id per delegation for a child |
| `parent_span_id` | the span that delegated; null for the master |

Then:

- the master's span is `span_id = task_id`, `parent_span_id = null`;
- a delegation writes `agent.started {agent_key, span_id}` and `agent.finished {span_id, status,
  tokens, cost}`;
- every event inside the child carries the child's `span_id`, so the UI nests by walking parents
  and the row shapes stay identical;
- depth is whatever the runner allows (today 1); the UI recurses, the API does not care.

Both fields are additive columns (`UUID NULL`) with a partial index only if measured. Existing rows
have null, which the drawer renders flat; a live run gets the fields from the first event.

The alternative — a separate child task per delegation — is rejected: it splits the stream, the
budget and the retention, and the parent's `task` tool result would need a join.

---

## 4. Scope and grouping keys

| key | today | gap |
| - | - | - |
| tenant, user | on the task | — |
| mode | start = `MODE_BY_TASK_TYPE`; switches in `status mode_changed`; trace metadata | `last_mode` not stored, so listing cannot filter cheaply |
| session | `conversation_id` for home/builder/lesson chat; none for build or one-off tasks | build has no session key; `assist_*` have none |
| course | `inputs.course_id`; build rows too | not indexed; JSON only |
| lesson | `inputs.lesson_id`; build events carry `lesson_id` | not indexed |
| block | `inputs.block_id`; `blockIds` on lesson turns | not indexed |
| task | `id` | — |

Proposal:

- **session id**: `coalesce(conversation_id, id)`. No new column is strictly needed; listing uses
  that expression. For an index, add `session_id` as a stored generated column (Postgres
  `GENERATED ALWAYS AS … STORED`) once listing is measured; it is additive.
- **mode**: `start_mode` is already a pure function of the task type —
  `modes.MODE_BY_TASK_TYPE` (`builder_chat`/`assist_*` = build, `learner_chat` = teach, `home_chat`/
  `recommend` = chat; `course_build` = build). Only `last_mode` (after a `mode.switch`) needs a
  column; filtering matches it, and the per-mode history of a run stays in its events. The column is
  nullable so old rows fall back to the map.
- **excluded task types**: `tutor`, `outline`, `draft_blocks` are single-shot generator tasks with
  no tool loop and no useful activity. The sessions query filters to `MODE_BY_TASK_TYPE` plus
  `course_build`; otherwise internal helpers would list as nameless sessions.
- **course/lesson/block**: a `scope` JSONB projection written at start from `inputs`
  (`course_id`, `lesson_id`, `block_id`, `enrollment_id`) plus a btree index on
  `(tenant_id, user_id, (scope->>'course_id'))` only if the filter is measured slow. Until then the
  list query extracts from `inputs`, which is already JSONB.
- **grouping**: mode > session > course > block is a client grouping over the session list; the API
  returns the flat session rows with keys, the drawer groups.

What is missing so **every mode writes the same shape under one session id**:

1. a session id for `course_build` (its task id, grouped by course) — derived, no write needed;
2. `last_mode` on the task row (nullable; `start_mode` is derived from the task type, build = build);
3. `scope` for build tasks (`course_id`) and one-off tasks (`course_id`/`lesson_id`/`block_id`);
4. the event envelope fields in §3 for sub-agents;
5. the input/context/model rows in §2.

---

## 5. Which runs write events today, in which store

| run | task type(s) | store | session key | mode today |
| - | - | - | - | - |
| chat turn | `home_chat` | `platform_agent_events` + task row | `conversation_id` | map: chat |
| builder chat / assist | `builder_chat`, `assist_block`, `assist_quiz`, `assist_explain` | same | `conversation_id` for builder chat; none for assists unless passed | map: build |
| teach / lesson run | `learner_chat` | same | `conversation_id` (lesson thread) | map: teach |
| recommend | `recommend` | same | none unless passed | map: chat |
| course build | `course_build` | same stream, `status` codes `course_build.*` + tool narration | task id; `course_id` in inputs | implied build, not in the map |
| excluded | `tutor`, `outline`, `draft_blocks` | task row only, no tool events | — | — |
| background / evals | live eval cases (`evals/suite/live.py`) | normal task + event rows under the eval learner; same log | conversation per case | runtime |

Eval runs are not a separate store: they start real tasks, so their events already have the same
shape. They are invisible to a product user because every read is actor-scoped, but nothing tags
them as evals, so an operator debugging the same database cannot tell them from a learner's chat;
a `provenance.eval` tag would make that explicit (§2, slice 2).

**How history joins them.** One API over `platform_agent_tasks` (not over conversations):

```
session_id = coalesce(conversation_id, id)
group by session_id
  mode        = coalesce(last_mode, MODE_BY_TASK_TYPE[task_type], "build" for course_build)
  title       = first user message, else build/course title, else task type
  started_at  = min(created_at)
  last_at     = max(created_at)
  status      = last task's job state
  counts      = turns, tool calls, errors, sub-agents (from events aggregates)
  course_id / lesson_id / block_id from scope/inputs
```

Two title facts worth settling in slice 2: a build task's `inputs` carry only `course_id`, so a
global list needs either a join to the course or a `title` copied into inputs at start (one line,
additive, no join); and the first user message for a chat session is `AgentTask.inputs.message` on
its first turn, which the list already reads — a build/teach row with no message falls back to its
course/lesson title.

One query with grouped aggregates, no per-session N+1. A build session is its build task; a chat
session is its conversation; a lesson session is the lesson conversation. The drawer does not care
which surface produced a row.

Cardinality, stated once because it is easy to misread: **one conversation is one session, however
many turns.** Every chat turn's task carries the same `conversation_id` (the column, with the
`inputs["conversation_id"]` fallback for rows the migration has not backfilled), so `coalesce`
collapses all turns into one session row. Tasks are turns, not sessions: a three-turn conversation
is one session with three task ids, and the drawer groups events by task inside it. Three session
rows under one conversation heading would be a bug.

**What the current chat history endpoint does not return:** it lists only `AgentConversation` rows
of kind `home` (builder and lesson threads are excluded), newest 20 with no cursor, title from the
first message, and `turns` count; `GET /agent/conversations/{id}` returns the latest 20 turns of
that conversation with output text and extras, but **not** build runs, not events (only the turn
text/cards), not mode, not sub-agents, not model/cost, not errors/retries, and no search or kind
filters. The drawer's history replaces that read for views that adopt it; the chat keeps its
existing endpoint until tutor-ui moves, per the CTO.

---

## 6. API

One contract for stored and live: the drawer renders the same event rows whether they came from a
page or the stream. This is already how `activity.ts` works.

### 6.1 Sessions

```
GET /api/v1/agent/activity/sessions
  ?mode=chat|build|teach          (repeatable)
  &course_id=&lesson_id=&block_id=
  &status=queued|running|succeeded|failed|cancelled   (repeatable)
  &q=                            (title / first message substring)
  &cursor=&limit=                (default 20, max 50, newest first)
```

```json
{
  "sessions": [
    {
      "id": "…", "mode": "build", "surface": "course_build",
      "title": "Algebra I", "status": "running",
      "started_at": "…", "last_at": "…",
      "counts": {"turns": 1, "events": 184, "tools": 42, "errors": 1, "subagents": 5},
      "course_id": "…", "lesson_id": null, "block_id": null,
      "active_task_id": "…"
    }
  ],
  "next_cursor": "…"
}
```

Cursor is opaque (encodes `last_at, session_id`), so a new run cannot shift a page. `surface` is the
producing task type (`home_chat`, `builder_chat`, `learner_chat`, `course_build`), so a client can
pick an icon without re-deriving the mode. `active_task_id` is the queued/running task in the
session, if any — the drawer uses it to attach live.

### 6.2 One session's events

```
GET /api/v1/agent/activity/sessions/{id}/events
  ?cursor=               (resume; opaque, encodes created_at + task_id + seq)
  &task_id=              (narrow to one task of the session)
  &after_seq=            (only with task_id; the existing per-task read)
  &kinds=tool_call,tool_result,error,status
  &q=                    (payload text search, server-side)
  &limit=                (default 200, max 500)
```

Rows are `{task_id, seq, type, payload, span_id, parent_span_id, created_at}` ordered by
`(task.created_at, seq)`. A session spans several tasks, so the page cursor is
`(created_at, task_id, seq)` — `after_seq` alone is only meaningful inside one task and is accepted
only with `task_id`. The response carries `next_cursor`, `truncated` (limit- or bytes-based) and
`total`: the count of events in the session matching `kinds`/`q`, on the same predicate, so a filter
header can say "N of M" without a second call. Unfiltered, the session row's `counts.events` already
is that total; `total` may be capped and reported as `"5000+"` rather than run an unbounded count.
Owner-only, same tenant and user filter as `list_events`. Filtering by kind is a btree on
`(task_id, type, seq)` only if measured; text search uses `payload::text ILIKE` first and a GIN index
only when a measurement justifies it.

### 6.3 Live

v1 keeps the existing per-task stream: the drawer resolves `active_task_id` and attaches to
`GET /agent/tasks/{id}/stream` (SSE) or the AG-UI endpoint, then follows the session's next task
when the current one finishes. A session-level SSE (`/activity/sessions/{id}/stream`) is a later
add; it is a fan-in over task streams, and the log already supports it.

No new auth: the normal session cookie, `Origin` and CSRF for the stream; the read routes are GETs
behind the same actor dependency. Behind `PLATFORM_AGENT_ACTIVITY_ENABLED` (off), `404`.

---

## 7. Privacy

- **Owner only.** Every query filters `tenant_id` and `user_id` from the actor, exactly like
  `tasks.owned` and `events.list_events`. A session id is not an access token: another owner's id
  is `404`, not an empty page.
- **Admin** is not implicit. If an operator view is ever wanted, it needs an explicit permission
  (`agent.activity.read_all`), an audit row per access, and a separate route; nothing in this memo
  grants it.
- **At write**: `append_event` already refuses a payload containing a known secret (provider key,
  system prompt); `tracing/redaction` catches key-shaped strings, bearer tokens, DSN passwords,
  emails and opaque runs. The drawer never adds a new write path.
- **At read**: the user's own message and memory text are shown to that user only. The read path
  still applies `redact_text` to text fields before sending, so a learner pasting a key into chat
  does not get it echoed back in a log view (and it is already stored, so redaction is display
  level; the retention prune removes it in 7 days).
- **Context pieces** are shown as **names and sizes**, not raw prompt text: "course 1.2k chars",
  "learner profile 480 chars", "memory 3 facts". A "show text" toggle for the owner's own input and
  memory is allowed; the system prompt is never returned.
- **Big payloads**: text fields are capped (the narrator already clips args to 200 and summaries to
  240; full answers can be 4,000). The API caps page bytes (e.g. 512 KB) and marks `truncated`;
  "open full" fetches the single event by `(task_id, seq)` or the task output.
- **Retention**: events older than 7 days are pruned except each task's newest. The drawer shows
  the session from the task rows and the newest event with a clear "earlier activity was pruned"
  marker; it never shows a half stream as if it were complete. Task input/output survive pruning,
  so the answer and the prompt remain; only the activity rows go.

---

## 8. Cost and speed

| concern | rule |
| - | - |
| page size | sessions 20 (max 50); events 200 (max 500, bytes-capped) |
| payload | text clipped at write (already) and at read; page byte cap 512 KB, `truncated` flag |
| queries | list = one grouped query over tasks + one aggregate over events for the page; one count only when a filtered `total` is asked for, and capped |
| indexes | existing `(tenant_id,user_id,created_at)` on tasks and the `(task_id,seq)` PK cover v1; add generated `session_id` index and `(task_id,type,seq)` only after a measured slow page |
| live | the drawer subscribes to one task at a time, 1 event-poll per second, same as today's chat; an idle drawer costs heartbeats |
| per-run cost | zero model calls; one page read per open session plus the stream the chat already opens |
| retention | 7-day prune keeps the table bounded; no new growth from this memo |

---

## 9. Slice plan

1. **Contract + fixture (this memo, then a small PR).** Freeze the session and event JSON shapes
   and commit a fixture with one row of every type, including a build session and a nested
   sub-agent. No endpoint yet; tutor-ui can build the component against the fixture.
2. **Run envelope.** Add `last_mode`/`scope` (start mode is derived) and the §3 span fields;
   emit `run.started`, `agent.started`/`agent.finished`, `model.call` (model, tokens, cost,
   latency), `input.message`, `context` (names/sizes), `memory.read`. Additive; old rows render
   flat.
3. **History API.** Sessions list + events page + filters, owner-only, behind the flag. Tests:
   cross-user 404, cursor stability, build/teach inclusion, pruned marker.
4. **Drawer wiring** (tutor-ui): one component, `openActivity(scope)`, live attach, mode/session/
   course/block grouping; the current chat history read is replaced only on the surfaces that adopt
   it (details in §11).
5. **Build pill + removal** (tutor-ui, after 4): `BuildPill` keeps `buildProgressPercent` and the
   `useCourseBuild` controller (§10), opens the drawer filtered to the build; the old bar is removed
   only after the drawer renders build runs.

Slice 2 is the only one that touches the write path; it is additive and behind no flag because
extra rows are harmless to every existing reader.

---

## 10. Addendum 2: build progress pill on the same event stream

**Where the percent comes from today — and must keep coming from.** The builder's bar does not read
`course_build.usage`. It folds the `course_build.lesson` states through
`reduceCourseBuild`, and `buildProgressPercent` is:

```
finished = doneCount + failedCount
percent  = lessonCount ? round(finished / lessonCount * 100) : (status == "done" ? 100 : 0)
```

(`web/shared/course-build/buildEvents.ts`). A failed lesson therefore counts as finished; a
skipped `done` lesson counts once. The separate `course_build.usage` event carries
`lessons_done = done + skipped` and spend, which is **not** the same number, and it is emitted only
after a lesson. The pill must keep `buildProgressPercent` unchanged, over the same
`course_build.lesson` rows the drawer reads. Do not switch the pill to `usage.lessons_done`: the
two would disagree on the first failed or skipped lesson.

- **One fold, two readers**: the drawer's build row and the pill both reduce the build task's
  `course_build.*` events with the existing reducer (`activity.ts` already collapses
  `course_build.started/lesson/agent/usage/done` into one build row). The drawer adds detail; the
  pill shows the same percent.
- **Initial paint**: `GET /agent/courses/{id}/build` returns the latest build task but, in
  `tasks.view`, `output`/`usage` are only returned when the job **succeeded**, so a running build
  has no progress there. The pill already handles this: it reads the task's event pages from the
  cursor and paints when the first page lands (`useCourseBuild`, 2 s poll, 40 pages max). If an
  initial number is wanted before that, `latest_build` should return `lessons_done/lessons_total`
  and `lessons_failed` derived from the latest `course_build.lesson` events by the same reducer
  rule — additive, and optional for v1.
- **Live**: the pill keeps `useCourseBuild`; clicking it calls `openActivity({mode: "build",
  taskId, courseId})` (§11).
- **States**: `idle` (no task, hidden), `queued` (0 %), `running` (percent), `failed` (percent
  frozen, failed count shown), `done` (100 %), `cancelled` (frozen, cancel reason). These are the
  reducer's `BuildStatus` values, not a second state machine.
- **Retry failed lessons (item 54)**: `retry` starts a new build for the same course; it plans only
  the lessons still empty, and `onTaskChange` moves the controller to the new task, so the cursor
  resets and the pill shows that run's percent from 0. The drawer groups both tasks under the
  course, so the failed attempt and its retry are adjacent. No new event is needed.
- **What tutor-ui removes** (their memo): the current bar, its count line and its expansion, only
  in the PR after the drawer renders build runs. This memo changes no UI.

---

## 11. Addendum 3: tutor-ui handoff and inventory

What follows is the tutor-ui side of the contract. This memo only names the seams and the files;
the components stay tutor-ui's.

### 11.1 One entry point

```
useActivity() → {
  openActivity(scope): void,
  closeActivity(): void,
}

scope = {
  mode?: "chat" | "build" | "teach",
  sessionId?: string,     // focus this session
  taskId?: string,        // focus this run (live or stored)
  courseId?: string,      // filter / group
  lessonId?: string,
  blockId?: string,
  tab?: "live" | "history",   // default: live when the focused task is active, else history
  kinds?: EventKind[],        // preset filter, e.g. the build preset
  q?: string,
}
```

`openActivity` is the only call a surface makes; it resolves the session (by `sessionId`, else the
focused `taskId`, else the surface's `courseId`/`lessonId`) and opens the drawer on that scope. Called
with no identity, it opens the picker. The provider is mounted once in the app shell so the drawer
survives route changes and a surface does not own its lifecycle.

### 11.2 History picker

Today's picker is `features/learner-home/HomeHistory.tsx`, used only by
`features/learner-home/AgentHomePage.tsx`: a `Dialog` titled `History`, rows of title, date and
`Turns: {{count}}`, `aria-current` on the open thread. Its data is
`fetchHomeConversations()` → `GET /agent/home/conversations?limit=20` (home threads only, no
cursor), and opening one calls `fetchConversation(id)`.

Replacement, same shell, new body:

- **Mode badges**: each row gets a `Chat` / `Build` / `Teach` badge from `session.mode`. A build
  row's second line is `last_at · N lessons` (from `counts`/`course_id`); a chat row keeps
  `last_at · N turns`; a teach row is `last_at · N turns · lesson title` when `lesson_id` is known.
- **Mode filter**: a segmented chip row above the list — `All`, `Chat`, `Build`, `Teach` — sent as
  the repeatable `mode` query, not a client filter, so the page count stays honest. The selected
  chip is `aria-pressed`; at 390 px the row scrolls horizontally rather than wrapping the chips.
- **Paging**: `next_cursor` loads on scroll end (or a "More" button, which is simpler and
  accessible); the first page stays at 20.
- **Open**: `onOpen(session.id)` for a chat surface is the existing `openConversation`; a build row
  calls `openActivity({mode: "build", sessionId, courseId})` instead, because a build session has
  turns to inspect, not a chat thread to resume.

`AgentHomePage` keeps `refreshHistory`, `loadThread`, `newConversationId`, `toChatMessages` and
`fetchConversation` unchanged. Only the `HomeHistory` body switches when
`PLATFORM_AGENT_ACTIVITY_ENABLED` is on; the old path stays as the fallback while the flag is off.

### 11.3 Course-build surfaces (verified inventory)

| piece | file | today |
| - | - | - |
| builder strip | `features/studio/course-build/CourseBuildStrip.tsx`, rendered by `features/studio/tabs/BuilderTab.tsx` | `StatusChip`, `X of Y lessons finished`, `ProgressBar`, `Show details`/`Hide details`, expands the panel; `onLessonCommitted` reconciles the draft |
| chat build line | `shared/course-build/ProposalBuild.tsx`, rendered by `shared/chat/ProposalCard.tsx` | `Building your course...` button + `StatusChip`, expands the panel (no percent) |
| panel | `shared/course-build/BuildingCoursePanel.tsx` | status, percent, counts, tokens/cost, agents, lesson grid, cancel, `Retry failed lessons` |
| hook | `shared/course-build/useCourseBuild.ts` | 2 s poll of `GET /agent/tasks/{id}/events` from a cursor, 40-page guard, `GET /agent/tasks/{id}` for job state, `retry` starts a new build and follows the new task |
| reducer | `shared/course-build/buildEvents.ts` | `reduceCourseBuild`, `buildProgressPercent` (formula in §10), `planGrid` |
| routes | `POST /agent/courses/{id}/build`, `GET /agent/courses/{id}/build`, `GET /agent/tasks/{id}`, `GET /agent/tasks/{id}/events` | start, latest, job view, event page |

The pill is a new `BuildPill` used by both rows (builder strip and chat line), fed by the existing
`useCourseBuild` controller and `buildProgressPercent`, so there is one number on every surface.
Clicking it is `openActivity({mode: "build", taskId, courseId, kinds: BUILD_KINDS})`. The panel is
not rewritten: it becomes the drawer's build detail body (`variant="builder"` and `"chat"` already
exist), which is why its strings stay.

### 11.4 390 px

- **Pill**: one row, no wrap: status dot/chip, `N%`, short label (`Building…`, `Built`, `Failed`);
  the label truncates (`min-w-0 truncate`), the percent never does; whole pill is one button with a
  44 px target and `max-w-full`. This replaces a two-line strip (chip + count line, then the
  `min-w-32` bar), so the toolbar gains a row.
- **Strip/card**: keep their `flex-wrap`; nothing new is allowed to force horizontal scroll. The
  chat line keeps its `flex-wrap` and stacks badge under the pill when narrow.
- **Drawer**: below 640 px it is a full-screen sheet (`inset-0`, no radius, sticky header with close
  and the scope title); the picker is the first screen. At ≥640 px it is a right-side panel
  (`max-w-md`), and the event list scrolls inside it. Row padding stays ≥ 44 px tall.

### 11.5 Deferred removal plan, strings and tests

Order matters; each PR is independently revertible.

1. **Drawer read-only** (tutor-ui, behind the flag): picker + live/history views using the existing
   `/agent/tasks/{id}/events`; no surface changes. Nothing is removed.
2. **Pill** (after the drawer renders build runs): add `BuildPill`; in `CourseBuildStrip` replace
   `ProgressBar` + the count line + `Show details`/`Hide details` with the pill; in `ProposalBuild`
   replace the `Building your course...` button with the pill. `BuildingCoursePanel` stays, now
   hosted by the drawer. `onLessonCommitted` must still fire — the pill keeps the controller and
   the `seenDone` reconciliation, so the draft still pulls on commit.
3. **Picker swap**: point `HomeHistory`'s body at the session list; keep the component name and the
   `onOpen` signature so `AgentHomePage` is unchanged.
4. **Delete** (only when no caller remains): `HomeHistory.tsx`, `fetchHomeConversations`,
   `HomeConversationView`/`ConversationView` if unused, and `GET /agent/home/conversations` on the
   server plus its tests. The drawer's history is owner-scoped and covers chat, build and teach, so
   the home endpoint becomes a duplicate.

**Strings.** Add `Activity`, `All modes`, `Chat`, `Build`, `Teach`, `Open activity`, `Show activity`,
`No activity yet`, `Earlier activity was pruned`, `Tool calls`, `Errors`. Reuse `Course build`,
`Lessons finished`, `Turns: {{count}}`, `Untitled chat`, `History` during the transition. Remove
`Show details`, `Hide details`, `Building your course...` only with their last caller — the panel
and the pill keep `Building your course`, `{{finished}} of {{total}} lessons finished`,
`Planning the lessons`, `Lessons finished` (panel), `Cancel build`, `Retry failed lessons`.

**Tests.** Keep `tests/studio-build/activity-build-row.spec.ts` (the build row collapse is reused by
the drawer). Update `build-panel.spec.tsx` (panel now hosted by the drawer),
`builder-committed-lessons.spec.tsx` (commit reconciliation through the pill),
`proposal-build-line.spec.tsx` (chat line → pill), and `tests/learner-home/agent-home.spec.tsx`
(the history dialog and thread resume). Add: picker mode filter + badges, 390 px pill no-wrap,
cursor paging, build retry grouped under the course, and the server-side cross-user 404 /
pruned-marker cases from §7.

---

## Out of scope

- An operator/admin activity view, cross-user search, exports.
- A2UI rendering of activity rows (the drawer draws rows, not cards).
- Changing retention or event types' semantics. Removing the existing chat history endpoint is the
  last step of §11.5, not part of this memo.
- Evaluation runs writing platform events: they stay in tracing until item 47 says otherwise.
