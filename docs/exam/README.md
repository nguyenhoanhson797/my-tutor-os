# Exam

What this folder is for: one place a reader can start, see which part of the agent a topic lives
in, and run the evidence themselves. The suite is small by design. A number in a report here should
be reproducible on another machine from the commands below.

The exam covers the **platform agent** in `monolith/application/mytutoros/platform/agent/`. That is
the loop behind `/api/v1/agent/tasks`, not the in-app assistant engine in `mytutoros/agents/`.

- [`EVALS.md`](EVALS.md) - the case format, the scores, the replay file and the Langfuse mirror.

## The sessions, and where each one lives

| Session | What it covers | Code | Tests |
|---|---|---|---|
| Agent loop | one labelled, tool-calling loop; budgets; binding identity from the task row, never from the model | `mytutoros/runtime/agentic/loop.py`, `platform/agent/loop.py`, `platform/agent/policy.py` | `tests/platform/agent/test_loop.py`, `test_loop_scripted.py`, `test_policy.py`, `test_task_types.py` |
| Tools | allowlisted tools per task type; proposals staged, never written | `platform/agent/tools/builder.py`, `platform/agent/proposals.py`, `core/tool_protocol.py` | `test_builder_tools.py`, `test_proposals.py`, `test_proposal_http.py` |
| Memory and skills | what a learner states can be remembered; per-mode skill cards load on demand through `skill.read` | `platform/agent/memory_recorder.py`, `platform/agent/modes.py`, `platform/agent/tools/modes_tools.py` | `test_home_memory.py`, `test_modes.py` |
| Evals | declarative cases, deterministic scoring, replay, optional Langfuse dataset run | `platform/agent/evals/` | `test_eval_cases.py`, `test_eval_runner.py`, `test_tracing_redaction.py` |
| Modes | chat / build / teach, per-mode tools, guideline and skill index, `mode.switch` for the rest of a run | `platform/agent/modes.py`, `platform/agent/tools/modes_tools.py`, `platform/agent/loop.py` | `test_modes.py`, `test_loop_scripted.py` |
| BYOK and settings | provider key vault, scopes, resolution, prices, partial settings writes, SSRF guard on the probe | `platform/agent/keyvault.py`, `settings_service.py`, `settings_router.py`, `model_settings.py`, `network_guard.py` | `test_keyvault.py`, `test_agent_settings.py`, `test_model_settings.py`, `test_settings_probe.py`; `test_settings_http.py` with a database |
| Safety | off gate on every route, spend ceilings, redaction boundary, append-only audit | `platform/agent/router.py`, `tasks.py`, `gateway.py`, `call_guard.py`, `tracing/` | `test_limits.py`, `test_route_auth_sweep.py` (in `tests/platform/security/`; both need Postgres), `test_tracing_redaction.py` |

Contracts for the same ground: `docs/contracts/02-agent-api.md` (loop, threads, tools),
`docs/contracts/04-agent-settings-byok.md` (settings, keys, limits). Operations:
`docs/operations/AGENT_ENABLEMENT.md` (launch gate, spend) and `docs/operations/CLOUD_MVP_RUNBOOK.md`.

## Running the evals offline

No provider key, no database, no network. From `monolith/application`:

```
python -m mytutoros.platform.agent.evals.run --cases evals --dry-run
python -m mytutoros.platform.agent.evals.run --cases evals --replay results.json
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

The offline run on this tree: **298 passed, 178 skipped in 20.6s**. The skips are the database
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
