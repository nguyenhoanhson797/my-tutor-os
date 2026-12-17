"""Agent task event log: append-only, ordered by seq, read through a cursor."""

from datetime import datetime, timedelta
import json
import time
from uuid import UUID, uuid4

from sqlalchemy import (
    CheckConstraint,
    DateTime,
    ForeignKey,
    Integer,
    String,
    delete,
    func,
    select,
    text,
)
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import Mapped, aliased, mapped_column

from mytutoros.platform.database import Base
from mytutoros.platform.errors import PlatformError
from mytutoros.platform.identity.models import utcnow
from mytutoros.platform.jobs.service import get_job

from .models import AgentTask
from .tasks import owned

EVENT_TYPES = (
    "status",
    "content",
    "tool_call",
    "tool_result",
    "thinking",
    "content_delta",
    "ask_user",
    "proposal",
    # A course or path the agent offers a button to, and the memory a turn kept.
    "navigate",
    "remembered",
    "error",
    "done",
    # The chat quiz card and the answers it grades. Migration 0031 widened the table's CHECK to
    # these two; without them here, ``append_event`` refuses what the database would accept.
    "quiz",
    "quiz_result",
    # The run envelope, one event per model call, the inputs a run was given, and the
    # sub-agent span pair. Migration 0033 widens the table's CHECK to exactly this set.
    "run.started",
    "run.finished",
    "model.call",
    "input",
    "agent.started",
    "agent.finished",
)
# Types a reader may ask for by name; kept beside EVENT_TYPES so a new type is one edit.
RUN_EVENT_TYPES = frozenset({"run.started", "run.finished"})
SPAN_EVENT_TYPES = frozenset({"agent.started", "agent.finished"})
#: Telemetry the activity drawer reads, which the turn's chat stream must not carry: a turn's
#: narration is what the client renders, and a per-call event is not narration. These rows are
#: stored like any other and excluded from ``list_events`` unless a reader asks for them.
INTERNAL_EVENT_TYPES = frozenset(
    {
        "run.started",
        "run.finished",
        "model.call",
        "input",
        "agent.started",
        "agent.finished",
    }
)
TERMINAL_JOB_STATES = frozenset({"succeeded", "failed", "cancelled"})
#: Job state -> the drawer's run status. A queued job has not started, so it reads as running.
_RUN_STATUS = {
    "succeeded": "done",
    "failed": "failed",
    "cancelled": "cancelled",
}
#: The lesson progress rows are ``status`` events carrying this code and a ``state``.
_LESSON_CODE = "course_build.lesson"
PAGE_SIZE = 200
RETENTION = timedelta(days=7)
# Stream pacing. The page read is a cursor query, not a wait: the stream holds no
# transaction and no connection between ticks. Appended events notify the task's
# stream (item 479): ``append_event`` queues this notification inside its own
# transaction, so PostgreSQL delivers it exactly at commit, and a rollback delivers
# nothing. The router listens per stream and wakes the generator; the poll interval
# remains the fallback cadence (and therefore the revocation re-check cadence) when
# no notification arrives or LISTEN is unavailable.
TASK_EVENT_NOTIFY_CHANNEL = "mtos_task_events"
STREAM_POLL_SECONDS = 1.0
STREAM_HEARTBEAT_SECONDS = 15.0
# A turn the agent has stopped moving still ends here. The client keeps the seq it
# read and resumes from it (by cursor or by polling), so this is not a lost turn.
STREAM_MAX_SECONDS = 600.0


class AgentEvent(Base):
    __tablename__ = "platform_agent_events"
    __table_args__ = (
        CheckConstraint(
            f"type IN ({', '.join(repr(kind) for kind in EVENT_TYPES)})",
            name="ck_platform_agent_events_type",
        ),
    )
    task_id: Mapped[UUID] = mapped_column(ForeignKey("platform_agent_tasks.id"), primary_key=True)
    seq: Mapped[int] = mapped_column(Integer, primary_key=True)
    type: Mapped[str] = mapped_column(String(20))
    payload: Mapped[dict] = mapped_column(JSONB)
    # The span this event belongs to. Null on rows written before 0033 and on events that
    # are not part of a decorated span; the master span of a task is the task id itself, so
    # a reader that finds null can still place the event under the run.
    span_id: Mapped[UUID | None] = mapped_column(nullable=True)
    # Set only for events inside a sub-agent delegation; null means the master span.
    parent_span_id: Mapped[UUID | None] = mapped_column(nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, index=True
    )


# Delegations in flight, by task id (item 79): a stack of ``(span_id, parent_span_id)``
# plus the tokens each span has spent. A context variable cannot carry this through the
# deepagents/LangGraph boundary — Pregel snapshots the context at graph invoke, so values
# set by the master node are invisible inside the delegation and their tokens do not reset
# (``ValueError: was created in a different Context``). A per-task registry in this module
# survives those copies and still isolates concurrent runs, whose task ids differ. Every
# event written while a stack is non-empty inherits its top span in ``append_event``, so
# the drawer nests by walking parents instead of guessing from order. The master span of a
# run is its task id; a row with no delegation belongs to it.
_delegation_stacks: dict[str, list[tuple[UUID, UUID | None]]] = {}
_delegation_tokens: dict[UUID, int] = {}


def _stack_key(task_id) -> str:
    return str(task_id)


def push_delegation(task_id, span_id: UUID, parent_span_id: UUID | None) -> None:
    _delegation_stacks.setdefault(_stack_key(task_id), []).append((span_id, parent_span_id))
    _delegation_tokens.setdefault(span_id, 0)


def delegation_tokens(span_id: UUID) -> int:
    return _delegation_tokens.get(span_id, 0)


def pop_delegation(task_id, span_id: UUID) -> int:
    """Close one delegation and return the tokens it spent. Missing entries read as 0."""
    stack = _delegation_stacks.get(_stack_key(task_id)) or []
    for index in range(len(stack) - 1, -1, -1):
        if stack[index][0] == span_id:
            del stack[index]
            break
    if not stack:
        _delegation_stacks.pop(_stack_key(task_id), None)
    return _delegation_tokens.pop(span_id, 0)


def clear_delegations(task_id) -> None:
    """Drop a run's delegation state (a run that ended mid-delegation must not leak)."""
    for span_id, _parent in _delegation_stacks.pop(_stack_key(task_id), []):
        _delegation_tokens.pop(span_id, None)


def current_delegation(task_id) -> tuple[UUID, UUID | None] | None:
    stack = _delegation_stacks.get(_stack_key(task_id))
    return stack[-1] if stack else None


def add_delegation_tokens(task_id, tokens: int) -> None:
    current = current_delegation(task_id)
    if current is not None and tokens:
        _delegation_tokens[current[0]] = _delegation_tokens.get(current[0], 0) + int(tokens)


def new_span_id() -> UUID:
    return uuid4()


def _string_values(value):
    if isinstance(value, str):
        yield value
    elif isinstance(value, dict):
        for key, item in value.items():
            yield from _string_values(key)
            yield from _string_values(item)
    elif isinstance(value, (list, tuple)):
        for item in value:
            yield from _string_values(item)


def append_event(
    session,
    task_id,
    event_type,
    payload,
    secrets=(),
    *,
    span_id=None,
    parent_span_id=None,
):
    """Append one event with the next seq. Refuses payloads that carry a secret.

    ``secrets`` lists literal values, such as the provider key and the system
    prompt, that must never reach a client. A match rejects the whole event.

    ``span_id`` and ``parent_span_id`` place the event in the run's span tree: the master
    span of a task is the task id, and a sub-agent delegation opens a child span. A child
    span without a parent is refused, because it would be unplaceable for a reader.
    """
    if event_type not in EVENT_TYPES:
        raise PlatformError("validation_error", "Unknown agent event type")
    # Span defaulting (item 79): an explicit span wins; otherwise the delegation this
    # stack is inside; otherwise the master span, which is the task id. Rows written
    # before spans existed keep their nulls and render flat beside these. An explicit
    # parent with no span and no delegation stays refused, as before spans: a parent
    # names the nesting, and the master default would silently invent it.
    if span_id is None:
        active = current_delegation(task_id)
        if active is not None:
            span_id, active_parent = active
            if parent_span_id is None:
                parent_span_id = active_parent
        elif parent_span_id is not None:
            raise PlatformError("validation_error", "Span parent requires a span")
        else:
            span_id = task_id
    if parent_span_id is not None and span_id is None:
        raise PlatformError("validation_error", "Span parent requires a span")
    text = json.dumps(payload, sort_keys=True, default=str, ensure_ascii=False)
    # JSON escapes quotes and backslashes, so the encoded text alone can miss a secret
    # that the payload carries. The decoded string values are checked too.
    haystack = (text, *_string_values(payload))
    if any(secret and any(secret in part for part in haystack) for secret in secrets):
        raise PlatformError("validation_error", "Agent event payload refused")
    # Lock the task row so concurrent appends cannot allocate the same seq.
    session.scalar(select(AgentTask.id).where(AgentTask.id == task_id).with_for_update())
    current = session.scalar(select(func.max(AgentEvent.seq)).where(AgentEvent.task_id == task_id))
    seq = (current or 0) + 1
    session.add(
        AgentEvent(
            task_id=task_id,
            seq=seq,
            type=event_type,
            payload=payload,
            span_id=span_id,
            parent_span_id=parent_span_id,
        )
    )
    session.flush()
    _notify_task_event(session, task_id)
    return seq


def _notify_task_event(session, task_id):
    """Queue a wake-up for every stream tailing this task, inside the append transaction.

    ``pg_notify`` delivers at commit, so a rolled-back append never wakes a reader
    into a phantom read, and a committed append wakes it within milliseconds instead
    of at the next poll tick. Non-PostgreSQL dialects (local test doubles) simply do
    not notify; their readers keep the poll fallback.
    """
    bind = session.get_bind() if hasattr(session, "get_bind") else None
    if bind is None or bind.dialect.name != "postgresql":
        return
    session.execute(
        text("SELECT pg_notify(:channel, :payload)"),
        {"channel": TASK_EVENT_NOTIFY_CHANNEL, "payload": str(task_id)},
    )


def model_call_payload(call, *, provider=None, step=None):
    """One traced model call as a ``model.call`` payload.

    The numbers are the ones the tracing client already parsed and priced; nothing here
    recomputes a token count or a rate. ``call`` is what ``traced_chat_client(on_call=...)``
    hands over, so the event and the trace cannot disagree about a generation.
    """
    counts = call.get("usage") or {}
    payload = {
        "model": call.get("model"),
        "tokens_in": int(counts.get("prompt_tokens") or 0),
        "tokens_out": int(counts.get("completion_tokens") or 0),
        "tokens_cache_read": int(counts.get("cached_tokens") or 0),
        "tokens_cache_creation": int(counts.get("cache_creation_input_tokens") or 0),
        "tokens_total": int(counts.get("total_tokens") or 0),
        "cost_usd": call.get("cost_usd"),
        "duration_ms": call.get("duration_ms"),
        "streamed": bool(call.get("streamed")),
    }
    if provider:
        payload["provider"] = provider
    if step is not None:
        payload["step"] = step
    if call.get("tool_calls"):
        payload["tool_calls"] = list(call["tool_calls"])
    if call.get("agent"):
        payload["agent"] = call["agent"]
    if call.get("mode"):
        payload["mode"] = call["mode"]
    if call.get("error"):
        payload["error"] = call["error"]
    return payload


def run_summary(session, actor, task_id):
    """The drawer's cold-start numbers for one run: status, lessons, tokens and cost.

    A build run counts its lessons by their latest ``course_build.lesson`` state; a chat or
    teach run is one turn, so its total is one. The usage comes from the ``run.finished`` row the
    handler already wrote, so this is a read over stored rows and not a second accounting path,
    and it agrees with the events the drawer loads beside it.
    """
    row = owned(session, actor, task_id)
    job = get_job(session, actor, row.job_id)
    status = _RUN_STATUS.get(job.state, "running")
    rows = session.scalars(
        select(AgentEvent)
        .where(
            AgentEvent.task_id == row.id,
            AgentEvent.type.in_(("status", "run.finished")),
        )
        .order_by(AgentEvent.seq)
    ).all()
    lessons: dict[str, str] = {}
    tokens = None
    cost = None
    for event in rows:
        payload = event.payload or {}
        if event.type == "run.finished":
            tokens = payload.get("tokens", tokens)
            cost = payload.get("cost_usd", cost)
            continue
        if payload.get("code") == _LESSON_CODE and payload.get("lesson_id") is not None:
            lessons[str(payload["lesson_id"])] = payload.get("state")
    if lessons:
        total = len(lessons)
        done = sum(1 for state in lessons.values() if state == "done")
        failed = sum(1 for state in lessons.values() if state == "failed")
    else:
        total = 1
        done = 1 if status == "done" else 0
        failed = 1 if status == "failed" else 0
    # The getRunSummary contract (item 79, e1257) is exactly these six fields; run
    # provenance (mode, session, scope) rides on the sessions API and the run.started
    # payload, not here.
    return {
        "status": status,
        "total": total,
        "done": done,
        "failed": failed,
        "tokens": tokens,
        "cost_usd": cost,
    }


def list_events(session, actor, task_id, after_seq=0, limit=PAGE_SIZE, include_internal=False):
    """Return events after ``after_seq``, ordered by seq, for the task's owner only.

    ``include_internal`` decides whether the run's telemetry (``run.*``, ``model.call``,
    ``input``, ``agent.*``) is returned. The chat stream leaves it off so the timeline keeps
    the shape the client renders; the activity drawer asks for it on, because a generation and a
    sub-agent span are exactly what it is for. Both read the same rows, so they cannot disagree.
    """
    if after_seq < 0 or not 1 <= limit <= PAGE_SIZE:
        raise PlatformError("validation_error", "Invalid event cursor")
    row = owned(session, actor, task_id)
    query = select(AgentEvent).where(AgentEvent.task_id == row.id, AgentEvent.seq > after_seq)
    if not include_internal:
        query = query.where(AgentEvent.type.notin_(tuple(INTERNAL_EVENT_TYPES)))
    rows = session.scalars(query.order_by(AgentEvent.seq).limit(limit + 1)).all()
    truncated = len(rows) > limit
    rows = rows[:limit]
    job = get_job(session, actor, row.job_id)
    return {
        "events": [
            {
                "seq": event.seq,
                "type": event.type,
                "payload": event.payload,
                "span_id": str(event.span_id) if event.span_id else None,
                "parent_span_id": str(event.parent_span_id) if event.parent_span_id else None,
                "created_at": event.created_at.isoformat(),
            }
            for event in rows
        ],
        "next_seq": rows[-1].seq if rows else after_seq,
        # Done means the job is final and the client has read every event.
        "done": job.state in TERMINAL_JOB_STATES and not truncated,
    }


def format_sse_event(event):
    """One event as an SSE frame. `id` carries the seq, so a reconnect resumes."""
    return (
        f"id: {event['seq']}\n"
        f"event: {event['type']}\n"
        f"data: {json.dumps(event, sort_keys=True, ensure_ascii=False)}\n\n"
    )


def format_sse_done(next_seq):
    """The transport end marker. It is not an agent event, so it has no `id`."""
    return f"event: stream_done\ndata: {json.dumps({'next_seq': next_seq})}\n\n"


def stream_frames(
    read_page,
    after_seq=0,
    *,
    max_seconds=STREAM_MAX_SECONDS,
    poll_seconds=STREAM_POLL_SECONDS,
    heartbeat_seconds=STREAM_HEARTBEAT_SECONDS,
    sleep=time.sleep,
    monotonic=time.monotonic,
    wake=None,
):
    """Yield SSE frames for one task's log until it is final or ``max_seconds`` pass.

    ``read_page(after_seq)`` returns one ``list_events`` page. The caller opens and
    closes that page's transaction, so no transaction or connection is held while
    the stream waits for the next tick.

    ``wake(timeout)``, when given, replaces the sleep between empty pages: it blocks
    until the ``poll_seconds`` budget passes or a notification says the log (or the
    job's terminal state) changed, whichever comes first. A timeout is a normal
    fallback tick, so the per-page ownership re-check still runs at least every
    ``poll_seconds``. After a productive page the next read is immediate either way:
    a full backlog page is drained without pacing it.
    """
    if after_seq < 0:
        raise PlatformError("validation_error", "Invalid event cursor")
    cursor = after_seq
    started = monotonic()
    last_write = started
    while True:
        page = read_page(cursor)
        for event in page["events"]:
            yield format_sse_event(event)
        cursor = page["next_seq"]
        if page["done"]:
            yield format_sse_done(cursor)
            return
        now = monotonic()
        if page["events"]:
            last_write = now
        elif now - last_write >= heartbeat_seconds:
            # A comment frame keeps proxies and browsers from closing an idle stream.
            yield ": keep-alive\n\n"
            last_write = now
        if now - started >= max_seconds:
            return
        if page["events"]:
            continue
        if wake is not None:
            wake(poll_seconds)
        else:
            sleep(poll_seconds)


def prune_events(session, now=None):
    """Delete events older than the retention window, except each task's newest event.

    The newest event stays even when it is old, so a task's seq never moves backwards.
    Returns the number removed.
    """
    cutoff = (now or utcnow()) - RETENTION
    newest = aliased(AgentEvent)
    newest_seq = (
        select(func.max(newest.seq)).where(newest.task_id == AgentEvent.task_id).scalar_subquery()
    )
    result = session.execute(
        delete(AgentEvent).where(AgentEvent.created_at < cutoff, AgentEvent.seq < newest_seq)
    )
    return result.rowcount
