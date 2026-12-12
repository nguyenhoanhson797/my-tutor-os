"""The activity drawer's history reads (item 79): sessions and one session's events.

One contract over ``platform_agent_tasks`` + ``platform_agent_events`` for stored and
live rows alike (the per-task SSE stream stays the live path). A session is
``coalesce(conversation_id, inputs.conversation_id, id)``: one conversation is one
session however many turns it holds, and a build (no conversation) is its own session
keyed by its task id. Mode is the latest task's stored ``last_mode``, falling back to
the task type's start mode for rows written before provenance existed — there is no
``background`` mode in v1: chat/build/teach only, with ``surface`` keeping the producing
task type distinct. Owner-only throughout: a session id is not an access token, so
another owner's id is the same ``not_found`` as no session at all.
"""

from __future__ import annotations

import base64
import json
from uuid import UUID

from sqlalchemy import case, cast, func, select, tuple_
from sqlalchemy.dialects.postgresql import UUID as PG_UUID
from sqlalchemy.types import String

from mytutoros.platform.courses.models import CourseDraft
from mytutoros.platform.errors import PlatformError
from mytutoros.platform.jobs.models import Job

from . import modes
from .events import EVENT_TYPES, AgentEvent
from .models import AgentTask

#: Task types the drawer lists: every mode-mapped type plus the course build. The
#: single-shot generators (``tutor``, ``outline``, ``draft_blocks``) write no activity
#: worth a session row.
SESSION_TASK_TYPES = frozenset(modes.MODE_BY_TASK_TYPE) | {"course_build"}
SESSION_MODES = frozenset({modes.CHAT, modes.BUILD, modes.TEACH})
SESSION_STATUSES = frozenset({"queued", "running", "succeeded", "failed", "cancelled"})
SESSIONS_PAGE_MAX = 50
EVENTS_PAGE_MAX = 500
EVENTS_BYTE_CAP = 512 * 1024
EVENTS_TOTAL_CAP = 5000

_UUID_TEXT = "^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$"


def _session_expr():
    return func.coalesce(
        cast(AgentTask.conversation_id, String),
        AgentTask.inputs["conversation_id"].astext,
        cast(AgentTask.id, String),
    )


def _scope_text(latest, key):
    """A grouping key off a task row: stored scope first, then the inputs it came from."""
    return func.coalesce(
        (latest.c.scope[key]).astext,
        (latest.c.inputs[key]).astext,
    )


def _mode_expr(latest):
    mapping = {t: modes.start_mode_for(t) for t in SESSION_TASK_TYPES}
    derived = case(
        *[(latest.c.task_type == task_type, mode) for task_type, mode in sorted(mapping.items())],
        else_=modes.CHAT,
    )
    return func.coalesce(latest.c.last_mode, derived)


def _encode_cursor(parts) -> str:
    raw = json.dumps(parts, separators=(",", ":")).encode()
    return base64.urlsafe_b64encode(raw).decode().rstrip("=")


def _decode_cursor(cursor: str, parts: int):
    try:
        padded = cursor + "=" * (-len(cursor) % 4)
        decoded = json.loads(base64.urlsafe_b64decode(padded.encode()))
    except Exception as error:
        raise PlatformError("validation_error", "Invalid activity cursor") from error
    if not isinstance(decoded, list) or len(decoded) != parts:
        raise PlatformError("validation_error", "Invalid activity cursor")
    return decoded


def list_sessions(
    session,
    actor,
    *,
    mode=(),
    status=(),
    course_id=None,
    lesson_id=None,
    block_id=None,
    q="",
    cursor=None,
    limit=20,
):
    """One page of sessions, newest first, with per-session event counts."""
    modes_requested = tuple(mode or ())
    if any(value not in SESSION_MODES for value in modes_requested):
        raise PlatformError("validation_error", "Unknown activity mode")
    statuses = tuple(status or ())
    if any(value not in SESSION_STATUSES for value in statuses):
        raise PlatformError("validation_error", "Unknown activity status")
    limit = max(1, min(limit, SESSIONS_PAGE_MAX))

    base = (
        select(
            AgentTask,
            _session_expr().label("session_id"),
            func.row_number()
            .over(
                partition_by=_session_expr(),
                order_by=[AgentTask.created_at.desc(), AgentTask.id.desc()],
            )
            .label("rn"),
        )
        .where(
            AgentTask.tenant_id == actor.tenant_id,
            AgentTask.user_id == actor.user_id,
            AgentTask.task_type.in_(sorted(SESSION_TASK_TYPES)),
        )
        .subquery()
    )
    latest = select(base).where(base.c.rn == 1).subquery()
    session_expr = _session_expr()
    grouped = (
        select(
            session_expr.label("session_id"),
            func.min(AgentTask.created_at).label("started_at"),
            func.max(AgentTask.created_at).label("last_at"),
            func.count(AgentTask.id).label("turns"),
        )
        .where(
            AgentTask.tenant_id == actor.tenant_id,
            AgentTask.user_id == actor.user_id,
            AgentTask.task_type.in_(sorted(SESSION_TASK_TYPES)),
        )
        .group_by(session_expr)
        .subquery()
    )
    course_key = _scope_text(latest, "course_id")
    safe_course = cast(
        case((course_key.op("~")(_UUID_TEXT), course_key), else_=None), PG_UUID(as_uuid=True)
    )
    query = (
        select(
            grouped.c.session_id,
            grouped.c.started_at,
            grouped.c.last_at,
            grouped.c.turns,
            latest.c.task_type,
            latest.c.id.label("latest_task_id"),
            _mode_expr(latest).label("mode"),
            Job.state.label("status"),
            _scope_text(latest, "course_id").label("course_id"),
            _scope_text(latest, "lesson_id").label("lesson_id"),
            _scope_text(latest, "block_id").label("block_id"),
            CourseDraft.title.label("course_title"),
        )
        .select_from(grouped)
        .join(latest, latest.c.session_id == grouped.c.session_id)
        .outerjoin(Job, Job.id == latest.c.job_id)
        .outerjoin(CourseDraft, CourseDraft.id == safe_course)
    )
    if modes_requested:
        query = query.where(_mode_expr(latest).in_(modes_requested))
    if statuses:
        query = query.where(Job.state.in_(statuses))
    for key, value in (
        ("course_id", course_id),
        ("lesson_id", lesson_id),
        ("block_id", block_id),
    ):
        if value:
            query = query.where(_scope_text(latest, key) == value)
    if q:
        # Title/first-message search is part of the page predicate, not a post-filter:
        # a page must stay full and the cursor must stay honest under ``q``.
        needle = f"%{q}%"
        titled = select(AgentTask.id).where(
            AgentTask.tenant_id == actor.tenant_id,
            AgentTask.user_id == actor.user_id,
            _session_expr() == grouped.c.session_id,
            AgentTask.inputs["message"].astext.ilike(needle),
        ).exists()
        query = query.where(titled | CourseDraft.title.ilike(needle))
    if cursor:
        from datetime import datetime

        last_at, session_id = _decode_cursor(cursor, 2)
        try:
            last_at = datetime.fromisoformat(str(last_at))
        except ValueError as error:
            raise PlatformError("validation_error", "Invalid activity cursor") from error
        query = query.where(
            tuple_(grouped.c.last_at, grouped.c.session_id) < tuple_(last_at, session_id)
        )
    query = query.order_by(grouped.c.last_at.desc(), grouped.c.session_id.desc()).limit(
        limit + 1
    )
    rows = session.execute(query).mappings().all()
    page = rows[:limit]

    session_ids = [row["session_id"] for row in page]
    first_messages = _first_messages(session, actor, session_ids)
    counts = _event_counts(session, actor, session_ids)

    sessions = []
    for row in page:
        title = (
            first_messages.get(row["session_id"])
            or row["course_title"]
            or row["task_type"]
        )
        sessions.append(
            {
                "id": row["session_id"],
                "mode": row["mode"],
                "surface": row["task_type"],
                "title": title[:200],
                "status": row["status"] or "queued",
                "started_at": row["started_at"].isoformat(),
                "last_at": row["last_at"].isoformat(),
                "counts": {"turns": int(row["turns"]), **counts.get(row["session_id"], {})},
                "course_id": row["course_id"],
                "lesson_id": row["lesson_id"],
                "block_id": row["block_id"],
                "active_task_id": str(row["latest_task_id"])
                if row["status"] in ("queued", "running")
                else None,
            }
        )
    next_cursor = None
    if len(rows) > limit and sessions:
        last = page[-1]
        next_cursor = _encode_cursor([last["last_at"].isoformat(), last["session_id"]])
    return {"sessions": sessions, "next_cursor": next_cursor}


def _first_messages(session, actor, session_ids):
    """Each page session's first user message, for its title. One bounded query."""
    if not session_ids:
        return {}
    expr = _session_expr()
    ranked = (
        select(
            expr.label("session_id"),
            AgentTask.inputs["message"].astext.label("message"),
            func.row_number()
            .over(
                partition_by=expr,
                order_by=[AgentTask.created_at.asc(), AgentTask.id.asc()],
            )
            .label("rn"),
        )
        .where(
            AgentTask.tenant_id == actor.tenant_id,
            AgentTask.user_id == actor.user_id,
            AgentTask.task_type.in_(sorted(SESSION_TASK_TYPES)),
            expr.in_(session_ids),
            AgentTask.inputs["message"].astext.is_not(None),
            AgentTask.inputs["message"].astext != "",
        )
        .subquery()
    )
    rows = session.execute(
        select(ranked.c.session_id, ranked.c.message).where(ranked.c.rn == 1)
    ).all()
    return {sid: (message or "")[:200] for sid, message in rows if message}


def _event_counts(session, actor, session_ids):
    if not session_ids:
        return {}
    expr = _session_expr()
    rows = session.execute(
        select(
            expr.label("session_id"),
            func.count(AgentEvent.seq).label("events"),
            func.count(AgentEvent.seq)
            .filter(AgentEvent.type == "tool_call")
            .label("tools"),
            func.count(AgentEvent.seq).filter(AgentEvent.type == "error").label("errors"),
            func.count(AgentEvent.seq)
            .filter(
                (AgentEvent.type == "agent.started") & AgentEvent.parent_span_id.is_not(None)
            )
            .label("subagents"),
        )
        .join(AgentTask, AgentTask.id == AgentEvent.task_id)
        .where(
            AgentTask.tenant_id == actor.tenant_id,
            AgentTask.user_id == actor.user_id,
            expr.in_(session_ids),
        )
        .group_by(expr)
    ).all()
    return {
        sid: {
            "events": int(events),
            "tools": int(tools),
            "errors": int(errors),
            "subagents": int(subagents),
        }
        for sid, events, tools, errors, subagents in rows
    }


def _session_tasks(session, actor, session_id):
    expr = _session_expr()
    return session.scalars(
        select(AgentTask).where(
            AgentTask.tenant_id == actor.tenant_id,
            AgentTask.user_id == actor.user_id,
            expr == str(session_id),
        )
    ).all()


def session_events(
    session,
    actor,
    session_id,
    *,
    cursor=None,
    task_id=None,
    after_seq=None,
    kinds=(),
    q="",
    limit=200,
):
    """One session's events across its tasks, ordered by (task time, seq)."""
    tasks = _session_tasks(session, actor, session_id)
    if not tasks:
        raise PlatformError("not_found")
    limit = max(1, min(limit, EVENTS_PAGE_MAX))
    kinds = tuple(kinds or ())
    if any(kind not in EVENT_TYPES for kind in kinds):
        raise PlatformError("validation_error", "Unknown activity event kind")
    if after_seq is not None and task_id is None:
        raise PlatformError(
            "validation_error", "after_seq is only meaningful with a task_id"
        )
    by_id = {task.id: task for task in tasks}
    if task_id is not None and task_id not in by_id:
        raise PlatformError("not_found")

    query = (
        select(AgentEvent, AgentTask.created_at.label("task_created"))
        .join(AgentTask, AgentTask.id == AgentEvent.task_id)
        .where(AgentEvent.task_id.in_(by_id))
    )
    if task_id is not None:
        query = query.where(AgentEvent.task_id == task_id)
    if kinds:
        query = query.where(AgentEvent.type.in_(kinds))
    if q:
        query = query.where(cast(AgentEvent.payload, String).ilike(f"%{q}%"))
    if after_seq is not None:
        query = query.where(AgentEvent.seq > after_seq)
    elif cursor:
        from datetime import datetime

        created_at, cursor_task, seq = _decode_cursor(cursor, 3)
        try:
            created_at = datetime.fromisoformat(str(created_at))
            cursor_task_id = UUID(str(cursor_task))
            seq = int(seq)
        except (ValueError, TypeError) as error:
            raise PlatformError("validation_error", "Invalid activity cursor") from error
        query = query.where(
            tuple_(AgentTask.created_at, AgentEvent.task_id, AgentEvent.seq)
            > tuple_(created_at, cursor_task_id, seq)
        )

    # The matching total, capped: count a bounded subquery rather than the whole session.
    bounded = query.with_only_columns(AgentEvent.seq).limit(EVENTS_TOTAL_CAP + 1).subquery()
    total = session.scalar(select(func.count()).select_from(bounded))
    total_value = "5000+" if (total or 0) > EVENTS_TOTAL_CAP else int(total or 0)

    rows = session.execute(
        query.order_by(AgentTask.created_at.asc(), AgentEvent.task_id.asc(), AgentEvent.seq.asc()).limit(limit + 1)
    ).all()

    events = []
    size = 0
    truncated = len(rows) > limit
    for event, task_created in rows[:limit]:
        row = {
            "task_id": str(event.task_id),
            "seq": event.seq,
            "type": event.type,
            "payload": event.payload,
            "span_id": str(event.span_id) if event.span_id else None,
            "parent_span_id": str(event.parent_span_id) if event.parent_span_id else None,
            "created_at": event.created_at.isoformat(),
        }
        size += len(json.dumps(row, sort_keys=True, default=str).encode())
        if events and size > EVENTS_BYTE_CAP:
            truncated = True
            break
        events.append((row, task_created, event))
    next_cursor = None
    if events and (truncated or len(rows) > len(events)):
        row, task_created, event = events[-1]
        next_cursor = _encode_cursor(
            [task_created.isoformat(), str(event.task_id), event.seq]
        )
    return {
        "events": [row for row, _created, _event in events],
        "next_cursor": next_cursor,
        "truncated": truncated,
        "total": total_value,
    }
