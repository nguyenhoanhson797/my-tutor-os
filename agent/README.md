# The agent: MyTutorOS platform agent

This folder is the entry point for the agent. It holds the map, not a copy of the code: the
code stays where the monolith builds and tests it.

- [`MANIFEST.md`](MANIFEST.md): every agent-related backend path, grouped, one line each. Generated
  from git by `tools/manifest.py`; a test fails when it drifts.
- `tools/export.py`: builds the self-contained exam export outside the repo (see below).
- `tests/test_manifest.py`: the drift and secret-refusal guards.

The chat and builder UI lives in `monolith/application/web` and is not part of this folder or the export.

## What the agent is

A tutor and course builder inside the product. A signed-in person talks to it in one of three
modes: `chat` (talk about a course they can read), `build` (change a course, always by staging a
proposal that a person accepts), and `teach` (tutor one learner inside one lesson). Each run is a
task in PostgreSQL with an append-only event log that the web app reads through Server-Sent Events.
Course changes are staged as draft operations and validated before they apply.

## Architecture

```mermaid
flowchart LR
  UI["Web app (monolith/application/web)"] -- "POST /api/v1/agent/tasks, GET .../stream (SSE)" --> ROUTER
  subgraph API["API process: mytutoros.app.platform_agent"]
    ROUTER["router.py, settings_router.py"] --> POLICY["policy.py: AgentPolicy, rate and spend gates"]
    POLICY --> TASKS["tasks.py: enqueue, lease, write gates"]
  end
  TASKS --> DB[("PostgreSQL: agent tables, event log, draft proposals")]
  subgraph WORKER["Worker process: mytutoros.platform.worker"]
    DISPATCH["tasks.py: run one task"] --> ENGINE{"PLATFORM_AGENT_ENGINE"}
    ENGINE -- "deepagents (default)" --> DA["deepagents_runner.py"]
    ENGINE -- "loop or tool_loop" --> LOOP["loop.py on runtime/agentic"]
    ENGINE -- "langgraph (opt-in, read-only)" --> LG["langgraph_runner.py"]
    DA --> TOOLS["tools/: allowlist per mode"]
    LOOP --> TOOLS
    DA --> COURSE["course_build.py: one job, a deepagents run per lesson"]
  end
  DISPATCH --> DB
  TOOLS --> DOMAIN["platform services: courses, learning, memory"]
  TOOLS -- "stage only" --> DB
  DISPATCH --> LLM[("OpenAI-compatible provider, BYOK key from keyvault")]
  DISPATCH --> TRACE["tracing/: one trace per run, Langfuse, redaction"]
  DISPATCH --> LIMITS["run_limits.py, usage_service.py: spend and token ceilings"]
  EVALS["evals/ and monolith/application/evals: cases, runner, report"] --> DISPATCH
```

Where each piece sits is in [`MANIFEST.md`](MANIFEST.md). The core is
`monolith/application/mytutoros/platform/agent/`; the shared loop it reuses is
`monolith/application/mytutoros/runtime/agentic/` and `core/tool_protocol.py`.

## How to run it

```powershell
pwsh monolith/runtime/mtos.ps1 start     # Docker deps, migrations, API, worker, web; opens the browser
pwsh monolith/runtime/mtos.ps1 status    # read-only: ports and missing platform.env names
pwsh monolith/runtime/mtos.ps1 restart   # after backend changes: reloads only the API and worker
pwsh monolith/runtime/mtos.ps1 stop
```

- The agent is off unless `PLATFORM_AGENT_ENABLED=true`; `mtos` sets it for the local stack
  (`monolith/deploy/compose.agent.local.yaml`).
- The provider key is saved in the app under Settings, AI agent. It is never written to
  `platform.env`, and nothing here prints key values.
- Do not start the API, worker or web by hand: the worker needs the agent gateway and the web
  needs `--webpack`. `mtos` does both.
- Engine choice: `PLATFORM_AGENT_ENGINE` (`deepagents` when unset; `loop` or `tool_loop` for the
  label loop; `langgraph` for the read-only adapter).

Checks that need no provider:

```powershell
python -m pytest agent/tests -q                       # manifest drift, listed paths, export refusal
python agent/tools/manifest.py                         # print the manifest (--write to update it)
python agent/tools/export.py --deck <path-to-deck>     # exam export, outside the repo
```

## Syllabus map: Agent Engineering, sessions 01 to 10

The course is in the LangLLM repository (`LangLLM/README.md`). Each row says what the platform
agent does for that session and where it lives. Gaps are marked, not hidden.

| Session | What the platform agent shows | Where (see MANIFEST.md) |
|---|---|---|
| 01 Harness | Agent = model + harness: the gateway, the task runner, the mode and the tool loop. | `platform/agent/gateway.py`, `tasks.py`, `loop.py`, `modes.py` |
| 02 Loop with LangGraph | The Thought, Action, Observation loop: the default engine is deepagents (built on LangGraph), the label loop is our own loop, and LangGraph is also an opt-in, read-only adapter. Resume and streaming come from the event log and its cursor. | `deepagents_runner.py`, `loop.py`, `langgraph_runner.py`, `events.py`, `run_limits.py` |
| 03 Tools and MCP | Tools are Python functions, allowlisted per mode and task type, with provider-safe names. No MCP server or client. | `tools/`, `tool_names.py`, `policy.py` |
| 04 Context and memory | The learner profile block goes into every run; skill cards load on demand (`skill.read`); the home chat stages facts for memory; prompt-cache breakpoints; context limits. | `learner_profile.py`, `memory_recorder.py`, `modes.py`, `prompt_cache.py`, `consolidation_job.py` |
| 05 Retrieval | Keyword search over course and lesson blocks. No embeddings and no vector index. | `tools/builder.py`, `tasks.py` (`_course_search`) |
| 06 Multi-agent | Course build: one job; per lesson, a deepagents run with four sub-agents; every write goes through validated ops. | `course_build.py`, `tools/course_build_tools.py` |
| 07 Observability and evals | One trace per run (Langfuse), generation and tool children, redaction; eval cases in YAML, a runner, a local report and a Langfuse dataset. | `tracing/`, `evals/`, `monolith/application/evals/` |
| 08 Security and guardrails | Policy and output validation; sealed BYOK keys; base-URL guard against SSRF; no database transaction held during a model call; redacted traces; per-actor reads. | `policy.py`, `keyvault.py`, `network_guard.py`, `call_guard.py`, `turn_credentials.py`, `tracing/redaction.py` |
| 09 FastAPI and SSE | Task routes, `text/event-stream` with `Last-Event-ID` resume, settings and usage routes, contract 02 and 04. | `router.py`, `settings_router.py`, `events.py`, `docs/contracts/02-agent-api.md` |
| 10 Production | Spend and token ceilings, a daily consolidation job, migrations 0006 to 0029 in one chain. The agent is off in production (see gaps). | `run_limits.py`, `usage_service.py`, `platform_migrations/versions/`, `docs/operations/AGENT_ENABLEMENT.md` |

## Honest gaps

- **No MCP on the platform agent.** Tools are in-process functions. Session 03's MCP host, client
  and server are not built here.
- **No vector search and no embeddings.** Course retrieval is keyword matching over blocks. Session
  05's vector database and advanced retrieval are not built here.
- **No LangGraph checkpointer on chat runs.** Run state is the PostgreSQL event log and the stream
  cursor. The LangGraph adapter is read-only and opt-in, and it has no checkpointer.
- **The agent is off in production.** `monolith/deploy/compose.prod.yaml` hard-codes
  `PLATFORM_AGENT_ENABLED: "false"` for the first 50 users. The local stack turns it on.
- **Two engines plus the legacy agents.** deepagents is the default; the label loop and the
  LangGraph adapter remain. Separately, `mytutoros/agents/` and related packages are older
  capability pipelines that the platform agent does not use. They are listed in the manifest as legacy.

## Links

- Manifest: [`MANIFEST.md`](MANIFEST.md)
- Contracts: `docs/contracts/02-agent-api.md`, `04-agent-settings-byok.md`, `05-chat-create-course.md`, `06-course-build.md`
- Operations: `docs/operations/AGENT_ENABLEMENT.md`
- Exam notes: `docs/exam/README.md`, `docs/exam/EVALS.md`, `docs/exam/LANGFUSE.md`, `docs/exam/REPORT.md`
- Engine decision: `docs/blueprint/20_AGENT_ENGINES.md`
- Syllabus: `LangLLM/README.md` (in the course repository, not in this one)
