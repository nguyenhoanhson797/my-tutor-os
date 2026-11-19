# Agent engines: tool loop and LangGraph

The product agent has one public contract and two interchangeable engines. The
task table, event log, quotas, approvals and tool allowlists do not change when
the engine changes. This is an adapter, not a second agent stack.

## 1. The contract

Every agent task still goes through:

```text
POST /api/v1/agent/tasks
  -> platform_agent_tasks row
  -> platform_jobs row (durable lease, retry, cancellation)
  -> AgentTaskHandler
  -> tool allowlist + course/tenant authorization + budget
  -> engine
  -> output validation
  -> proposal / memory write phase
```

Both engines receive the same `tools`, `context`, `budget`, `usage` tracker,
`emit` callback, `pulse` heartbeat and authorization checks.

| Engine | Path | Status |
| --- | --- | --- |
| `tool_loop` | `run_platform_agent` in `platform/agent/loop.py` | Default; all task types |
| `langgraph` | `run_langgraph_agent` in `platform/agent/langgraph_runner.py` | Opt-in; `home_chat` first |

## 2. Enable LangGraph

```dotenv
PLATFORM_AGENT_ENABLED=true
PLATFORM_AGENT_ENGINE=langgraph
PLATFORM_AGENT_LANGGRAPH_TASKS=home_chat
```

Rollback is one line:

```dotenv
PLATFORM_AGENT_ENGINE=tool_loop
```

Unknown engine names refuse startup. A task not named in
`PLATFORM_AGENT_LANGGRAPH_TASKS` keeps the existing tool loop. A task named
there but unsupported by the adapter also falls back, so a configuration typo
cannot silently route a write task through an incomplete path.

## 3. How the graph works

```mermaid
flowchart LR
  START --> Agent[agent: one JSON action]
  Agent -->|tool| Tools[tools: allowlisted dispatch]
  Tools --> Agent
  Agent -->|final| END
```

The model receives:

- the task's user message and authorized context;
- the OpenAI-style JSON Schema of every allowlisted tool;
- one instruction: return exactly one JSON object.

It returns one of:

```json
{"action":"tool","tool":"lesson.read","arguments":{"lesson_id":"..."}}
```

```json
{"action":"final","text":"Start with lesson one, then try the practice question."}
```

The graph parses the object, routes one tool call, appends the tool result, and
continues. Invalid JSON is retried twice with a repair message; after that the
task fails as `validation_error`. A tool call still goes through
`_PlatformHost`, so the course check, per-call authorization, tool budget and
`tool_call` / `tool_result` events are identical to the existing loop.

The model call uses `AgentGateway.completion`, the same HTTPS OpenAI-compatible
provider adapter as the rest of the platform. LangGraph owns the state machine;
it does not own credentials or provider policy.

LangSmith/LangChain tracing is off in the Compose files. Prompts contain
authorized learner data; do not enable tracing without a privacy review and a
retention decision.

## 4. Why `home_chat` first

`home_chat` is read-only except for `memory.remember`, which already stages
facts for the user's approval. Its output contract is a text answer, so the
LangGraph result maps directly to the existing task output:

```python
AgentOutcome(status="ok", proposal={"text": final_text})
```

Write surfaces (`builder_chat`, `assist_block`, `assist_quiz`) are excluded
until the graph maps staged tool operations into the existing `ProposalRecorder`
snapshot and accept/discard flow. Do not add them to
`PLATFORM_AGENT_LANGGRAPH_TASKS` before that work is done.

## 5. Deep Agents

Deep Agents is a higher-level harness on top of LangGraph. It is a good fit for
a later planning/research surface, not for the first replacement of
`home_chat`:

- the platform already owns planning, tool allowlists and approvals;
- Deep Agents' virtual filesystem and subagent model would need a separate
  data-retention review;
- a generic autonomous loop must not reach course writes.

When added, it should be a third engine behind the same `AgentTaskHandler`
contract, with its own task-type allowlist and a budget wrapper.

## 6. Tests and dependencies

- `monolith/application/tests/platform/agent/test_langgraph_runner.py` covers JSON
  parsing, tool routing, budget exhaustion and invalid-output refusal without a
  network call.
- `langgraph==1.2.20` is pinned in `monolith/application/requirements/platform.txt`.
- Host-level live check on 2026-11-09: the real `qwen3.8-flash` provider returned
  `status=ok` in one model call, with an estimated 376 tokens and a valid final
  answer. The provider was called through `AgentGateway.completion`.
- Local stack check on 2026-11-09: a `home_chat` task (`fdb20051-…`) succeeded
  after one attempt. Events were `tool_call`, `tool_result`, `content`; the
  task row recorded `adapter_version=langgraph-v1` with one tool call and 1,336
  estimated tokens across two model calls. The API task view does not expose
  `provenance`; read it from `platform_agent_tasks` when auditing.
- CI installs the same requirement and runs the platform suite.
