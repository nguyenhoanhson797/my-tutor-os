"""Agent task event log: append-only, ordered by seq, read through a cursor."""

from datetime import datetime, timedelta
import json
import time
from uuid import UUID

from sqlalchemy import (
    CheckConstraint,
    DateTime,
    ForeignKey,
    Integer,
    String,
    delete,
    func,
    select,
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
)
TERMINAL_JOB_STATES = frozenset({"succeeded", "failed", "cancelled"})
PAGE_SIZE = 200
RETENTION = timedelta(days=7)
# Stream pacing. The page read is a cursor query, not a wait: the stream holds no
# transaction and no connection between ticks.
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
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, index=True
    )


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


def append_event(session, task_id, event_type, payload, secrets=()):
    """Append one event with the next seq. Refuses payloads that carry a secret.

    ``secrets`` lists literal values, such as the provider key and the system
    prompt, that must never reach a client. A match rejects the whole event.
    """
    if event_type not in EVENT_TYPES:
        raise PlatformError("validation_error", "Unknown agent event type")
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
    session.add(AgentEvent(task_id=task_id, seq=seq, type=event_type, payload=payload))
    session.flush()
    return seq


def list_events(session, actor, task_id, after_seq=0, limit=PAGE_SIZE):
    """Return events after ``after_seq``, ordered by seq, for the task's owner only."""
    if after_seq < 0 or not 1 <= limit <= PAGE_SIZE:
        raise PlatformError("validation_error", "Invalid event cursor")
    row = owned(session, actor, task_id)
    rows = session.scalars(
        select(AgentEvent)
        .where(AgentEvent.task_id == row.id, AgentEvent.seq > after_seq)
        .order_by(AgentEvent.seq)
        .limit(limit + 1)
    ).all()
    truncated = len(rows) > limit
    rows = rows[:limit]
    job = get_job(session, actor, row.job_id)
    return {
        "events": [
            {
                "seq": event.seq,
                "type": event.type,
                "payload": event.payload,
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
):
    """Yield SSE frames for one task's log until it is final or ``max_seconds`` pass.

    ``read_page(after_seq)`` returns one ``list_events`` page. The caller opens and
    closes that page's transaction, so no transaction or connection is held while
    the stream waits for the next tick.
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
