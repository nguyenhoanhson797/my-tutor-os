# Course build: API and event contract

The course build fills the empty lessons of one course draft with content: explanation blocks,
worked examples, code and exercises, and quizzes with answers. It runs as a worker job. The owner
reviews the draft and publishes it; a build never publishes.

Status: PR 1 (backend). The web panel that reads these events is PR 2.

## Starting a build

| Route | Who | Effect |
| --- | --- | --- |
| `POST /api/v1/agent/courses/{course_id}/build` (`Idempotency-Key` header) | the course's creator | Queues a build. `202` with the task view. |
| `GET /api/v1/agent/courses/{course_id}/build` | the course's creator | `{ "build": <task view> \| null }`, the newest build. |
| `POST /api/v1/proposals/{proposal_id}/accept` (create-course proposal) | the accepting person | Creates the course and queues its build in the same transaction. The response adds `build: {task_id, state}`, or `build: {error: <code>}` when the build cannot start (the course is still created). |

Refusals: `forbidden` when the caller is not the course's creator; `conflict` with
`details.task_id` while a build of the course is queued or running; `rate_limited` when a
platform-key build is over the daily or global cap; `agent_engine_unavailable` with
`details.reason` when this runtime cannot run the build's engine (the package is missing, the task
is not configured, or the engine name is unknown), so no build is queued to fail every lesson.

Cancel an unfinished build with the existing `POST /api/v1/agent/tasks/{task_id}/cancel`. Retry
failed lessons by starting a new build: a build plans only the lessons that are still empty.

The task row has `task_type: "course_build"` and `inputs: {course_id}`. Its events are read with
the existing `GET /api/v1/agent/tasks/{task_id}/events` and `.../stream`. The build job is
`agent.build_course.v1`.

## Events

Each event is a `status` event on the task stream. Its payload is `{code, text, ...}`. The
`code` is one of the following; `text` is a short English line for logs, and the UI should use
the code and the fields, not the text.

| `code` | Fields | When |
| --- | --- | --- |
| `course_build.started` | `course_id`, `lesson_count`, `concurrency`, `plan: [{module_id, lesson_id, module_title, title, needs}]` | Once, when the build starts. `needs` is a list of `writer`, `quiz`, `artifact`. |
| `course_build.lesson` | `lesson_id`, `module_id`, `state`, plus `blocks` (on `done`), `reason` (on `failed`), `skipped` (on a lesson filled meanwhile), `tokens` (the lesson's own spend, on `done` and `failed`), `reviewed: false` and `review_skipped_reason` (on a `done` lesson the critic never reached), `accepted: false` (on a `done` lesson the critic read but asked to change), `used`, `limit`, `unit` (on a budget failure or unreviewed `done`; `scope: "build"` when the build's total was spent) | Each lesson state change. The first event for every planned lesson is `state: "queued"`. |
| `course_build.agent` | `agent`, `lesson_id?`, `state: "working"` | A sub-agent starts on a lesson. `agent` is one of `orchestrator`, `lesson-writer`, `artifact-author`, `quiz-author`, `lesson-critic`. |
| `course_build.usage` | `tokens`, `cost_usd`, `lessons_done`, `lessons_total` | After each lesson finishes. The totals cover finished lessons only. |
| `course_build.done` | `lessons_done`, `lessons_failed`, `lessons_unreviewed`, `lessons_changes_requested` | The build finished, possibly with failed, unreviewed or rejected lessons. |
| `course_build.cancelled` | `lessons_done`, `lessons_failed` | The creator cancelled the build. |

A job-level failure (for example, the model cannot be reached before any lesson starts) uses the
existing `error` event with `code`.

A build that commits no lesson at all ends the job `failed` with `course_build_failed`: the
`course_build.done` event is still emitted first, with `lessons_done: 0` and the per-lesson failure
reasons on the stream, so a reader sees what failed and why. The job is not retried automatically;
starting a new build is the retry. A build that commits at least one lesson still ends `succeeded`,
with its failed lessons in the summary, as above.

### Lesson states

`queued` → `writing` → `authoring_quiz` → `reviewing` → (`revising` → `reviewing`, at most once)
→ `done` or `failed`.

- `writing` is the lesson-writer or artifact-author working.
- `authoring_quiz` is the quiz-author working.
- `reviewing` is the lesson-critic working.
- `revising` is the lesson-writer rebuilding the lesson after one `revise` verdict from the critic.

### Failure reasons (`course_build.lesson` with `state: "failed"`)

| `reason` | Meaning |
| --- | --- |
| `review_rejected` | The critic rejected the lesson and nothing was staged (the second draft was empty). A rejected draft that has blocks is committed as `done` with `accepted: false` (see below). |
| `no_content` | The lesson was accepted but no block was staged. |
| `tokens_exhausted` | The lesson used its token budget (`unit: tokens`, `used` of `limit`), or the build's total token cap was reached (`scope: build`). Nothing staged: the lesson fails. Blocks staged: the lesson is committed as `done` with `reviewed: false` (see below). |
| `tool_calls_exhausted` | The lesson used its tool-call budget (`unit: tool_calls`), or its model-call guard (`unit: model_calls`). Same rule as `tokens_exhausted` for staged blocks. |
| `timed_out` | The lesson ran out of its seconds (`unit: seconds`). Same rule for staged blocks. |
| `budget_exhausted` | Umbrella reason written before the three above were told apart. Old rows only. |
| `revision_conflict` | The draft changed during the write and the retries ran out. |
| `provider_unavailable` | A model call failed. |
| `not_found`, `forbidden` | The course or its permissions changed mid-build. |

### Changes requested (the critic read the lesson and still said revise)

The critics are advisory: a review that still asks for changes after the one allowed revision does
not delete the lesson. The blocks are committed, and the lesson ends `done` with `reviewed: true`,
`accepted: false`, and one instructor-only callout titled "Changes requested" that quotes the
critic's notes (learners never see it). The rebuild itself carries those notes into every writer's
prompt, so the second draft is written against them. `course_build.done` counts these lessons in
`lessons_changes_requested`; they are `done`, so a retry does not run them again.

### Not reviewed (a budget ran out after blocks were staged)

If a lesson runs out of tokens, tool calls or time after its writers staged blocks, the staged
blocks are committed, not thrown away. The critic is skipped, so the lesson ends `done` with
`reviewed: false` and `review_skipped_reason`, and the draft carries one instructor-only callout
titled "Not reviewed" at the end of the lesson (learners never see it). If the critic had already
accepted the blocks before the budget ran out, the lesson is `done` and reviewed, with no note. A
block that fails the commit's validation fails the lesson as before. Retry plans only the lessons
that are still empty, so a committed not-reviewed lesson is not run again.

## Guarantees

- Each lesson is written in one transaction through the draft's validated operations
  (`apply_draft_ops`), and only while the lesson is still empty. A crash leaves the lesson empty,
  and a resumed build plans it again.
- Writers have no database or filesystem access. Their only tool, `build.stage_blocks`, is served
  by the platform host like a chat's tools: the `course_build` allowlist (`build.stage_blocks`,
  `build.read_lesson`, `build.submit_review`, nothing else), the creator's access re-checked on
  every call, the lesson's own budget, narration, and a trace span. Blocks are checked by the
  course operations module as they arrive.
- Narration: each tool call and its result are stored on the build's event stream as `tool_call`
  and `tool_result` events (the platform's own types). The build panel reads only the
  `course_build.*` status codes and ignores these; they are the audit trail of what the agents did.
- Tracing: one trace per build, under the `course_build` task type. Each lesson's model calls are
  generations and each tool call is a `tool_call` span under it, the same shape as a chat run.
- The accepted create-course proposal keeps `build_task_id`, and a stored conversation carries it
  as `proposal.build.task_id`, so a reloaded chat card can open the build without asking again.
- Only the creator of the course can start or run a build. The build writes only to that course's
  draft, and every write re-checks `course.edit`.
- Platform-key builds pass the daily and global caps when they start. A BYOK build has no
  platform quota.
- Budgets come from the one defaults table in `run_limits.py`: `build_lesson_concurrency`
  (default 3), `build_lesson_max_tokens`, `build_lesson_max_tool_calls`, `build_lesson_seconds`,
  and `build_total_tokens`.
- A lesson's token budget keeps a slice for the critic: a quarter, at least 12k and at most half.
  The writers stop at the rest, then the critic runs on its slice, so a writer that writes too much
  still gets reviewed. The critic is its own agent run after the writers, not a sub-agent of the
  orchestrator, so it reads the staged lesson without re-sending the writers' conversation.
- A provider failure (`provider_unavailable`) retries the lesson automatically twice, with a short
  backoff, before the lesson is marked failed. The failed attempts' tokens still count.
- The build's effective token total is the per-lesson cap times the planned lesson count plus a
  200k reserve, under `build_total_tokens`. A BYOK build with no saved total uses that formula (up
  to the field's ceiling); a platform-key build keeps the conservative resolved total.

## Not in PR 1

- The artifact author is planned for courses that look practical (a keyword check on the title
  and summary), but the first version writes code blocks and exercises only; project files for
  learners are not produced.
- Personalization: a personal course (the audience does not name other people) gets the
  creator's learner-profile block, built by `learner_profile.build_learner_profile` (the same
  block every agent run gets; it respects the personalization switch). A course written for
  other people gets no profile block. The block is untrusted data inside the prompt.
