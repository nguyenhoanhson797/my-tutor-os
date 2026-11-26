"""Start an AG-UI chat run as a normal platform task.

AG-UI's POST is one endpoint: with ``forwardedProps.taskId`` it attaches to a recorded task
(PR 1); without it, this module maps the run input onto the chat task the platforms already
knows. Nothing here calls a model; ``tasks.start_task`` owns the run, its caps and its worker.

The client is allowed to choose the surface and the ids of the page it is on. It is not allowed
to choose the model, the key, a task type outside the three chat surfaces, or a conversation that
belongs to another surface -- ``start_task`` refuses that last one with ``ensure_conversation``.

Starting from AG-UI is BYOK-only, deliberately stricter than ``/agent/tasks``: the owner's rule is
that this chat spends only the signed-in user's own key, never a workspace or platform key. A
missing user key is a policy refusal (403, ``user_key_required``), not a provider outage, so the
UI can send the learner to the key settings instead of retrying.
"""

from __future__ import annotations

from dataclasses import dataclass
from hashlib import sha256
from uuid import UUID, uuid5

from sqlalchemy import select, text

from mytutoros.platform.errors import PlatformError
from mytutoros.platform.jobs.models import Job

from . import model_settings, tasks
from .conversations import lesson_conversation_id
from .models import AgentTask
from .turn_credentials import key_source

#: The three chat surfaces moving to AG-UI. Builder tools (``assist_*``), the legacy tool-free
#: types and ``recommend`` are not startable from this transport.
START_TASK_TYPES = frozenset({"builder_chat", "learner_chat", "home_chat"})
MAX_RUN_ID_CHARS = 128
#: A fixed namespace: a client's opaque thread id maps to one conversation, forever.
_THREAD_NAMESPACE = UUID("2f6a1d8c-4b7e-5a90-8c31-7d5e9f0a6b24")


@dataclass(frozen=True)
class StartSpec:
    """One AG-UI run input, resolved to task fields. No database access happens here."""

    task_type: str
    inputs: dict
    conversation_id: UUID | None
    idempotency_key: str


def _uuid(value, field: str) -> UUID | None:
    if value in (None, ""):
        return None
    try:
        return UUID(str(value))
    except ValueError as exc:
        raise PlatformError(
            "validation_error", f"{field} is not an id", details={"field": field}
        ) from exc


def last_user_text(messages) -> str:
    """The newest user text in an AG-UI message list.

    A message's ``content`` is a string or a list of parts. Only text parts are read: an image or
    attachment has no place in the task inputs yet, and silently dropping the words around it
    would start a run the learner did not ask for.
    """
    for message in reversed(messages or []):
        if not isinstance(message, dict) or message.get("role") != "user":
            continue
        content = message.get("content")
        text = ""
        if isinstance(content, str):
            text = content
        elif isinstance(content, list):
            text = "".join(
                part.get("text") or ""
                for part in content
                if isinstance(part, dict)
                and part.get("type") == "text"
                and isinstance(part.get("text"), str)
            )
        text = text.strip()
        if text:
            return text
        raise PlatformError(
            "validation_error",
            "The user message has no text",
            details={"field": "messages"},
        )
    raise PlatformError(
        "validation_error", "A user message is required", details={"field": "messages"}
    )


def _conversation_from_thread(actor, thread_id, task_type: str) -> UUID | None:
    """The AG-UI thread as a platform conversation id.

    A UUID is taken as the server's id (the value RUN_STARTED returned). An opaque client id is
    mapped deterministically for builder and home, so a reload with the same id reaches the same
    thread. A lesson thread is server-owned: its id derives from enrollment and lesson, and an
    opaque client id there would be refused by ``start_task`` anyway.
    """
    raw = str(thread_id or "").strip()
    if not raw:
        return None
    if len(raw) > MAX_RUN_ID_CHARS:
        raise PlatformError(
            "validation_error", "threadId is too long", details={"field": "threadId"}
        )
    try:
        return UUID(raw)
    except ValueError:
        if task_type == "learner_chat":
            return None
        name = f"agui-thread:{actor.tenant_id}:{actor.user_id}:{raw}"
        return uuid5(_THREAD_NAMESPACE, name)


def _turn_key(run_id: str, messages) -> str:
    """The run id plus the last message's id: a retry dedupes, a resume starts a new run.

    AG-UI names a run with ``runId`` and the platform uses it as the idempotency key, so a retry
    of the same request must reuse the same key. A resumed turn must not: the client answers a
    tool call by posting the history again, often under the same ``runId``; reusing the key would
    return the interrupted task, replay its assistant message id and make the client merge the new
    turn into the old message. The last message id changes with the turn, so the resume starts its
    own task with its own run id and message ids, while an identical retry still dedupes.
    """

    tail = messages[-1] if isinstance(messages, list) and messages else None
    if not isinstance(tail, dict):
        return run_id
    marker = str(tail.get("id") or "").strip()
    if not marker:
        return run_id
    role = str(tail.get("role") or "").strip()
    digest = sha256(f"{role}:{marker}".encode("utf-8")).hexdigest()[:12]
    return f"{run_id[: MAX_RUN_ID_CHARS - len(digest) - 1]}:{digest}"


def start_spec(*, actor, messages, forwarded_props, thread_id=None, run_id=None) -> StartSpec:
    """Resolve the allowlisted request fields; refuse anything the transport may not choose."""
    props = forwarded_props or {}
    task_type = props.get("taskType")
    if not isinstance(task_type, str) or task_type not in START_TASK_TYPES:
        raise PlatformError(
            "validation_error",
            "forwardedProps.taskType must be a chat surface",
            details={"field": "taskType", "allowed": sorted(START_TASK_TYPES)},
        )
    inputs: dict = {"message": last_user_text(messages)}
    for prop, field in (
        ("courseId", "course_id"),
        ("enrollmentId", "enrollment_id"),
        ("lessonId", "lesson_id"),
        ("blockId", "block_id"),
    ):
        value = _uuid(props.get(prop), f"forwardedProps.{prop}")
        if value is not None:
            inputs[field] = str(value)

    # A lesson turn may name the blocks it sits on, as the old lesson chat did. The adapter
    # checks they belong to the lesson, so this only narrows context, never grants it.
    raw_blocks = props.get("blockIds")
    if raw_blocks is not None:
        if not isinstance(raw_blocks, list) or len(raw_blocks) > 20:
            raise PlatformError(
                "validation_error",
                "forwardedProps.blockIds must be a list of at most 20 ids",
                details={"field": "blockIds"},
            )
        inputs["block_ids"] = [str(_uuid(item, "forwardedProps.blockIds")) for item in raw_blocks]

    turn = props.get("turn")
    if turn is not None:
        if turn not in ("adapt", "start"):
            raise PlatformError(
                "validation_error",
                "forwardedProps.turn must be adapt or start",
                details={"field": "turn"},
            )
        inputs["turn"] = turn

    # The conversation is the AG-UI thread. A lesson chat derives its own id from the
    # enrollment and lesson; when a client also sends one, ``start_task`` checks it matches.
    conversation = _uuid(props.get("conversationId"), "forwardedProps.conversationId")
    if conversation is None:
        conversation = _conversation_from_thread(actor, thread_id, task_type)
    if conversation is not None:
        inputs["conversation_id"] = str(conversation)

    raw_key = str(run_id or props.get("idempotencyKey") or "").strip()
    if not raw_key:
        raise PlatformError(
            "validation_error", "runId is required to start a run", details={"field": "runId"}
        )
    if len(raw_key) > MAX_RUN_ID_CHARS:
        raise PlatformError("validation_error", "runId is too long", details={"field": "runId"})
    idempotency_key = _turn_key(raw_key, messages)
    return StartSpec(task_type, inputs, conversation, idempotency_key)


def conversation_for(actor, spec: StartSpec) -> UUID | None:
    """The thread a start belongs to, derived the same way ``start_task`` will file it."""
    enrollment_id, lesson_id = spec.inputs.get("enrollment_id"), spec.inputs.get("lesson_id")
    if spec.task_type == "learner_chat" and enrollment_id and lesson_id:
        return lesson_conversation_id(actor, enrollment_id, lesson_id)
    return spec.conversation_id


def active_task(session, actor, conversation_id) -> AgentTask | None:
    """The owner's newest queued or running task in one thread, if any.

    A second POST for a thread that is still running attaches to that run instead of starting
    another one: a reload, a retry or a second tab must not spend twice.

    The caller holds ``lock_user`` first, so two simultaneous starts for the same person cannot
    both see "no active task" and both start one.
    """
    if conversation_id is None:
        return None
    return session.scalar(
        select(AgentTask)
        .join(Job, AgentTask.job_id == Job.id)
        .where(
            AgentTask.tenant_id == actor.tenant_id,
            AgentTask.user_id == actor.user_id,
            AgentTask.conversation_id == conversation_id,
            Job.state.in_(tasks.IN_FLIGHT_STATES),
        )
        .order_by(AgentTask.created_at.desc(), AgentTask.id)
        .limit(1)
    )


def lock_user(session, actor) -> None:
    """Serialize this person's starts, the same key ``start_task`` takes.

    Re-entrant in the same transaction, so the start path can take it before the active-task
    lookup and ``start_task`` can take it again without deadlocking.
    """
    session.execute(
        text("SELECT pg_advisory_xact_lock(hashtextextended(:scope, 0))"),
        {"scope": f"agent:{actor.tenant_id}:{actor.user_id}"},
    )


def require_user_key(session, actor, gateway) -> None:
    """Refuse a start that would not be paid by the signed-in user's own key."""
    if not getattr(gateway, "supports_resolved_turn", False) or (
        key_source(session, actor) != model_settings.USER
    ):
        raise PlatformError(
            "forbidden",
            "A personal model key is required for this chat",
            details={"reason": "user_key_required"},
        )


__all__ = [
    "MAX_RUN_ID_CHARS",
    "START_TASK_TYPES",
    "StartSpec",
    "active_task",
    "conversation_for",
    "last_user_text",
    "lock_user",
    "require_user_key",
    "start_spec",
]
