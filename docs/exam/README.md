# Exam

What this folder is for: one place a reader can start, see which part of the agent a topic lives
in, and run the evidence themselves. The suite is small by design. A number in a report here should
be reproducible on another machine from the commands below.

The exam covers the **platform agent** in `monolith/application/mytutoros/platform/agent/`. That is
the loop behind `/api/v1/agent/tasks`, not the in-app assistant engine in `mytutoros/agents/`.

- [`EVALS.md`](EVALS.md) - the case format, the scores, the replay file and the Langfuse mirror.
- [`REPORT.md`](REPORT.md) - the full course report: architecture, loop, modes, every tool, safety,
  evals and the honest gaps. It links back here for the per-topic code map and the commands.

## The sessions, and where each one lives

| Session | What it covers | Code | Tests |
|---|---|---|---|
| Agent loop | three engines behind one host gate (deepagents default, the label loop fallback, LangGraph opt-in); budgets; binding identity from the task row, never from the model | `mytutoros/runtime/agentic/loop.py`, `platform/agent/loop.py`, `platform/agent/deepagents_runner.py`, `platform/agent/langgraph_runner.py`, `platform/agent/run_limits.py` | `tests/platform/agent/test_loop.py`, `test_loop_scripted.py`, `test_deepagents_runner.py`, `test_langgraph_runner.py`, `test_run_limits.py` |
| Tools | allowlisted tools per task type (course, path, learner and navigation tools); proposals staged, never written | `platform/agent/tools/`, `platform/agent/proposals.py`, `core/tool_protocol.py` | `test_builder_tools.py`, `test_proposals.py`, `test_proposal_http.py`, `test_path_and_metadata_proposals.py`, `test_learner_tools.py`, `test_learner_tools_db.py` |
| Memory and skills | what a learner states can be remembered; per-mode skill cards load on demand through `skill.read` | `platform/agent/memory_recorder.py`, `platform/agent/modes.py`, `platform/agent/tools/modes_tools.py` | `test_home_memory.py`, `test_modes.py` |
| Retrieval | in-lesson search for teach mode: `lesson.search` returns matching blocks with ids and bounded snippets from the lesson the task already authorized; no cross-course index | `platform/agent/tools/builder.py` (`LessonSearchTool`), `platform/agent/modes.py` | `test_lesson_search.py`, `test_modes.py` |
| Multi-agent | **default engine**: with no `PLATFORM_AGENT_ENGINE` (or `=deepagents`) the platform agent runs on the `deepagents` harness (planning via `write_todos`, a `task` tool, and two read-only sub-agents: `lesson-critic` and `researcher`). The label loop is the explicit fallback, and an unavailable deepagents falls back to it with a recorded reason. Filesystem and shell tools are excluded, the general-purpose sub-agent is disabled, and sub-agent tool calls spend the parent run's budget through the same host gate. Course build uses four sub-agents per lesson | `platform/agent/deepagents_runner.py`, `platform/agent/course_build.py`; `mytutoros/agents/research/pipeline.py` is the supervisor-shaped pipeline in the in-app engine | `tests/platform/agent/test_deepagents_runner.py` (offline, scripted model: allowlist, actor binding, budget, no filesystem tools, sub-agent tool scope, modes), `test_course_build.py`, `test_learner_profile.py`; every engine is traced when tracing is on |
| Evals | 13 declarative cases, deterministic scoring, replay, optional Langfuse dataset run, plus online scores on every live run | `platform/agent/evals/`, `evals/` | `test_eval_cases.py`, `test_eval_runner.py`, `test_eval_mode_identity.py`, `test_tracing_redaction.py` |
| Modes | chat / build / teach, per-mode tools, guideline and skill index, `mode.switch` for the rest of a run | `platform/agent/modes.py`, `platform/agent/tools/modes_tools.py`, `platform/agent/loop.py` | `test_modes.py`, `test_loop_scripted.py` |
| BYOK and settings | provider key vault, scopes, resolution, prices, partial settings writes, SSRF guard on the probe | `platform/agent/keyvault.py`, `settings_service.py`, `settings_router.py`, `model_settings.py`, `network_guard.py` | `test_keyvault.py`, `test_agent_settings.py`, `test_model_settings.py`, `test_settings_probe.py`; `test_settings_http.py` with a database |
| Safety | off gate on every route, spend ceilings, redaction boundary, append-only audit | `platform/agent/router.py`, `tasks.py`, `gateway.py`, `call_guard.py`, `tracing/` | `test_limits.py`, `test_route_auth_sweep.py` (in `tests/platform/security/`; both need Postgres), `test_tracing_redaction.py` |

Contracts for the same ground: `docs/contracts/02-agent-api.md` (loop, threads, tools),
`docs/contracts/04-agent-settings-byok.md` (settings, keys, limits). Operations:
`docs/operations/AGENT_ENABLEMENT.md` (launch gate, spend) and `docs/operations/CLOUD_MVP_RUNBOOK.md`.

## Not implemented yet, on purpose or not

Being explicit here is part of the exam: a reader should not infer a capability from a contract that
describes the target architecture.

| Course topic | Closest thing in this repository | What is absent on the platform agent |
|---|---|---|
| Retrieval | `mytutoros/services/rag/` (hybrid retriever, query rewrite, index versioning) and the built-in `rag`/`read_source` tools, all for the in-app engine; the platform agent now has `lesson.search` for the one current lesson | no cross-course or workspace index on `/agent/tasks`; a lesson longer than `MAX_CONTEXT_CHARS` is reachable through `lesson.search` block by block, not by semantic search |
| Multi-agent | `mytutoros/agents/research/pipeline.py`, a supervisor-shaped research pipeline in the in-app engine; on the platform agent, deepagents is the default engine with two read-only sub-agents, and course build runs four sub-agents per lesson | the label-loop fallback has no sub-agents or hand-off; chat/teach sub-agents are read-only and share the parent's budget; there is no hand-off between task types |
| Installed skill packs | `mytutoros/services/skill/` and the `read_skill` tool of the in-app engine | platform modes use authored skill cards (`modes.py`), not workspace-installed skills |
| Streaming SSE runs | `GET /agent/tasks/{id}/events` (cursor) and `GET /agent/tasks/{id}/stream` (SSE tail of the event log, 4 streams per user per process, 600 s cap) | deltas are batched by the narrator, not provider token-by-token, and the stream budget is per process, not cluster-wide |

## What is deliberately off

- **The agent itself.** `PLATFORM_AGENT_ENABLED` is hard-coded `"false"` in
  `monolith/deploy/compose.prod.yaml`; `POST /agent/tasks` answers `503 provider_unavailable` and
  the whole surface is swept by `test_limits.py`'s off-gate test. Enabling it is a reviewed compose
  change plus the gates in `AGENT_ENABLEMENT.md`.
- **Tracing and datasets.** Langfuse stays off unless `LANGFUSE_ENABLED=true` with both keys, and in
  production it stays off even then unless `PLATFORM_TRACE_ALLOW_PRODUCTION=true` records that the
  privacy and provider-terms review was done. The eval runner works without any of it.
- **Unpriced turns.** Under a USD cap, a model with no price is refused before the task row exists
  (`unknown_price`, `action = set_model_price`); the built-in fallback rate is display/estimate only.

## Running the evals offline

No provider key, no database, no network. From `monolith/application`:

```
python -m mytutoros.platform.agent.evals.run --cases evals --cases mytutoros/platform/agent/evals/cases --dry-run
python -m mytutoros.platform.agent.evals.run --cases evals --cases mytutoros/platform/agent/evals/cases --replay results.json
```

`--dry-run` validates every case and lists it; `--replay` scores a recorded run and writes
`output/evals/<run_id>.json` and `.md` (git-ignored). The replay file is `{version: 1, cases: {...}}`;
its exact shape is in [`EVALS.md`](EVALS.md). Add `--langfuse` to mirror the scores, which needs
`LANGFUSE_ENABLED=true` and both keys, and does nothing without them.

## Running the rest of the evidence

```
cd monolith/application
python -m pytest tests/platform/agent -q                 # unit-level, no database
python -m pytest tests/platform/agent -q -k "not http"   # same, named explicitly
```

The offline run on this tree: **595 passed, 237 skipped**. The skips are the database
cases; a skip is not a pass.

The database-backed suites (`test_limits.py`, `test_settings_http.py`,
`test_agent_migrations.py`, `test_route_auth_sweep.py`) need `PLATFORM_TEST_DATABASE_URL` pointing
at a disposable PostgreSQL and are not run in the offline path above. They are the ones that prove
the migrations, the ceilings under contention and the routes' authentication order; a review that
skips them should say so rather than call the suite green.

## What this folder does not claim

- A replay is evidence about a recorded run, not about the current model. Re-record before
  quoting a pass rate.
- The offline suite does no network I/O, so it cannot catch a provider-side change.
- The agent is off at launch (`PLATFORM_AGENT_ENABLED=false`); nothing here enables it.
