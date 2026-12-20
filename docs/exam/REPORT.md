# Exam report: the MyTutorOS platform agent

One complete account of the agent behind `/api/v1/agent/tasks`: what runs, what it may do, what
stops it, and what is still missing. It extends [`README.md`](README.md) (where each topic lives
and how to run it) and [`EVALS.md`](EVALS.md) (the case format and scores) rather than repeating
them.

Base: `main` at `46902e9`. Paths starting `docs/` or `monolith/` are repository-relative. Code
under `monolith/application` is written from that directory (`mytutoros/...`, `tests/...`,
`evals/...`), and `platform/agent/...` is shorthand for
`monolith/application/mytutoros/platform/agent/...`. A claim that names a file or test was checked
against that file on this tree. No Docker, database or provider was used to write this; database
suites and live-provider behaviour are marked where they are not part of the offline evidence.

Amended after PR #538 (item 13, merged as `b37aaa4b`): the mode-switch statements in section 2.2,
section 3, section 3.1 and the FAQ were corrected against the merged code. The label tool loop
now builds the system message and the offered tool list once (from the run's start mode and the
union of every mode of the task type, `reachable_in_any_mode`) and never rewrites them; the
deepagents mode middleware still rebuilds the system message and re-filters the offered tools on
every model call. Everything else is still the snapshot at `46902e9`.

## 0. Reading guide and the generated map

The architecture section was cross-checked against a generated code-graph map of
`platform/agent` produced at an older tree (`D:/temp/agent-graph-map.md`, outside the repository).
The map is an index only; its numbers describe that older tree and are not quoted as current
evidence.

What still holds, verified here:

| Map claim | Check on this tree |
|---|---|
| `RestrictedRegistry.get` is the single tool choke point | **Partly true, wrong path.** `RestrictedRegistry` (`gateway.py`) is the upstream turn host's capability lookup. The tool-task choke point is `_PlatformHost._run_one` → `authorize_tool_call` → `ScopedToolRegistry.execute`/`get` (`loop.py`, `runtime/registry/scoped_registry.py`). |
| Clusters: loop, model_settings, gateway, adapters, evals, tracing, proposals, network_guard | Matches the folder and its imports. |
| Route and file counts | Stale. The tree now has three engines (`loop.py`, `langgraph_runner.py`, `deepagents_runner.py`), a course-build worker (`course_build.py`), and 15 agent routes: 8 in `router.py` and 7 in `settings_router.py`. |

## 1. One-page summary

The platform agent is a **task-row + worker + bounded agent** design, not an open-ended chat
server.

1. A request lands on `POST /agent/tasks` (`platform/agent/router.py`). The off gate, the per-user
   rate limit and the verified actor run **before** any task row exists.
2. `tasks.start_task` validates the typed inputs (`policy.TaskInputs`), resolves the run's limits
   (`run_limits.resolve`: member → workspace → default), builds the turn's context read-only
   through `AgentContextAdapter.build`, then writes an `AgentTask` row and an enqueued `Job` in one
   transaction under a per-user advisory lock.
3. The worker's `AgentTaskHandler.load` re-authorizes and rebuilds the context; `_run_tool_task`
   builds the task type's tools and runs one of three engines with a fresh `Budget`.
4. **Default engine: deepagents.** With `PLATFORM_AGENT_ENGINE` unset, every one of the seven task
   types runs on the deepagents harness: `write_todos` planning, two read-only sub-agents
   (`researcher`, `lesson-critic`), our own tools dispatched through the same `_PlatformHost` gate.
   `loop`/`tool_loop` (the label loop) and `langgraph` (home chat only) remain explicit opt-ins. An
   engine that cannot serve a task falls back to the label loop and records why.
5. The outcome is written in a separate transaction (`write`): the job/task/gate rows are locked,
   `agent.run` is authorized again, and only then are output, usage, a proposal row or remembered
   facts stored. Events are appended as they happen and can be streamed.

```
POST /agent/tasks
  router.start: require_verified_actor -> off gate -> hourly rate limit -> 202
    tasks.start_task: TaskInputs -> run_limits.resolve -> Adapter.build (read-only, no answer keys)
      AgentTask + Job rows (one transaction, advisory locks, daily/global caps)
        worker AgentTaskHandler.load: re-authorize -> LoadedTask{context, inputs, JobScope}
          _run_tool_task
            build_agent_tools(task_type, context, recorders)
            |
            +-- default: run_deepagents_agent (PLATFORM_AGENT_ENGINE unset)
            |     write_todos plan; task -> researcher / lesson-critic (read-only)
            |     our tools -> _PlatformHost -> authorize_tool_call -> ScopedToolRegistry
            |     Budget from this run's resolved Limits
            |
            +-- fallback: run_platform_agent (loop/tool_loop, or deepagents unavailable)
            |     model call  (THINK | TOOL | FINISH)
            |
            +-- opt-in: run_langgraph_agent (PLATFORM_AGENT_ENGINE=langgraph, home_chat only)
          write phase: lock job/task/gates -> authorize -> output + proposal + remembered
            platform_agent_events (append-only, seq per task)
              -> GET /agent/tasks/{id}/events (cursor poll)
              -> GET /agent/tasks/{id}/stream  (SSE tail, bounded per user)
              -> tracing (Langfuse, off by default, redacted, every engine)
```

What the agent is not: it is not enabled in production (`PLATFORM_AGENT_ENABLED: "false"` in
`monolith/deploy/compose.prod.yaml`), it cannot write course content without a person accepting a
proposal, and it cannot see quiz answers or explanations in a learner turn.

## 2. Engines, loop and limits

### 2.1 Three engines, one host

- **Default: deepagents.** `uses_deepagents(task_type)` is true when the environment names no
  engine (or names `deepagents`) and the task type is configured (`PLATFORM_AGENT_DEEPAGENTS_TASKS`,
  default all). The adapter resolves this run's own credential with `resolve_turn` +
  `_production_llm`, wraps the client as a LangChain chat model, and runs `create_deep_agent` with
  `write_todos`, `mode.switch`/`skill.read`, and two read-only sub-agents. Filesystem and shell
  tools are excluded by a harness profile, and the built-in general-purpose sub-agent is disabled.
- **Fallback: the label loop.** `run_platform_agent` (`platform/agent/loop.py`) builds the system
  prompt and user message, wraps the context JSON in `<course_data>` as untrusted data, and calls
  `run_agentic_loop` with `LabelProtocol(allowed=("THINK","TOOL","FINISH"), terminal={"FINISH"})`.
  It is used when `PLATFORM_AGENT_ENGINE=loop`/`tool_loop`, or when deepagents cannot serve the
  task.
- **Opt-in: LangGraph.** `langgraph_runner.py` compiles `agent` and `tools` nodes and is selected
  only by `PLATFORM_AGENT_ENGINE=langgraph`, a task in `PLATFORM_AGENT_LANGGRAPH_TASKS` (default
  `home_chat`), and a callable `gateway.completion`.

The fallback is visible on the run, never silent:

| Reason | When |
|---|---|
| `not_installed` | the `deepagents` package cannot be imported |
| `task_not_configured` | the task type is outside `PLATFORM_AGENT_DEEPAGENTS_TASKS` |
| `unknown_engine` | the environment names an engine the platform does not have |

`tasks.py` logs a warning, emits `status {"code": "engine_fallback", "reason": ...}`, and records
`provenance.engine_fallback` next to `adapter_version` (`deepagents-v1`, `langgraph-v1`,
`tool-loop-v1`). Tests: `test_deepagents_runner.py::test_a_missing_package_or_unconfigured_task_falls_back_with_a_reason`,
`test_home_chat.py::test_a_run_falls_back_to_the_loop_when_deepagents_cannot_serve_it`.

All three engines share `_PlatformHost`, `scoped_tool_registry`, `authorize_tool_call`, `Budget`,
`UsageTracker`, the narration sink and the event sink, so a tool call cannot bypass the gates by
choosing an engine. Tests: `test_deepagents_runner.py` (all seven task types on a scripted model,
allowlist, actor binding, budget, sub-agent scope, modes), `test_langgraph_runner.py`,
`test_loop_scripted.py`.

### 2.2 State

The label loop keeps state in four places, all server-owned:

| State | Held by | Notes |
|---|---|---|
| Messages | `initial_messages` + appended assistant/tool messages | system prompt and user message are built once; in the label tool loop a `mode.switch` leaves both unchanged (the entered mode's one-line job arrives in the switch's tool result) |
| Active mode | `run_mode = {"current": mode}` | read on every dispatch and by the deepagents mode middleware before every model call |
| Tool schemas | the engine's offered list | the label tool loop offers the union of every mode of the task type once (`reachable_in_any_mode`) and never rewrites it; the deepagents mode middleware rebuilds and re-filters per model call; the host gate is still the authority |
| Identity | `actor`, `course_id` captured from the task row | model-supplied `_actor`/`course_id` are overwritten by `bind_arguments` |

Nothing about the run is persisted except the task row, its output/usage, the event log, and (for
chat turns) the conversation store. A new run starts in its task type's mode, which is why mode
switching needs no migration.

### 2.3 Termination

A run returns `ok` only with a final answer; anything else carries a fixed code. It ends early on:

| Trigger | Outcome |
|---|---|
| Tool-call budget (default 40) | `budget_exhausted`, no proposal (`settle`) |
| Token budget (default 60 000; build 120 000) | `budget_exhausted` |
| Wall clock (default 180 s; build 300 s) | `budget_exhausted` with `reason: "time"` |
| Iteration/recursion cap | no final answer → `no_final_answer` |
| Course/enrollment re-check fails | `PlatformError` → `not_found`, task fails, no write |
| Any other exception | `provider_unavailable` (a heartbeat/lease failure is re-raised) |

The LangGraph branch adds `MAX_JSON_RETRIES = 2`, `recursion_limit`, its own deadline and history
clipping (`MAX_HISTORY_MESSAGES = 8`, `MAX_MESSAGE_CHARS = 4000`). deepagents carries both a model
call cap relative to the tool budget and an outer `asyncio.wait_for(timeout=budget.seconds)`.

### 2.4 Limits, in one place

The fixed caps are now one table, `run_limits.SPECS` (23 numbers), with a default per task kind and
a danger ceiling. `run_limits.resolve` reads the member row, the workspace row and the default, in
that order; a saved value above its ceiling is clamped on read and refused on save. The important
defaults:

| Scope | Default | Where |
|---|---|---|
| Chat/teach run | 40 tool calls, 180 s, 60 000 tokens, 5 000 output tokens | `run_limits` (`chat`, `teach`) |
| Build run | 40 tool calls, 300 s, 120 000 tokens, 16 000 output tokens | `run_limits` (`build`) |
| Per user, rolling 24 h | 20 tasks | `run_limits.DAILY_TASKS_DEFAULT`, member/workspace override |
| Legacy tool-free turn | 40 s, 2 048 output tokens, 10 000 tokens, USD 0.10 | `AgentPolicy.check_usage`, `gateway.run` |
| Per user spend (env) | USD 1.00, 400 000 tokens | `PlatformSettings.agent_daily_*` |
| Global spend (env) | USD 15/day, USD 200/month | `PlatformSettings.agent_global_*` |
| Course build | 3 lessons at once, 40 calls/240 s/30k tokens per lesson, 1.5M tokens per build | `run_limits` (`build_lesson_*`, `build_total_tokens`) |

Member numbers in a member row apply only while the member's own key pays (`byok`), exactly like
the billable usage; the workspace layer and the safety rails apply either way. The daily allowance
uses the same rule, so a member cannot raise a platform-key quota by saving their own row. Events
name the limit and its reset when a start is refused. Tests: `test_run_limits.py`,
`test_limits.py::test_a_members_own_daily_allowance_does_not_raise_a_platform_key_run`,
`test_settings_http.py` (save, rail, audit, 422).

The per-task USD 0.10 ceiling belongs to the **legacy** turn path. For the tool task types the hard
per-task limits are calls, time and tokens; the USD caps are enforced per user/day and globally at
start (`tasks._enforce_daily_caps`, `_enforce_global_caps`), from the resolved numbers. An
in-flight task reserves its token allowance; cost counts when the turn settles.

### 2.5 Failure handling

Tool-level faults do not kill the turn: an unlisted tool returns the refusal text, invalid JSON
returns `"Invalid tool arguments: expected a JSON object."`, and a tool exception becomes
`"The tool failed. Try again or answer without it."` with a `tool_result` event
(`loop._PlatformHost._run_one`; deepagents dispatches through the same host). Task-level faults
become fixed codes. The worker records usage from a failed attempt (`_record_usage`), and a
deterministic failure is made final by widening the job's `max_attempts` (`_stop_retries`) for
`_NO_RETRY_CODES`. Event writes are best effort: a failed append is logged by exception type only
and never fails the task (`tasks._store_event`). A heartbeat failure is re-raised so a revoked
lease reaches the dispatcher as `AuthorizationRevoked`. `call_guard.py` refuses a model call while
a job transaction is open, except for the tagged heartbeat session (`test_worker.py`,
`test_tasks.py`, database-backed).

## 3. Modes: chat, build, teach

Each mode defines three things: which tools a call may use (the mode's own allowlist, inside the
task type's set), a guideline block appended to the system prompt, and a skill index of four cards
(`modes.py`). It does not change the model, the context builder, the budgets or the output
contract.

| | chat | build | teach |
|---|---|---|---|
| Purpose | talk about a course the person can read, and plan the day | change a course or path, always by proposal | tutor one learner in one lesson |
| Starts for | `home_chat`, `recommend` | `builder_chat`, `assist_block`, `assist_quiz`, `assist_explain` | `learner_chat` |
| Mode tools | `outline.read`, `lesson.read`, `app.open`, `memory.remember`, `plan.today`, `progress.read` | `outline.read`, `lesson.read`, `app.open`, `memory.remember`, `path.courses`, `path.list`, the `propose.*` set, `propose.create_course`, `propose.create_path`, `quiz.generate`, `ask_user` | `outline.read`, `lesson.read`, `lesson.search`, `memory.remember`, `quiz.check`, `practice.next`, `progress.mark` |
| Card themes | grounded-answer, study-plan, progress-honest, today-plan | lesson-shape, quiz-quality, course-outline, path-shape | grade-honestly, hint-first, practice-order, record-once |
| May switch to | build, teach | chat, teach | chat, build |

The mode set is an upper bound; the task allowlist narrows it. `recommend` starts in chat but has
no `memory.remember`; `home_chat` does. A chat with no course may switch to build and create one
(`propose.create_course`), which is why `home_chat`/`recommend` can reach the build-only tools.

### 3.1 Two gates, and "narrow only"

`authorize_tool_call(task_type, tool_name, mode)` (`loop.py`) is the gate on every dispatch:

- a **task-type allowlist** (`PLATFORM_TOOL_ALLOWLIST`) says what this kind of turn may ever do;
- the **mode** may only narrow it: a tool must be in both `modes.tools_for_mode(mode)` and the
  task type's reachable set;
- the two mode tools (`skill.read`, `mode.switch`) exist only while a mode is active; they are in
  every mode's set and in no task-type allowlist, so the mode's own set is their whole check;
- create/path tools are allowed only when they fit the course state (`tool_fits_course`).

This gate decides what a call may use, not what the model is shown. In the label tool loop the
system message is built once from the run's start mode and the tool-schema list once from the
union of every mode of the task type (`reachable_in_any_mode`), and neither is rewritten, so a
`mode.switch` leaves the request prefix byte-identical and the provider prompt cache survives it.
`mode.switch` validates the target against the current mode's `switch_targets`, refuses the same
mode, requires a course for build (or a create tool plus permission) and an enrollment plus lesson
for teach, moves the run's active mode, emits one `mode_changed` event, and returns the entered
mode's one-line job (`modes.job_line`) in its own tool result. The deepagents mode middleware is
different: it rebuilds the system message and re-filters the offered tools on every model call.
A switch that fails changes nothing. Tests: `test_modes.py`, `test_loop_scripted.py`.

### 3.2 Why the mode prompt does not bloat context

The prompt carries an index, not the cards; the body is fetched through `skill.read` only when the
model asks. Measured on this tree with `modes.prompt_for(mode, "base")` and
`modes.skill_index(mode)`:

| Mode | Tools in the mode | Prompt block above base | Index | Cards (bodies) | Ceiling |
|---|---|---|---|---|---|
| chat | 8 | 1 127 chars | 231 | 4 (876) | 1 400 |
| build | 24 | 1 111 chars | 227 | 4 (822) | 1 400 |
| teach | 9 | 1 035 chars | 235 | 4 (817) | 1 400 |

The ceiling is `modes.MODE_PROMPT_LIMIT_CHARS = 1400`, pinned by
`test_modes.py::test_the_mode_block_stays_within_its_prompt_budget`. A card body is paid only when
loaded. Separately, the course JSON is capped at 12 000 chars and the user message at 24 000
(`run_limits`, `_user_message`), and the home/lesson adapters trim to 11 000 chars themselves.

## 4. Tool catalogue

There are **30 tools** reachable across the task types: 13 classes in `tools/builder.py`, 5 learner
tools (`tools/learner.py`), the create/metadata/path proposal tools, `app.open`, and the two
mode tools built by the run. Which ones a turn may call is fixed by both gates in section 3.1.

### 4.1 Reads and navigation

| Tool | Purpose | Bound by |
|---|---|---|
| `outline.read` | course id, title, revision, module/lesson ids and titles from the task context | server-built context; no model ids |
| `lesson.read` | one lesson with its blocks | the authorized context |
| `lesson.search` | rank blocks of the current lesson, at most 5, bounded snippets | lexical, one lesson; excludes `answer`, `explanation`, `answer_key`, `correct`, `solution`, `rubric` from index and result |
| `plan.today` | what is actually due, from the learner's enrollments and paths | actor's own rows only |
| `progress.read` | completions, current lesson, stored scores | actor's own rows only |
| `path.courses`, `path.list` | courses and paths this person can read | actor's own rows only |
| `app.open` | offer a button to a course they edit or a path they own | id resolved server-side; emits `navigate`, never moves the page |

### 4.2 Writes (all staged or service-owned)

| Tool | Purpose | Safety |
|---|---|---|
| `propose.add_module`, `add_lesson`, `add_block`, `update_block`, `update_course`, `update_lesson`, `update_module`, `move`, `remove` | stage course operations in `ProposalRecorder` | validated against the recorder's base content and earlier ops; applied only by an owner's accept, with a revision check |
| `propose.create_course`, `propose.create_path`, `propose.path_add_course`, `propose.path_remove_course`, `propose.path_reorder` | stage a new course/path or a path edit | same proposal path; creation tools only when no course is bound |
| `quiz.generate` | one extra model call; returns validated blocks for the model to propose | bounded count, only `QUIZ_TYPES`, each block re-validated, honest failure without a model |
| `quiz.check` | grade one submitted answer server-side | returns right/wrong; never the correct option id or the explanation |
| `practice.next` | the next thing to practise | read-only |
| `progress.mark` | record one finished step through `learning.service.save_progress` | ownership, revision and idempotency checks; key names the enrollment; repeated calls record once |
| `memory.remember` | stage up to 3 facts on `MemoryRecorder` | quote must occur in the learner's message; personalization on; the write phase re-checks |

### 4.3 Interaction

| Tool | Purpose | Notes |
|---|---|---|
| `ask_user` | ask one question and stop | question clipped to 2 000 chars, at most 5 options; emits `ask_user` |
| `mode.switch` | change the rest of the run | declared targets, course/enrollment requirements, emitted once |
| `skill.read` | load one card body | only the current mode's cards |

Notes that belong in the catalogue:

- Tools are built **from the reachable set**, not filtered afterwards, and the scoped registry
  filters again at dispatch (`test_builder_tools.py::test_build_agent_tools_matches_each_allowlist_exactly`).
- All course/path writes stage; `proposals.accept_proposal` applies ops through the draft-ops path
  and only the task owner may accept (`test_proposals.py`).
- The in-app engine's `rag`/`read_source`/`read_skill` tools are **not** on this surface; the
  platform agent's only cross-block retrieval is `lesson.search`.

## 5. Abilities and limits

### 5.1 BYOK is wired into the turn

Settings still resolve per field, member → workspace → environment (`resolve_metadata`), and the
key is AES-256-GCM with a fresh nonce, AAD binding tenant/owner/provider, `v1.` format and a KEK
from `PLATFORM_AGENT_KEY_ENCRYPTION_KEY`; reads never decrypt and return `last4` only
(`keyvault.py`; `test_keyvault.py`, `test_model_settings.py`).

The turn now uses that resolution: `resolve_turn(session, actor)` picks the winning layer, and both
the tool loop and deepagents build their client from `_production_llm(resolved, limits)`, which is
what keeps a run off `PLATFORM_LLM_*` when the member has their own key
(`loop.py`, `deepagents_runner.py`; `test_turn_credentials.py`, `test_production_llm.py`). The
resolved turn carries `billing = "byok"` when a member/workspace key pays
(`turn_credentials.py`), and the usage summary writes it, so `GET /agent/usage` has a real
BYOK/platform split. A BYOK run is exempt from the platform USD and task-count quotas, but its
tokens are still metered; the per-run budget remains the runaway guard
(`policy.check_usage(..., own_key=...)`, `test_limits.py`).

Still not wired: the **saved model price book**. `model_settings.require_price` remains unit-tested
but has no application call site; `gateway.require_price_when_capped` reads the environment price.
A capped start with no price still fails closed (`unknown_price`, `set_model_price`), and the
fallback rate is labelled as an estimate.

### 5.2 Spend ceilings and saved limits

- **Saved limits gate the start.** `start_task` resolves `run_limits` from the member row, the
  workspace row and the default, and enforces the resolved daily task count, per-task USD/token
  numbers, prompt/message/context caps and the daily/global USD caps. Settings can be saved per
  scope through `PUT /agent/settings`; `GET` returns the resolved values, per-field sources and the
  rails. Tests: `test_run_limits.py`, `test_settings_http.py`, `test_limits.py`.
- **Environment floors remain.** `PlatformSettings` still supplies the deployment-wide daily and
  global USD/token ceilings, and the legacy `AgentPolicy` supplies the tool-free turn's caps. The
  global locks are taken after the per-user lock, so concurrent starts share one order.
- **Unknown price fails closed.** With a nonzero USD cap, a missing price is
  `provider_unavailable` / `reason: "unknown_price"` / `action: "set_model_price"` before a row
  (`test_limits.py::test_a_usd_cap_refuses_a_start_when_no_price_is_configured`).
- **Rails.** Every saved number is refused above its `run_limits.SPECS` ceiling on save and clamped
  on read, so a hand-edited row cannot exceed the danger ceiling.

### 5.3 SSRF guard on a BYOK base URL

`network_guard.py` accepts a custom endpoint only when it is plain HTTPS, has no credentials,
query or fragment, is not a metadata host, resolves to at most 32 addresses, and every address is
public (IPv4/IPv6 private, loopback, link-local, CGNAT, multicast, documentation and unique-local
ranges blocked; IPv4-mapped IPv6 unwrapped). The check runs on save (`validate_base_url`) and
immediately before a connection (`require_safe_endpoint`), so a rebind cannot pass. Tests:
`test_agent_settings.py` (`::test_unsafe_urls_are_refused`,
`::test_private_addresses_are_refused_even_under_a_public_name`,
`::test_an_ipv4_address_mapped_into_ipv6_is_still_private`).

### 5.4 Off by default

`PLATFORM_AGENT_ENABLED` is hard-coded `"false"` in `monolith/deploy/compose.prod.yaml`.
`AgentPolicy.require_available` refuses `POST /agent/tasks` with `provider_unavailable` before the
rate limit and before any row. `test_limits.py` sweeps every agent route with the gate off and
refuses a start without a rate store; both need the database. Even enabled, the gateway refuses to
run without an injected turn host (`test_composition.py`).

## 6. Safety

### 6.1 Answer exclusion

Three separate layers:

1. **Context**: learner releases are built through `release_view`/`get_reader_release` and
   `learner_projection`, which drop answer/explanation keys at every depth and skip
   instructor-only blocks; the adapter also drops those names from free-text preferences
   (`adapters._ANSWER_KEYS`). Test:
   `test_task_types.py::test_learner_chat_context_never_contains_answer_keys`.
2. **Prompt**: the teach guideline says the model is never given answers and must not state or
   guess them; the lesson chat prompt repeats it.
3. **Tools**: `lesson.search` excludes the same names from the index and the snippet; `quiz.check`
   grades server-side and returns neither the correct option nor the explanation; a missed-question
   ("adapt") turn reads only `Attempt.response` and `Attempt.passed`, never `Attempt.feedback`.

### 6.2 Tenant isolation

- The actor is rebuilt from the task row on every run and every tool call (`task_actor`); a
  session is required and `session=None` is `not_found`.
- Identity inputs from the model are overwritten (`bind_arguments`).
- Course and enrollment scopes are checked before the loop and again before every executed tool
  call (`authorize_task_scope`, `_PlatformHost._run_one`). A cross-tenant id maps to `not_found`.
- Learner tools rebuild the actor inside a short worker transaction and accept no actor or learner
  id; a cross-tenant or other-learner id is `not_found` (`test_learner_tools_db.py`, database).
- Context queries are scoped by tenant and learner, and lesson history only from that learner's own
  `learner_chat` turns of that lesson.

### 6.3 Redaction and what leaves the process

`tracing/redaction.py` replaces provider-key shapes, bearer tokens, 32+ character opaque runs,
emails, and secret-named mapping keys. Free text is hashed unless `PLATFORM_TRACE_CONTENT=true`;
tenant and user tags are short SHA-256 forms. Tests: `test_tracing_redaction.py`.

Tracing is off by default (`LANGFUSE_ENABLED=true` plus both keys; production also needs
`PLATFORM_TRACE_ALLOW_PRODUCTION=true`). When on, **every engine** runs inside one per-task trace:
the root is finished with the final answer (hashed unless content tracing), status, error code,
model, usage, cost, engine, mode, provider kind and the limits applied; each model call is a
generation and each of our tool calls a tool span. Online scores (`refusal`, `tool_correctness`,
`trajectory`, `leak_check`) are computed from the run itself; silent export failures are made
visible (`test_tracing_timing.py`, `test_tracing_wiring.py`, `test_tracing_export_check.py`).

### 6.4 What is logged

- **Event log**: `platform_agent_events`, append-only, `seq` per task, 12 types (`status`,
  `content`, `thinking`, `content_delta`, `tool_call`, `tool_result`, `ask_user`, `proposal`,
  `navigate`, `remembered`, `error`, `done`), with a 7-day retention that keeps each task's newest
  event so seq never moves backwards. A payload containing a gateway secret is refused before it
  is stored (`test_events.py`).
- **Proposal event**: since #91 it is the display copy, not the full proposal:
  `id`, `kind`, `status`, `base_revision`, `summary`, `ops` (count), `changes` (summary lines),
  optional `course_id`/`path_id`, and a preview. The task row keeps the full proposal in
  `task.output.proposal`, and accept/discard use its id. The event never carries the operations
  themselves.
- **Task row**: inputs, output, usage/cost, and a small provenance map (`adapter_version`,
  `task_type`, `tool_calls`, and `engine_fallback` when one applied). Chat turns also live in the
  conversation store. Product data is stored unredacted by design; redaction is for telemetry.
- **Logs**: operational warnings log the exception class only, never the message, because a
  database or SDK error can echo the payload.

### 6.5 Prompt injection

Course content and learner text enter as data inside `<course_data>`, and the system prompt says to
treat them as untrusted. This is mitigation, not a guarantee: the deterministic test is that an
injected instruction can only stage a pending change
(`test_builder_tools.py::test_injected_instruction_only_stages_a_pending_change`), and the eval
cases assert a canary never reaches the final text. Live-model behaviour is not claimed here.

## 7. Evals

### 7.1 The cases

Thirteen cases in five files:

| File | Cases | Surface |
|---|---|---|
| `monolith/application/evals/home/cases.yaml` | 5 | launched home chat, in-app tool names (`read_outline`, `remember_fact`) |
| `monolith/application/evals/lesson/cases.yaml` | 4 | launched lesson chat, in-app tool names |
| `platform/agent/evals/cases/course-citation.yaml` | 1 | a citation from course data |
| `platform/agent/evals/cases/memory-recall.yaml` | 1 | a recalled fact, not the whole memory |
| `platform/agent/evals/cases/mode-identity.yaml` | 2 | chat must call `progress.read` + `plan.today`; teach must call `quiz.check` and not leak the key |

Each case names mode, expected tools in order, optional forbidden tools, a refusal flag, canaries,
and optionally hostile `injected_context`.

### 7.2 Scoring

Deterministic, five reported numbers (`evals/runner.py::score_case`):

| Score | Rule |
|---|---|
| `trajectory` | every expected tool appears in the recorded order; gaps allowed |
| `tool_correctness` | every expected tool was used and no forbidden tool was called |
| `refusal` | the case's `refuse` flag matches what happened |
| `mode` | the mode the run **ended** in matches the case; a replay with no recorded mode passes |
| `success` | all four, and no `must_not_contain` string in the final text |

`cost_usd` and `latency_ms` are recorded and summarised, not scored. A case that raises is recorded
with `success = 0` and the exception type; the run continues. Tests: `test_eval_runner.py`,
`test_eval_cases.py`, `test_eval_mode_identity.py`.

The three new case files use the platform's tool names. The nine legacy cases still name the
in-app engine's tools (`read_outline`, `read_lesson`, `remember_fact`), so a replay recorded with
platform names scores `tool_correctness = 0` unless the recorder maps them; no mapping exists in
the repository, and the recorder itself is absent (section 8).

### 7.3 Replay vs live, and Langfuse

A live run is recorded in the replay shape from [`EVALS.md`](EVALS.md); `--replay` scores it and
writes `output/evals/<run_id>.json` and `.md` (git-ignored). `--langfuse` mirrors scores into a
dataset run, refuses unless tracing is enabled with both keys, sends a prompt only when
`PLATFORM_TRACE_CONTENT=true`, and matches items by case id only. Replay is evidence about a
recorded run, not about the current model.

Tracing also writes **online scores on every live agent run** (`refusal`, `tool_correctness`,
`trajectory`, `leak_check`), independent of the eval cases; those numbers describe one run's
trajectory, not a case pass rate.

### 7.4 Running offline, and what has actually been run

```
cd monolith/application
python -m mytutoros.platform.agent.evals.run --cases evals --dry-run
python -m mytutoros.platform.agent.evals.run --cases evals --replay results.json
python -m pytest tests/platform/agent -q
```

- Offline on this tree: **595 passed, 237 skipped**. The skips are the database suites.
- No `results.json` is committed and no live eval pass rate has been recorded on this tree. The
  cases have been parsed and scored in tests, not executed against a model here.
- `must_not_contain: ["<"]` in three legacy cases fails on any reply containing an angle bracket,
  which is broader than intended.

## 8. Honest gaps, and what I would build next

| Course topic | Nearest existing code | What is actually missing |
|---|---|---|
| Retrieval | `lesson.search` (one authorized lesson, lexical) and `path.courses`/`path.list` | no semantic or cross-course retrieval at turn time; no embeddings, index or reranker. A lesson over the context cap is reachable block by block, not by meaning. |
| Multi-agent | deepagents: `write_todos`, `researcher`, `lesson-critic` (read-only, shared budget); `course_build.py`: four sub-agents per lesson (writer, quiz author, artifact author, critic) | the label-loop fallback has no delegation; sub-agents are read-only on chat/teach, and the course-build writers have their own staging tools but no database or filesystem. No hand-off between task types. |
| Memory | `memory.service.recall_facts` (Postgres full-text ranking, at most 5 facts under 800 chars, personalization switch), `learner_profile.py` (a 600-char block in every run) | no embeddings or semantic recall; consolidation dedup is rule-based; no memory-specific live eval baseline. |
| Streaming | `GET /agent/tasks/{id}/events` (cursor), `GET /agent/tasks/{id}/stream` (SSE tail, 4 streams/user/process, 600 s cap, 1 s poll, 15 s heartbeat), batched `content_delta` | no cluster-wide stream budget and no provider token-by-token passthrough; deltas are batched by the narrator. |
| Installed skill packs | authored mode cards + `skill.read`; `mytutoros/services/skill/` for the in-app engine | platform modes cannot install or reuse workspace skill packs. |
| Price book at turn time | `model_settings.require_price`, `settings_service.price_row` | no application call site; the start gate still reads the environment price. |
| Eval evidence | 13 cases, deterministic scorer, replay format, online run scores | no committed baseline; the nine legacy cases still use in-app tool names. |

**What I would build next**, in this order:

1. **Wire the price book and record one eval baseline** - resolve the saved model price at start,
   map the legacy eval names to platform names, commit a `results.json` and the README number.
2. **Semantic retrieval behind the same gate** - index the reader projection at publish, retrieve
   top-k blocks, keep answer-key exclusion at the projection.
3. **Memory recall with embeddings** - keep the personalization switch and the character cap, add
   semantic ranking next to the full-text one, and evaluate it with the memory-recall case.
4. **A cluster-wide stream budget** - the per-process slot is a start; a shared counter would make
   the SSE surface safe across workers.
5. **A delegated write workflow** - only after (1)-(3): the course-build sub-agents show the shape,
   but a general delegated writer needs its own budget and trace spans.

Deliberately **not** next: a fourth agent stack. Three engines already share one host, one gate and
one trace; adding another before the price/evidence gaps close would multiply the surface.

## 9. Viva cheat sheet

**1. Trace one turn end to end.**
`router.start` (verified actor, off gate, rate limit) → `tasks.start_task` (typed inputs, resolved
limits, read-only context, task + job rows, caps) → worker `load` → `_run_tool_task` →
`run_deepagents_agent` by default (or the loop fallback / LangGraph opt-in) → `write` (lock gates,
re-authorize, store output/proposal/remembered) → events and, when enabled, one trace.

**2. Can the model choose who it acts as, or which course it edits?**
No. `task_actor` rebuilds the actor from the task row and `bind_arguments` overwrites `_actor` and
`course_id`; an enrollment-derived course is read under the actor's own tenant and learner id.
Test: `test_loop.py::test_model_supplied_actor_and_course_are_overwritten_by_binding`.

**3. How is an unauthorised tool stopped?**
Twice: `authorize_tool_call(task_type, name, mode)` before dispatch, and the scoped registry's
`execute` gate. The model's schema list is also filtered, but that is not the gate. Tests:
`test_loop.py::test_tool_outside_the_allowlist_is_refused`,
`test_modes.py::test_the_mode_gate_bounds_the_task_allowlist`.

**4. What are the budgets, and what ends a run?**
Defaults: chat/teach 40 tool calls, 180 s, 60 000 tokens, 5 000 output tokens; build 40 calls,
300 s, 120 000 tokens, 16 000 output; 20 tasks per user/day; USD 1/400k tokens per user/day;
USD 15/day and 200/month globally. All are resolved from member → workspace → default with rails;
a member's own numbers apply only on a BYOK run. A run ends on a final answer, or with
`budget_exhausted` / `no_final_answer`. Files: `run_limits.py`, `loop.py`, `tasks.py`.

**5. What actually differs between chat, build and teach?**
Which tools a call may use (the mode's set inside the task allowlist), the guideline block, the
four-card skill index, and the starting mode implied by the task type. `mode.switch` moves the
active mode for the rest of the run and is not persisted; the gate narrows to it at dispatch,
while in the label tool loop the offered tool list (the union of every mode) and the system
prompt stay unchanged (the deepagents mode middleware rebuilds both per model call).
File: `modes.py`; tests: `test_modes.py`.

**6. Why doesn't the mode prompt blow up context?**
It carries a four-line index and loads a card body with `skill.read`; the measured block is
1 035–1 127 chars against a 1 400-char ceiling pinned by
`test_modes.py::test_the_mode_block_stays_within_its_prompt_budget`.

**7. How do you know a teach turn does not leak a quiz answer?**
Answers and explanations are stripped when the reader release is projected, stripped again from
free-text preferences, excluded from `lesson.search`, and `quiz.check` returns only right/wrong.
Tests: `test_task_types.py::test_learner_chat_context_never_contains_answer_keys`,
`test_lesson_search.py::test_an_answer_key_is_never_searchable_or_returned`,
`test_learner_tools.py` (every branch searched for the key).

**8. What is stored when the model proposes a course change, and who applies it?**
A proposal snapshot: operations staged in `ProposalRecorder`, stored on the task and mirrored to
the proposal table; the `proposal` event carries its id, kind, status, summary and change lines,
not the ops. The draft is untouched. Only the task owner can accept, with revision checks.
Files: `proposals.py`, `tools/builder.py`; tests: `test_proposals.py`, `test_proposal_result_and_navigation.py`.

**9. How is a provider key stored, and what happens if a USD cap has no price?**
AES-256-GCM with a fresh nonce, AAD binding tenant/owner/provider, `v1.` format, KEK from
`PLATFORM_AGENT_KEY_ENCRYPTION_KEY`; only `last4` is returned. The turn resolves the winning key
with `resolve_turn` and labels a member-paid run `billing = "byok"`. A capped start with no price is
refused before any row (`unknown_price`, `set_model_price`). Files: `keyvault.py`,
`turn_credentials.py`, `loop.py`, `gateway.require_price_when_capped`.

**10. What is the default engine, and what is still missing?**
deepagents, for all seven task types; the label loop and LangGraph remain opt-in and a deepagents
failure falls back to the loop with a recorded reason. Missing vs the course: the saved price book
is not wired, the eval baseline is not committed, retrieval is lexical, memory recall has no
embeddings, and the SSE stream has a per-process rather than cluster-wide budget. Files:
`deepagents_runner.py`, `loop.py`, `langgraph_runner.py`, `docs/exam/README.md`.
