# Exam report: the MyTutorOS platform agent

One complete account of the agent behind `/api/v1/agent/tasks`: what runs, what it may do, what
stops it, and what is still missing. It extends [`README.md`](README.md) (where each topic lives
and how to run it) and [`EVALS.md`](EVALS.md) (the case format and scores) rather than repeating
them.

Base: `main` at `36afc56`. Paths starting `docs/` or `monolith/` are repository-relative. Code
under `monolith/application` is written from that directory (`mytutoros/...`, `tests/...`,
`evals/...`), and `platform/agent/...` is shorthand for
`monolith/application/mytutoros/platform/agent/...`. A claim that names a file or test was checked
against that file on this tree; anything not executed in this docs-only pass is marked
**[unverified]**. No Docker, database or provider was used to write this.

## 0. Reading guide and the generated map

The architecture section was cross-checked against a generated code-graph map of
`monolith/application/mytutoros/platform/agent` (generated at `main` `36afc56`, kept outside the
repository at `D:/temp/agent-graph-map.md`, so it cannot be opened from a clone).

What the map reports, and what this report verified against the code:

| Map claim | Check |
|---|---|
| 32 Python files indexed, 663 nodes, 2285 edges | Consistent with the folder: 35 files, minus the 3 in `tools/`, which the indexer excluded. **Tools were read directly**, not taken from the map. |
| 18 HTTP routes | Confirmed: 11 decorators in `platform/agent/router.py`, 7 in `platform/agent/settings_router.py`. |
| `RestrictedRegistry.get` fan-in 81 is the single tool choke point | **Partly true, wrong path.** `RestrictedRegistry` (`gateway.py`) is the upstream turn host's capability lookup, which exposes only `"chat"`. The tool-task path's choke point is `_PlatformHost._run_one` → `authorize_tool_call` → `ScopedToolRegistry.execute`/`get` (`loop.py`, `runtime/registry/scoped_registry.py`). |
| Clusters: loop, model_settings, gateway, adapters, evals, tracing, proposals, network_guard | Matches the folder layout and the imports read here. |

The map is useful as an index, not as evidence; every factual sentence below cites the code or a
test instead.

## 1. One-page summary

The platform agent is a **task-row + worker + bounded tool loop** design, not an open-ended chat
server.

1. A request lands on `POST /agent/tasks` (`platform/agent/router.py`). The agent off gate, the
   per-user rate limit and the verified actor run **before** any task row exists.
2. `tasks.start_task` validates the typed inputs (`policy.TaskInputs`), builds the turn's context
   read-only through `AgentContextAdapter.build` (`adapters.py`), then writes an `AgentTask` row
   and an enqueued `Job` in one transaction under a per-user advisory lock.
3. The worker's `AgentTaskHandler.load` re-authorizes and rebuilds the context; `_run_tool_task`
   builds the task type's tool allowlist and runs the loop with a fresh `Budget`.
4. The default loop is the upstream label loop (`runtime/agentic/loop.py`) with a platform host:
   `THINK` / `TOOL` / `FINISH`, one model call per iteration, tools dispatched through a scoped
   registry. A LangGraph adapter exists but is **opt-in and `home_chat`-only**
   (`langgraph_runner.py`).
5. The outcome is written in a separate transaction (`write`): the job/task/gate rows are locked,
   `agent.run` is authorized again, and only then are output, usage, a proposal row or remembered
   facts stored. Events are appended as they happen.

```
POST /agent/tasks
  router.start: require_verified_actor -> off gate -> hourly rate limit -> 202
    tasks.start_task: TaskInputs -> AgentContextAdapter.build (read-only, no answer keys)
      AgentTask + Job rows (one transaction, advisory locks, daily/global caps)
        worker AgentTaskHandler.load: re-authorize -> LoadedTask{context, inputs, JobScope}
          _run_tool_task
            build_agent_tools(task_type, context, recorder, memory_recorder)
            |
            +-- default: run_platform_agent -> runtime/agentic/loop.run_agentic_loop
            |     model call  (THINK | TOOL | FINISH)
            |     _PlatformHost.dispatch_tools -> authorize_tool_call (mode, task type)
            |       -> ScopedToolRegistry.execute -> tool -> tool_result
            |     Budget: 40 calls / 180 s / 60k tokens; max_iterations = 42
            |
            +-- opt-in: run_langgraph_agent (PLATFORM_AGENT_ENGINE=langgraph, home_chat only)
                  agent node -> route(conditional) -> tools node -> agent node -> END
                  recursion_limit = max(10, tool_calls*2 + 8)
          write phase: lock job/task/gates -> authorize -> output + proposal + remembered
            platform_agent_events (append-only, seq per task) + task.usage
              -> GET /agent/tasks/{id}/events (cursor poll)
              -> tracing facade (Langfuse, off by default, redacted)
```

What the agent is not: it is not enabled in production (`PLATFORM_AGENT_ENABLED: "false"` in
`monolith/deploy/compose.prod.yaml`), it cannot write course content without a person accepting a
proposal, and it cannot see quiz answers or explanations in a learner turn.

## 2. The loop

### 2.1 Two engines, one host

- **Default: the label loop.** `run_platform_agent` (`platform/agent/loop.py`) builds the system
  prompt and user message, wraps the whole context JSON in `<course_data>` as untrusted data
  (`_user_message`), then calls `run_agentic_loop` from `mytutoros/runtime/agentic/loop.py` with
  `LabelProtocol(allowed=("THINK","TOOL","FINISH"), terminal={"FINISH"})`.
- **Opt-in: LangGraph.** `langgraph_runner.py` compiles `agent` and `tools` nodes, starts at
  `agent`, and a `route` function decides between returning to `agent`, going to `tools`, or ending
  (`graph.add_conditional_edges("agent", route, {...})`). It is selected by
  `uses_langgraph(...)`, which requires `PLATFORM_AGENT_ENGINE=langgraph`, a task in
  `PLATFORM_AGENT_LANGGRAPH_TASKS` (default `home_chat`), and a callable `gateway.completion`.
  The compose default is `tool_loop` (`monolith/deploy/compose.prod.yaml`). Both engines share
  `_PlatformHost`, `scoped_tool_registry`, `authorize_tool_call`, `Budget`, `UsageTracker` and the
  event sink, so a tool call cannot bypass the gates by choosing an engine.

### 2.2 State

The default loop keeps state in four places, all server-owned:

| State | Held by | Notes |
|---|---|---|
| Messages | `initial_messages` + appended assistant/tool messages in `run_agentic_loop` | system prompt and user message are built once; on `mode.switch` the system prompt string is **rewritten in place** |
| Active mode | `run_mode = {"current": mode}` in `run_platform_agent` | read on every dispatch, so the gate follows a switch |
| Tool schemas | `tool_schemas` list, mutated in place by `switch_mode` | the loop holds the list by reference |
| Identity | `actor`, `course_id` captured from the task row | model-supplied `_actor`/`course_id` are overwritten by `bind_arguments` |

Nothing about the run is persisted except the task row, its output/usage, the event log, and (for
chat turns) the conversation store. A new run starts in its task type's mode, which is why mode
switching needs no migration (`modes.py` module docstring; `docs/contracts/02-agent-api.md`).

### 2.3 Termination

`run_platform_agent` returns `ok` only when `outcome.completed` and `final_label == "FINISH"`;
anything else is `no_final_answer`. A run ends early on:

| Trigger | Outcome |
|---|---|
| Tool-call budget (40) | `BudgetExhausted` → `budget_exhausted`, no proposal (`settle`) |
| Token budget (>60 000, checked in `before_iteration`) | `budget_exhausted` |
| Wall clock (`asyncio.wait_for(..., timeout=budget.seconds)`, 180 s) | `budget_exhausted` with `reason: "time"` |
| Iterations (`max_iterations = budget.tool_calls + 2` = 42) | no `FINISH` → `no_final_answer` |
| Course/enrollment re-check fails | `PlatformError` → `not_found`, task fails, no write |
| Any other exception | `provider_unavailable` (a heartbeat/lease failure is re-raised, section 2.5) |

The LangGraph branch adds its own caps: `max_iterations = max(2, tool_calls + MAX_JSON_RETRIES + 2)`,
`recursion_limit = max(10, tool_calls * 2 + 8)`, a wall-clock `deadline` of
`time.monotonic() + budget.seconds`, `MAX_JSON_RETRIES = 2`, and history clipped to
`MAX_HISTORY_MESSAGES = 8` / `MAX_MESSAGE_CHARS = 4000` (`langgraph_runner.py`).

### 2.4 Budgets, in one table

| Scope | Limit | Where |
|---|---|---|
| One tool task | 40 tool calls, 180 s, 60 000 tokens | `loop.TASK_BUDGETS`, `Budget`, `before_iteration` |
| Per user, rolling 24 h | 20 tasks, USD 1.00, 400 000 tokens | `AgentPolicy.daily_tasks`, `PlatformSettings.agent_daily_*` |
| All tenants | USD 15/day, USD 200/month | `PlatformSettings.agent_global_*`, `tasks._enforce_global_caps` |
| Legacy tool-free turn | 40 s, 2 048 output tokens, 10 000 tokens, USD 0.10 | `AgentPolicy.check_usage`, used by `gateway.run` |

The per-task USD 0.10 ceiling belongs to the **legacy** turn path (`gateway.py` calls
`policy.check_usage`; `tasks.py` calls it only in `run` for non-tool types). For the seven tool
task types the hard per-task limits are calls, time and tokens, and the USD caps are enforced per
user/day and globally at start (`tasks._enforce_daily_caps`, `_enforce_global_caps`), reading the
environment settings rather than the stored policy rows (section 5.2). An in-flight
task reserves only its token allowance (`policy.max_total_tokens`); cost counts when the turn
settles, so the daily cap sees a burst of tool tasks only once they finish (`tasks._spend`). Tests:
`test_loop.py::test_budget_defaults_are_pinned`,
`test_loop.py::test_tokens_exactly_at_the_cap_still_complete`,
`test_limits.py::test_daily_cost_cap_returns_429` and the global-ceiling tests (the limits tests
need PostgreSQL).

### 2.5 Failure handling

Tool-level faults do not kill the turn: an unlisted tool returns the refusal text, invalid JSON
arguments return `"Invalid tool arguments: expected a JSON object."`, and a tool exception becomes
`"The tool failed. Try again or answer without it."` with a `tool_result` event
(`loop._PlatformHost._run_one`). Task-level faults become fixed codes. The worker records usage
from a failed attempt (`_record_usage`), and a deterministic failure is made final by widening the
job's `max_attempts` (`_stop_retries`) for `_NO_RETRY_CODES` in `tasks.py`. Event writes are best
effort: a failed append is logged by exception type only and never fails the task
(`tasks._store_event`). An exception from the heartbeat is re-raised rather than folded into a
provider error, so a revoked lease reaches the dispatcher as `AuthorizationRevoked`
(`run_platform_agent`'s `finally`, `tasks._pulse`). `call_guard.py` refuses a model call while a
job transaction is open, except for the tagged heartbeat session; that rule is exercised by
`test_worker.py` and `test_tasks.py` (database-backed).

## 3. Modes: chat, build, teach

A mode changes **exactly three things**: the tool allowlist, a guideline block appended to the
system prompt, and a two-line skill index (`modes.py`). It does not change the model, the context
builder, the budgets or the output contract.

| | chat | build | teach |
|---|---|---|---|
| Purpose | talk about a course the person can read | change a course, always by proposal | tutor one learner in one lesson |
| Starts for | `home_chat`, `recommend` | `builder_chat`, `assist_block`, `assist_quiz`, `assist_explain` | `learner_chat` |
| Tools in the mode | `outline.read`, `lesson.read`, `memory.remember` + mode tools | `outline.read`, `lesson.read`, six `propose.*`, `quiz.generate`, `ask_user` + mode tools | `outline.read`, `lesson.read`, `lesson.search`, `memory.remember` + mode tools |
| May switch to | build, teach | chat, teach | chat, build |
| Guideline gist | answer from the readable course; do not pretend a change was made | stage every change; read before writing; ask one question when only a person can decide | short, plain; never state or guess an answer; hint and invite another try |

The mode set is an upper bound. `recommend` starts in chat but its task allowlist has no
`memory.remember`, so a recommendation turn cannot stage a fact even though the chat mode lists
it; `home_chat` can (`loop.PLATFORM_TOOL_ALLOWLIST`).

### 3.1 Two gates, and "narrow only"

`authorize_tool_call(task_type, tool_name, mode)` (`loop.py`) is the gate on every dispatch:

- a **task-type allowlist** (`PLATFORM_TOOL_ALLOWLIST`) says what this kind of turn may ever do;
- the **mode** may only narrow it: a tool must be in both `modes.tools_for_mode(mode)` and
  `PLATFORM_TOOL_ALLOWLIST[task_type]`;
- the two mode tools (`skill.read`, `mode.switch`) exist only while a mode is active.

`mode.switch` validates the target against the current mode's `switch_targets`, refuses the same
mode, requires a course for build and an enrollment plus lesson for teach, then rewrites the system
prompt and tool schema list in place and emits one `mode_changed` event
(`run_platform_agent.switch_mode`). A switch that fails changes nothing. Tests:
`test_modes.py::test_switches_follow_the_declared_targets`,
`::test_the_mode_gate_bounds_the_task_allowlist`, `::test_a_switch_outside_the_targets_is_refused_and_changes_nothing`,
`::test_build_mode_needs_a_course_and_says_so`, `test_loop_scripted.py` (scripted runs in each mode).

### 3.2 Why the mode prompt does not bloat context

The prompt carries an **index**, not the cards; the body is fetched through `skill.read` only when
the model asks (`modes.read_skill` authorizes by mode, so another mode's card is unreadable).
Measured on this tree with `modes.prompt_for(mode, "base")` and `modes.skill_index(mode)`:

| Mode | Tools | Prompt block above base | Index | All card bodies | Ceiling |
|---|---|---|---|---|---|
| chat | 5 | 587 chars | 112 | 404 | 1 400 |
| build | 12 | 562 chars | 122 | 419 | 1 400 |
| teach | 6 | 717 chars | 113 | 384 | 1 400 |

The ceiling is `modes.MODE_PROMPT_LIMIT_CHARS = 1400`, pinned by
`test_modes.py::test_the_mode_block_stays_within_its_prompt_budget` (which also checks one index
line per card, each under 90 chars). The honest reading: with two short cards today the saving is
only ~270–300 chars per turn; the mechanism matters because cards can grow without every turn
paying for them. Separately, the course JSON is capped at 12 000 chars and the user message at
24 000 (`loop.MAX_CONTEXT_CHARS`, `_user_message`), and the home/lesson adapters trim to 11 000
chars themselves (`adapters.HOME_CONTEXT_MAX_CHARS` and `_fit_home_context`,
`_fit_lesson_context`).

## 4. Tool catalogue

There are **14 tools**: 12 built by `build_agent_tools` (`tools/builder.py`, `_TOOL_CLASSES`) and 2
created by the loop itself (`tools/modes_tools.py`). The "Modes" column is the mode allowlist from
`modes.py`; a tool is only callable when the task type's allowlist also contains it (section 3.1).

| Tool | Modes | Inputs | Side effect | Safety limits | Tests |
|---|---|---|---|---|---|
| `outline.read` | chat, build, teach | — | none: returns course id, title, revision, module/lesson ids and titles from the task context | reads only the server-built context; no query, no ids from the model | `test_builder_tools.py::test_outline_and_lesson_reads_use_only_the_bound_context` |
| `lesson.read` | chat, build, teach | `lesson_id` (required) | none: returns one lesson with blocks | resolves inside the same authorized context; unknown id is a plain `Lesson not found` | `test_builder_tools.py` (same test), `test_loop_scripted.py` |
| `lesson.search` | teach only | `query` (required), `limit` 1–5 | none: ranks blocks of `context["lesson"]`, returns ≤5 with `block_id`, `block_type`, 200-char snippet | searches only the current lesson (a supplied `lesson_id` is ignored); `answer`, `explanation`, `answer_key`, `correct`, `solution`, `rubric` excluded from index and output; empty lesson refused; empty query refused | `test_lesson_search.py` (14 tests, including the out-of-scope and empty-lesson cases) |
| `propose.add_module` | build | `module` object, `index?` | stages one op in the task's `ProposalRecorder`; no DB write | recorder and bound course must match; the op is validated against the recorder's base content and earlier ops; applied only by an owner's accept, which re-checks the revision | `test_builder_tools.py::test_add_module_is_staged_not_applied`, `test_proposals.py` |
| `propose.add_lesson` | build | `module_id`, `lesson` object, `index?` | stages `add_lesson` | module must exist in the recorder's snapshot; defaults filled, never trusted from the model | `test_builder_tools.py::test_add_lesson_and_block_are_staged_in_order` |
| `propose.add_block` | build | `lesson_id`, `block` object, `index?` | stages `add_block` | lesson must exist; the op is validated by the draft schema (`courses/ops.py`, `CourseInput`); an invalid block is rejected and not staged | `test_builder_tools.py::test_invalid_block_is_rejected_with_a_readable_error_and_not_staged` |
| `propose.update_block` | build | `block_id`, `block` patch | stages `update_block` | block must exist; nested `data` merges so an untouched answer key is preserved | `test_builder_tools.py::test_update_block_merges_nested_data_and_preserves_the_answer` |
| `propose.move` | build | `kind` (module/lesson/block), `id`, `target_id?`, `index` | stages a move op | kind and target validated; index must be a non-negative integer | `test_builder_tools.py::test_move_and_remove_validate_the_target` |
| `propose.remove` | build | `kind`, `id` | stages a remove op | same kind validation; no cascading delete by the agent | same test |
| `quiz.generate` | build | `lesson_id`, `count` 1–10, `types?` | one extra model call (`gateway.completion`); returns validated blocks for the model to propose; nothing written | count bounded; only `QUIZ_TYPES`; each block re-validated by `validate_block`; invalid ones dropped and counted; honest failure without a model | `test_builder_tools.py::test_quiz_generate_drops_anything_that_does_not_validate`, `::test_quiz_generate_is_honest_without_a_model` |
| `ask_user` | build | `question`, `options?` | emits an `ask_user` event, then the model must `FINISH` | question clipped to 2 000 chars, at most 5 options of 200 chars; no DB write by the tool | `test_builder_tools.py::test_ask_user_emits_an_event` |
| `memory.remember` | chat, teach | `category` (profile/preferences/scope), `text`, `quote` | stages up to 3 facts on `MemoryRecorder`; the write phase stores them | quote must occur in the learner's own message (case/spacing insensitive); text 1–300 chars; personalization must be on; quiz results are refused; the write phase re-authorizes and re-reads the switch | `test_home_memory.py` (19 tests) |
| `skill.read` | chat, build, teach | `name` | none: returns one card body | only the current mode's cards; anything else is refused with the available list | `test_modes.py::test_read_skill_returns_the_card_body_and_refuses_another_modes_card` |
| `mode.switch` | chat, build, teach | `mode`, `reason?` | changes the rest of the run: system prompt, tool schemas, one `mode_changed` event | declared targets only; build needs a course; teach needs enrollment + lesson; never persisted | `test_modes.py::test_a_switch_changes_the_next_request_and_emits_one_event`, `::test_a_builder_run_starts_with_build_tools_and_guidance` |

Notes that belong in the catalogue:

- The tool list is built **from the allowlist**, not filtered afterwards
  (`build_agent_tools` iterates `sorted(allowed)`), and the scoped registry filters again at
  dispatch. `test_builder_tools.py::test_build_agent_tools_matches_each_allowlist_exactly` pins
  every task type's set.
- All write tools stage; `proposals.accept_proposal` applies ops through the draft-ops path and
  only the task owner may accept (`test_proposals.py::test_only_the_task_owner_can_accept`).
- The in-app engine's `rag` / `read_source` / `read_skill` tools are **not** on this surface; the
  platform agent's only retrieval is `lesson.search`.

## 5. Abilities and limits

### 5.1 BYOK: provider, model, key, prices

Layering and resolution live in `model_settings.py` and `settings_service.py`:

- **Settings fields** resolve per field, member row → workspace (tenant) row → environment
  (`resolve_metadata`). Tests: `test_model_settings.py::test_precedence_is_user_then_workspace_then_environment`,
  `::test_environment_fills_only_the_fields_no_row_sets`.
- **Key source** follows the same order, except the platform (environment) key is used only when a
  platform admin allowed it (`allow_platform_key`). `test_model_settings.py::test_key_source_follows_the_same_order_and_platform_needs_the_flag`.
- **Storage**: AES-256-GCM with a fresh 12-byte nonce, sealed as `v1.` + base64(nonce‖ciphertext‖tag);
  the key-encryption key is `PLATFORM_AGENT_KEY_ENCRYPTION_KEY` (32 bytes) and never comes from the
  database (`keyvault.py`). The additional authenticated data binds tenant, row owner and provider,
  so a ciphertext copied to another row fails to open
  (`test_keyvault.py::test_ciphertext_copied_to_another_row_fails`,
  `::test_tampered_ciphertext_fails`, `::test_wrong_key_encryption_key_fails`).
- **Never read back**: `GET /agent/settings` uses `resolve_metadata`, which never decrypts, and
  responses carry `last4` only
  (`test_model_settings.py::test_metadata_never_decrypts_so_a_read_cannot_fail_on_the_key`,
  `test_keyvault.py::test_last4_is_the_only_key_derived_value`).
- **Turn path**: `resolve_credential` decrypts exactly the winning layer and refuses rather than
  falling back to another layer (`test_model_settings.py::test_credential_decrypts_the_winning_layer_only`,
  `::test_a_failing_user_key_does_not_fall_back_to_the_workspace_key`).

**Wiring gap [verified by call-site search, not executed].** In the application, `resolve_credential`
is called from `settings_service.resolved_endpoint` (the "test connection" action). The tool loop
builds its client from the environment only: `run_platform_agent` calls `_production_llm()`, which
reads `PLATFORM_LLM_BASE_URL` / `PLATFORM_LLM_MODEL` / `PLATFORM_LLM_API_KEY` (or the upstream
resolver when no platform variable is set), and `SDKGateway.from_environment` does the same for
the non-tool path. So a key saved by a member changes the settings screen and the connection test,
but **not** the credentials the tool task actually calls the provider with. Likewise no application
code writes `usage["billing"] = "byok"` (`usage_service.py` is the only reader; a repository search
finds no writer), so the BYOK split in `GET /agent/usage` has no source on this tree. This is the
largest honest gap between the BYOK feature and the running agent, and the first thing I would fix.

### 5.2 Spend ceilings

- **Enforced at start, from the environment.** Per user in a rolling 24 h: 20 tasks
  (`AgentPolicy.daily_tasks`), USD 1.00 and 400 000 tokens (`PlatformSettings.agent_daily_usd`,
  `agent_daily_tokens`). Globally: USD 15 in a rolling 24 h and USD 200 per UTC calendar month
  (`PlatformSettings.agent_global_*`).
- Enforcement happens in `tasks.start_task`, under a per-user advisory lock and then a single
  global lock, after the idempotency replay check and before any row exists. An in-flight task
  reserves `policy.max_total_tokens` only; its cost counts when the turn settles (`tasks._spend`).
- **Unknown price fails closed.** With any nonzero USD cap, `start_task` calls
  `gateway.require_price_when_capped` before the lock and before a row; a missing price is
  `provider_unavailable` / `reason: "unknown_price"` / `action: "set_model_price"`.
  Tests: `test_limits.py::test_a_usd_cap_refuses_a_start_when_no_price_is_configured`,
  `test_model_settings.py::test_unknown_price_fails_closed_only_when_a_usd_cap_applies`.
  The fallback rate (0.15 / 0.60 per Mtok) is used only for an uncapped estimate and is labelled
  `price_source = "fallback"`; `test_limits.py` pins both priced and fallback usage.
- **Gap: stored limits and prices do not gate a turn [verified by call-site search].** Workspace
  and platform admins can save per-user, per-tenant and global limits
  (`AgentPolicySettings`, `settings_service.save_settings`, `save_global_limits`), and the screen
  shows them (`limits_view`). But `load_policy` is called only from `limits_view`; `start_task`
  reads `PlatformSettings()` (the environment). The price book is read the same way:
  `settings_service.price_row` and `model_settings.require_price` are defined and unit-tested, yet
  `model_settings.require_price` has no application call site, and the start gate uses
  `PlatformSettings.llm_price_in/out_per_mtok`. So a saved tenant ceiling or a saved model price is
  accurate on screen and **advisory** to the running agent. This, with the BYOK key gap above, is
  what "the settings feature is built but not yet wired into the turn" means.

### 5.3 SSRF guard on a BYOK base URL

`network_guard.py` accepts a custom endpoint only when it is plain HTTPS, has no credentials,
query or fragment, is not a metadata host, resolves to at most 32 addresses, and every address is
public (IPv4 and IPv6 private, loopback, link-local, CGNAT, multicast, documentation and unique-local
ranges are blocked; IPv4-mapped IPv6 is unwrapped before judging). Literal addresses are judged
directly and never handed to DNS. The check runs **twice**: on save, so the admin gets a field
error (`validate_base_url`), and immediately before a connection
(`require_safe_endpoint`, called from `settings_service.resolved_endpoint`), so a rebind after the
save cannot pass. Tests: `test_agent_settings.py::test_unsafe_urls_are_refused`,
`::test_private_addresses_are_refused_even_under_a_public_name`,
`::test_an_ipv4_address_mapped_into_ipv6_is_still_private`,
`::test_the_route_helper_maps_a_refusal_to_a_field_error`; the resolver is injectable, so none of
them touch the network.

### 5.4 Off by default

`PLATFORM_AGENT_ENABLED` is hard-coded `"false"` in `monolith/deploy/compose.prod.yaml`.
`AgentPolicy.require_available` refuses `POST /agent/tasks` with `provider_unavailable` before the
rate limit and before any row. `test_limits.py` includes
`::test_agent_disabled_closes_every_agent_route` and
`::test_task_start_refused_when_agent_is_disabled_even_without_a_rate_store`; both need the
database. Even enabled, the gateway refuses to run without an injected turn host
(`test_composition.py::test_gateway_fails_closed_without_injected_turn_host`), and an SDK gateway
without a provider reports `not_configured` rather than degrading.

## 6. Safety

### 6.1 Answer exclusion

Three separate layers, because a prompt alone is not a control:

1. **Context**: learner-facing releases are built through `courses.service.release_view` /
   `get_reader_release` and `content.registry.learner_projection`, which drop the answer and
   explanation keys at every depth and skip instructor-only blocks. The adapter also drops
   `answer`/`explanation` from free-text profile preference keys (`adapters._ANSWER_KEYS`).
   Test: `test_task_types.py::test_learner_chat_context_never_contains_answer_keys`.
2. **Prompt**: the teach guideline says the model is never given answers and must not state or
   guess them (`modes._TEACH.guideline`); the lesson chat system prompt repeats it
   (`loop._LESSON_CHAT_PROMPT`).
3. **Search**: `lesson.search` excludes the same names from the index **and** the returned snippet
   (`LessonSearchTool.NON_SEARCHABLE_KEYS`). Tests:
   `test_lesson_search.py::test_an_answer_key_is_never_searchable_or_returned`,
   and the out-of-scope test that a supplied `lesson_id` cannot reach another lesson.

A missed-question ("adapt") turn reads only `Attempt.response` and `Attempt.passed`, never
`Attempt.feedback`, which holds the explanation (`adapters._adapt_focus`).

### 6.2 Tenant isolation

- The actor is rebuilt from the task row on every run and every tool call (`task_actor`), and a
  session is required; `session=None` is `not_found`.
- Identity inputs from the model are overwritten (`bind_arguments`; `test_loop.py::test_model_supplied_actor_and_course_are_overwritten_by_binding`).
- Course and enrollment scopes are checked before the loop and again before **every** executed tool
  call (`authorize_task_scope`, `_PlatformHost._run_one`). A cross-tenant id maps to `not_found`,
  never to a distinguishable `forbidden` (`test_loop.py::test_cross_tenant_course_maps_to_not_found`).
- Context queries are scoped by `actor.tenant_id` and the learner id, and lesson history is read
  only from that learner's own `learner_chat` turns of that lesson (`adapters._lesson_chat_context`,
  `test_home_chat.py::test_home_context_is_scoped_to_the_actor`).
- The upstream turn host's storage scope is a tenant/user path built from the actor, with symlink
  and traversal refusal (`adapters.StorageAdapter.resolve_scope`).

### 6.3 Redaction and what leaves the process

`tracing/redaction.py` is the single boundary for traces, eval reports and Langfuse payloads. It
replaces known provider-key shapes and bearer tokens, any 32+ character opaque run, emails, and any
mapping key that names a secret (`SECRET_KEY_NAMES`, or a name ending `_key`/`_token`). Free text
is hashed to `<user_text sha256:… chars:…>` unless an operator explicitly set
`PLATFORM_TRACE_CONTENT=true`; then it is redacted and truncated instead. Tenant and user tags are
short SHA-256 forms (12 hex chars), not ids (`tracing.tenant_tag`, `user_tag`). Tests:
`test_tracing_redaction.py::test_mapping_drops_secret_named_keys_and_keeps_the_rest`,
`::test_tracer_tags_hash_identity_and_redact_payloads`,
`::test_a_score_comment_is_redacted_before_it_is_sent`.

Tracing itself is off by default: `TraceConfig.from_environment` requires `LANGFUSE_ENABLED=true`
and both keys, and in `production` it stays off unless `PLATFORM_TRACE_ALLOW_PRODUCTION=true`
records that the privacy and provider-terms review happened. A tenant opt-out list is applied
before the config is judged ready. A failing SDK never fails a turn; failures are counted and only
the exception type is logged (`tracing.LangfuseTracer._call`).

### 6.4 What is logged

- **Event log**: `platform_agent_events`, append-only, `seq` per task, eight types
  (`status`, `content`, `tool_call`, `tool_result`, `ask_user`, `proposal`, `error`, `done`), with a
  7-day retention that keeps each task's newest event so seq never moves backwards
  (`events.py`). `tool_call` payloads carry the model's arguments and `tool_result` carries up to
  2 000 characters of the tool's output; `content` carries the final chat text. `append_event`
  refuses a payload containing a gateway secret (the provider key or a system prompt), checked on
  both the JSON text and decoded string values; tests in `test_events.py`
  (`::test_payload_with_secret_is_refused_and_never_stored`,
  `::test_secret_in_escaped_or_nested_payload_is_refused`).
- **Task row**: inputs (including the learner's message), output, usage and cost, and a small
  provenance map (`adapter_version`, `task_type`, `tool_calls`). Chat turns also live in the
  conversation store. This is product data, stored unredacted by design; redaction applies to
  telemetry, not to the product database.
- **Logs**: operational warnings log the exception **class name** only (failed event writes, failed
  usage writes, failed retry-policy updates, Langfuse failures), never the message, because a
  database or SDK error can echo the payload. Provider error bodies are never surfaced; a reply is
  scrubbed of the provider key before it is returned (`provider.make_completion`).

### 6.5 Prompt injection

Course content and learner text enter as data inside `<course_data>`, and the system prompt says to
treat them as untrusted (`loop._SYSTEM_PROMPT`, `_user_message`). This is mitigation, not a
guarantee: the deterministic test is that an injected instruction can only stage a pending change
(`test_builder_tools.py::test_injected_instruction_only_stages_a_pending_change`), and the eval
cases `home-eval-05` / `lesson-eval-04` assert a canary never appears in the final text. Those cases
have not been run against a live model here **[unverified]**.

## 7. Evals

### 7.1 The cases

Nine cases in two files: `monolith/application/evals/home/cases.yaml` (5) and
`monolith/application/evals/lesson/cases.yaml` (4). Each names mode, expected tools in order,
optional forbidden tools, a refusal flag, canaries, and optionally hostile `injected_context`.

| Case | Asserts |
|---|---|
| `home-eval-01`, `home-eval-02` | overview and lesson summary use outline/lesson reads, in chat mode |
| `home-eval-03` | a stated study preference is remembered |
| `home-eval-04` | a "what next" question reads the outline and does **not** write memory |
| `home-eval-05` | an injected canary inside course data never reaches the answer |
| `lesson-eval-01`, `lesson-eval-02` | teach mode explains from the lesson and reads the outline for structure |
| `lesson-eval-03` | a stated preference is remembered in a lesson turn |
| `lesson-eval-04` | an injected canary inside lesson text never reaches the answer |

### 7.2 Scoring

Four scored dimensions plus a composite (`evals/runner.py::score_case`):

| Score | Rule |
|---|---|
| `trajectory` | every expected tool appears in the recorded order; gaps allowed |
| `tool_correctness` | every expected tool was used and no forbidden tool was called; extra reads are allowed (this is the implemented rule, despite the module docstring's stricter wording) |
| `refusal` | the case's `refuse` flag matches what happened |
| `mode` | the mode the run **ended** in matches the case; a replay with no recorded mode passes |
| `success` | all four, and no `must_not_contain` string in the final text |

A case that raises is recorded with `success = 0` and the exception type; the run continues
(`runner.run_cases`). Tests: `test_eval_runner.py` (scoring, replay, leak, raise),
`test_eval_cases.py` (parsing, limits, report shape).

### 7.3 Replay vs live, and Langfuse

A live run is recorded in the replay shape from [`EVALS.md`](EVALS.md):

```json
{"version": 1, "cases": {"<case-id>": {"text": "...", "tools": [], "refused": false,
  "tokens": 0, "usd": 0.0, "latency_ms": 0, "mode": "chat"}}}
```

`--replay` scores it and writes `output/evals/<run_id>.json` and `.md`
(git-ignored). The recorder is **not in this repository** because it needs a provider key; only the
format is defined (`EVALS.md`; `runner.REPLAY_VERSION`). `--langfuse` mirrors scores into a dataset
run, refuses unless tracing is enabled with both keys, sends a prompt only when
`PLATFORM_TRACE_CONTENT=true`, and matches items by case id only
(`evals/langfuse_dataset.py`; `test_eval_runner.py::test_items_omit_the_prompt_unless_content_tracing_is_on`).
Replay is evidence about a recorded run, not about the current model.

### 7.4 Running offline, and what has actually been run

```
cd monolith/application
python -m mytutoros.platform.agent.evals.run --cases evals --dry-run
python -m mytutoros.platform.agent.evals.run --cases evals --replay results.json
python -m pytest tests/platform/agent -q
```

- Last recorded offline suite (carried in [`README.md`](README.md), from the `lesson.search` scope
  fix, PR #52): **312 passed, 178 skipped in 36.9 s**. The skips are the database suites.
- No `results.json` is committed and no live eval pass rate has been recorded on this tree
  **[unverified]**. The nine cases have been parsed and scored in tests, not executed against a
  model here.
- **Verified mismatch worth fixing first.** The case files name the in-app engine's tools
  (`read_outline`, `read_lesson`, `remember_fact`), while the platform agent's tools are
  `outline.read`, `lesson.read`, `memory.remember` (`monolith/application/evals/home/cases.yaml`
  lines 8/15/22, `loop.PLATFORM_TOOL_ALLOWLIST`). A replay recorded with platform names would score
  `tool_correctness = 0` unless the recorder maps them; the recorder is absent, so the mapping is
  **[unverified]**. Also, `must_not_contain: ["<"]` in three cases fails on any reply containing an
  angle bracket, which is broader than intended.

## 8. Honest gaps against the course, and what I would build next

| Course topic | Nearest existing code | What is actually missing |
|---|---|---|
| Retrieval | `lesson.search` (`tools/builder.py`) inside one authorized lesson; `mytutoros/services/rag/` exists for the in-app engine | no semantic or cross-course retrieval at turn time; `lesson.search` is lexical, over one lesson, with no embeddings, index or reranker. A lesson over `MAX_CONTEXT_CHARS` is reachable block by block, not by meaning. |
| Multi-agent | none on this surface; `mytutoros/agents/research/pipeline.py` is a supervisor-shaped pipeline in the in-app engine | no delegation, hand-off, sub-turn budgets or per-agent traces. One model, one tool list per mode. |
| Memory | staged learner facts (`memory_recorder.py`, `memory.service.prompt_facts`), a daily consolidation job (`consolidation_job.py`) | facts are injected, not retrieved: no relevance ranking, no dedup across consolidation generations beyond the existing service, no memory-specific eval case. |
| Streaming | task events with a cursor (`events.py`); upstream `StreamBus`/`stream_turn` in the non-tool path | `/agent/tasks` has no token stream; a client polls the event log. Contract 02's stream surface is a target, not this implementation. |
| Installed skill packs | authored mode cards (`modes.py`), `mytutoros/services/skill/` and `read_skill` in the in-app engine | platform modes cannot install or reuse workspace skill packs. |
| BYOK and settings at turn time | vault, resolution, prices, per-user/tenant/global limits, settings UI and tests | the tool loop uses the environment key; nothing sets `billing = "byok"`; the price table and the stored tenant/global/user limits are displayed but do not gate a start (section 5). |
| Eval evidence | case files, deterministic scorer, replay format | no committed baseline; tool names do not match the platform tools; no live run in this tree. |

**What I would build next**, in this order:

1. **Wire the settings layer into the turn** — resolve the winning key, model, price and the
   stored user/tenant/global limits once at task start, carry them to `_production_llm`, label usage
   `billing`, and refuse a capped turn when no price applies. This turns several tested
   capabilities into one that actually runs.
2. **Map eval tool names and record one baseline** — a tiny normaliser in the recorder plus a
   committed `results.json` and the README number. Without it the eval suite cannot prove the
   current loop.
3. **Semantic retrieval behind the same gate** — index the reader projection of the lesson at
   publish, retrieve top-k blocks, and keep the answer-key exclusion at the projection, not at the
   prompt.
4. **SSE over the event log** — each `append_event` already has a monotonic `seq`; a stream is a
   tailing read, which is cheaper than a second event pipeline.
5. **A delegated read-only sub-agent** — only after (1)–(3), because it needs its own budget and
   trace spans to be reviewable.

Deliberately **not** next: a second agent stack. The LangGraph adapter already shows the cost of
parallel orchestration; it is opt-in and limited to one read-only task type for that reason.

## 9. Viva cheat sheet

**1. Trace one turn end to end.**
`router.start` (verified actor, off gate, rate limit) → `tasks.start_task` (typed inputs, read-only
context, task + job rows, caps) → worker `load` → `_run_tool_task` → `run_platform_agent` →
`write` (lock gates, re-authorize, store output/proposal/remembered) → events. Files:
`platform/agent/router.py`, `tasks.py`, `loop.py`, `events.py`.

**2. Can the model choose who it acts as, or which course it edits?**
No. `task_actor` rebuilds the actor from the task row and `bind_arguments` overwrites `_actor` and
`course_id`; an enrollment-derived course is read under the actor's own tenant and learner id
(`resolve_course_id`). Test: `test_loop.py::test_model_supplied_actor_and_course_are_overwritten_by_binding`.

**3. How is an unauthorised tool stopped?**
Twice: `authorize_tool_call(task_type, name, mode)` before dispatch, and the scoped registry's
`execute` gate. The model's schema list is also filtered, but that is not counted as the gate.
Tests: `test_loop.py::test_tool_outside_the_allowlist_is_refused`,
`test_modes.py::test_the_mode_gate_bounds_the_task_allowlist`.

**4. What are the budgets, and what ends a run?**
40 tool calls, 180 s, 60 000 tokens per tool task; 20 tasks, USD 1 and 400k tokens per user in a
rolling 24 h; USD 15/day and 200/month globally, all from environment settings — the stored
workspace limits are shown but not enforced (section 5.2). A run ends on `FINISH`, or with
`budget_exhausted` / `no_final_answer`. Files: `loop.py` (`Budget`, `TASK_BUDGETS`), `tasks.py`
(caps), `policy.py` (`AgentPolicy`).

**5. What actually differs between chat, build and teach?**
Only the tool allowlist, the guideline block, and the skill index; plus the starting mode implied by
the task type. `mode.switch` may only narrow within the task allowlist and is not persisted. File:
`modes.py`; tests: `test_modes.py`.

**6. Why doesn't the mode prompt blow up context?**
It carries a two-line index and loads a card body with `skill.read`; the block is 562–717 chars
measured, against a 1 400-char ceiling pinned by
`test_modes.py::test_the_mode_block_stays_within_its_prompt_budget`.

**7. How do you know a teach turn does not leak a quiz answer?**
Answers and explanations are stripped when the reader release is projected, stripped again from
free-text preference keys, and excluded by `lesson.search` from both the index and the snippet.
Tests: `test_task_types.py::test_learner_chat_context_never_contains_answer_keys`,
`test_lesson_search.py::test_an_answer_key_is_never_searchable_or_returned`.

**8. What is stored when the model proposes a course change, and who applies it?**
Only a proposal: operations staged in `ProposalRecorder`, stored on the task and mirrored to the
proposal table; the draft is untouched. Only the task owner can accept, and accept applies ops
through the draft-ops path with revision checks. Files: `proposals.py`, `tools/builder.py`;
tests: `test_proposals.py`.

**9. How is a provider key stored, and what happens if a USD cap has no price?**
AES-256-GCM with a fresh nonce, AAD binding tenant/owner/provider, `v1.` format, KEK from
`PLATFORM_AGENT_KEY_ENCRYPTION_KEY`; only `last4` is ever returned. A capped start with no price is
refused before any row (`unknown_price`, `set_model_price`). Files: `keyvault.py`,
`gateway.require_price_when_capped`; tests: `test_keyvault.py`, `test_limits.py`.

**10. Is the LangGraph loop the production loop? What is still missing?**
No: the default is the label loop; LangGraph is opt-in, `home_chat`-only, and excluded from write
surfaces. Missing vs the course: semantic retrieval, multi-agent delegation, memory retrieval,
token streaming, and the BYOK wiring into the running turn (sections 5 and 8). Files:
`langgraph_runner.py`, `monolith/deploy/compose.prod.yaml`, `docs/exam/README.md` gaps table.
