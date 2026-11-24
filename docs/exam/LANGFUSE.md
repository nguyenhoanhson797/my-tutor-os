# Langfuse: what a trace shows, the online scores, and the eval suite

Tracing is off unless `LANGFUSE_ENABLED=true` and both keys are set. Production stays off until
the privacy review is recorded (`PLATFORM_TRACE_ALLOW_PRODUCTION=true`). Keys never belong in the
repo or in a trace.

A fresh account needs `PLATFORM_LLM_*` (the platform's own provider) or its own BYOK key before any
run: without one the start is refused before a job exists, so there is no trace to find.

## What a live trace contains

One trace per agent run, named `agent.<task_type>`. The root observation carries:

- **input**: the learner's message. Hashed as `<user_text sha256:… chars:N>` unless
  `PLATFORM_TRACE_CONTENT=true`, which is for local development only.
- **output**: the final answer (hashed the same way), or the error code on a failed run.
- **status**, error code, **model**, **usage** (tokens, cache reads), **cost**.
- **engine** (`tool_loop`, `deepagents` or `langgraph`), **mode** at the start, **provider**
  (`byok` when the learner's own key paid, otherwise `platform`) and the **run limits** applied.
- **session_id** is the conversation id, so Langfuse Sessions groups one chat.
- **user_id** is a hashed user tag; tags carry the task type, engine, mode and a tenant hash.

Under the root:

- a **generation** per model call, with its model, input messages, output and usage. A streamed
  call stays open until its stream is drained, so its duration is the model's time;
- a **tool** span per tool call: arguments as input, result as output, `refused` in metadata. On
  an exception only the exception's class name is recorded, never its message;
- **events** (no duration): `skill_read`, `mode_switch` (target mode and the reason's length, not
  the reason text) and `proposal_staged` (kind, and the summary hashed like any other text).

## Online scores (every live run)

These are deterministic and computed from what the run did and said. No model judges a run.

| Score | 1 means | Missing when |
| --- | --- | --- |
| `refusal` | the model asked for a tool this mode does not allow | never missing |
| `tool_correctness` | the share of tool calls that were allowed (0 to 1) | the run made no tool calls |
| `trajectory` | the run stayed within its tool-call cap | no cap was recorded |
| `leak_check` | the answer passes the redaction rules (no key, token or email) | no answer text (a failed run) |

User feedback is not scored yet: the chat has no thumbs control. It is a follow-up.

## Running the offline eval suite against Langfuse

1. In your local `platform.env` (never committed) set `LANGFUSE_ENABLED=true`, the public and
   secret keys and `LANGFUSE_HOST`.
2. Run the suite and mirror its scores into a dataset run:

   ```
   python -m mytutoros.platform.agent.evals.run --cases evals --replay results.json --langfuse --dataset mytutoros-agent
   ```

3. The local report in `output/evals/<run_id>.md` stays the source of truth. Langfuse gets a dataset
   run whose scores attach to items by case id; a result with no matching item is skipped.

The score definitions for the offline suite are in [`EVALS.md`](EVALS.md).

## Recording a live replay

The recorder is not in the repository yet: it needs a provider key, so it has to run where one
exists. A live case maps onto the replay shape in [`EVALS.md`](EVALS.md) like this:

| Replay field | From the live trace |
| --- | --- |
| `text` | the root's output text |
| `tools` | the names of the tool spans, in order |
| `refused` | the `refusal` score (1 means true) |
| `tokens`, `usd` | the root's usage and cost |
| `latency_ms` | the root observation's duration |
| `mode` | the root's `mode` metadata |

Tag the run with its case id to link a trace to a case; the trace does not carry one yet.

## Known gaps

- The mode in the root is the mode the run started in. Switches are events, not the final mode.
- The offline cases do not produce traces of their own, so replay scores are not in Langfuse
  traces.
- No user-feedback score (no thumbs control in the chat).

## When nothing reaches Langfuse

A trace is lost inside the SDK's export thread, so a failure does not stop a turn: the job
succeeds and the trace is missing. Check these in order.

1. **The worker log.** `runtime/logs/mtos-worker.err` gets the tracer's state once per process:
   `langfuse export check accepted the keys and host` (good), or `export check failed (<reason>)`
   (the keys or the host are wrong, or the host is unreachable). The SDK's own export errors are
   logged there too.
2. **The values in `runtime/platform.env`.** Write them without quotes. The loader strips one
   matching pair and warns by name, but a quoted host or key is the usual cause of the failure
   above.
3. **Reload.** `pwsh monolith/runtime/mtos.ps1 restart` reloads the API and the worker; a running
   worker keeps the environment it started with.

To read a run back, use the current endpoints. The v1 read endpoints (`/api/public/traces`,
`/observations`, `/sessions`, `/scores`) and `/api/public/v2/scores` answer `410 Gone`.

- `GET /api/public/v2/observations?fromStartTime=<ISO>&fields=core,basic,time,io,metadata,usage`:
  the root's input, output and latency, `sessionId`, and the nested generation and tool spans
  (filter by `traceId`). Input and output are not returned unless `io` is requested.
- `GET /api/public/v3/scores?traceId=<id>`: the run's scores. The list does not repeat the
  `traceId` on each row, so the filter is the way to check the link.
