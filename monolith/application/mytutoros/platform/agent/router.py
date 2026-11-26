import threading
from uuid import UUID

from fastapi import APIRouter, Depends, Header, Query, Request, Response
from fastapi.responses import StreamingResponse
from pydantic import BaseModel, ConfigDict, Field

from mytutoros.platform.courses.service import parse_revision
from mytutoros.platform.database import session_scope
from mytutoros.platform.dependencies import check_csrf, get_session, require_actor
from mytutoros.platform.errors import PlatformError
from mytutoros.platform.identity.service import resolve_actor
from mytutoros.platform.identity.verification import require_verified_actor
from mytutoros.platform.jobs.service import JobHandler
from mytutoros.platform.ratelimit import enforce

from . import agui, agui_runs, consolidation_job, course_build, tasks
from . import proposals as proposal_service
from .conversations import get_conversation, lesson_thread, list_home_conversations
from .events import list_events, stream_frames
from .gateway import SDKGateway
from .policy import TaskInputs, TaskType

router = APIRouter(tags=["agent"])
# Proposal and conversation reads/writes live alongside the task routes but are a
# separate domain so the agent router keeps its job-handler registration.
proposals_router = APIRouter(tags=["agent"])
TASKS_PER_HOUR = 30
HOUR_SECONDS = 3600
# Concurrent live streams per user, per process. A tailing reader costs one cursor
# query per second, so the bound is about not letting one tab farm connections.
# It is not a cluster-wide limit: each process counts its own streams.
STREAMS_PER_USER = 4
# AG-UI attaches are cheap to repeat (a reconnect re-reads the log), so the bound is churn, not
# concurrency: the stream slots below still cap how many run at once.
AGUI_ATTACHES_PER_HOUR = 120
_stream_slots = {}
_stream_slots_lock = threading.Lock()


def _open_stream_slot(user_id):
    with _stream_slots_lock:
        open_now = _stream_slots.get(user_id, 0)
        if open_now >= STREAMS_PER_USER:
            return False
        _stream_slots[user_id] = open_now + 1
        return True


def _close_stream_slot(user_id):
    with _stream_slots_lock:
        open_now = _stream_slots.get(user_id, 0) - 1
        if open_now > 0:
            _stream_slots[user_id] = open_now
        else:
            _stream_slots.pop(user_id, None)


def _stream_actor(request, session):
    """The `require_actor` checks, run in a session the stream owns and closes.

    The streaming dependency cannot be `Depends(require_actor)`: that session would
    stay open (and its transaction with it) for the life of the stream. The order is the
    platform's: who is asking first, so a signed-out POST is 401 even when its CSRF header is
    missing; then the CSRF rule every unsafe method inherits. GET is exempt, so the existing
    event stream is unaffected.
    """
    tenant = request.headers.get("x-tenant-id")
    try:
        tenant = UUID(tenant) if tenant else None
    except ValueError as exc:
        raise PlatformError("validation_error") from exc
    actor = resolve_actor(session, request.cookies.get("mt_session"), tenant)
    check_csrf(request, session)
    return actor


def _resume_cursor(after_seq, last_event_id):
    """Resume from `Last-Event-ID` when the browser sends one, else from the query."""
    if not last_event_id:
        return after_seq
    try:
        resumed = int(last_event_id.split(":")[0])
    except (TypeError, ValueError):
        # A foreign id (another stream) must not fail the reconnect; replaying from
        # after_seq is harmless because the client drops seqs it has already seen.
        return after_seq
    return max(resumed, 0)


_WITHOUT_AI = "Reading, practice and planning work without it."
STATUS_MESSAGES = {
    None: "AI assistance is available.",
    "disabled": f"AI assistance is not configured. {_WITHOUT_AI}",
    "not_configured": f"AI assistance is not configured. {_WITHOUT_AI}",
    "invalid_configuration": f"AI assistance is not configured. {_WITHOUT_AI}",
    "runtime_not_ready": f"AI assistance is not available yet. {_WITHOUT_AI}",
    "probe_pending": f"Checking the AI provider. {_WITHOUT_AI}",
    "probe_failed": f"The AI provider is not available right now. {_WITHOUT_AI}",
}


class StartTask(BaseModel):
    model_config = ConfigDict(extra="forbid")
    task_type: TaskType
    inputs: TaskInputs


class AcceptProposal(BaseModel):
    model_config = ConfigDict(extra="forbid")
    op_indexes: list[int] | None = Field(default=None, max_length=200)


class AguiAttachment(BaseModel):
    """The part of AG-UI's ``RunAgentInput`` this transport reads (item 75).

    Two modes, one endpoint. With ``forwardedProps.taskId`` it attaches to that recorded task;
    without it, it starts a chat run from the last user message and the allowlisted
    ``forwardedProps`` fields (see ``agui_runs``). ``tools``, ``state`` and ``context`` are
    accepted and ignored: the agent's tools and context come from the platform, never from the
    browser. ``threadId`` names the conversation for a start; on attach it is the server's (the
    task's conversation), so a client value cannot relabel another person's thread.
    """

    model_config = ConfigDict(extra="allow", populate_by_name=True)
    #: A cap that matches the rest of the transport; parsing only reads the newest user message.
    messages: list[dict] | None = Field(default=None, max_length=200)
    thread_id: str | None = Field(default=None, alias="threadId")
    run_id: str | None = Field(default=None, alias="runId")
    forwarded_props: dict | None = Field(default=None, alias="forwardedProps")


@router.get("/agent/status")
def status(
    request: Request,
    session=Depends(get_session),
    actor=Depends(require_verified_actor),
):
    gateway = getattr(request.app.state, "agent_gateway", SDKGateway())
    # Per actor: a saved member/workspace key admits a run (see `require_startable`), so the
    # learner must not be told the agent is offline when only the platform key is missing.
    status_for = getattr(gateway, "status_for", None)
    state = status_for(session, actor) if status_for else gateway.status()
    return {
        **state,
        "tools_enabled": True,
        "review_required": True,
        "message": STATUS_MESSAGES.get(state["reason"], STATUS_MESSAGES["not_configured"]),
    }


@router.post("/agent/tasks", status_code=202)
def start(
    body: StartTask,
    request: Request,
    idempotency_key: str = Header(alias="Idempotency-Key"),
    session=Depends(get_session),
    actor=Depends(require_verified_actor),
):
    gateway = getattr(request.app.state, "agent_gateway", SDKGateway())
    # A disabled agent refuses before the rate limit, so no request counts against a store
    # that is not needed.
    gateway.policy.require_available()
    limiter = request.app.state.rate_limiter
    if limiter is None:
        raise PlatformError(
            "service_unavailable",
            "Rate limit store is not configured",
            details={"reason": "rate_limit_store_missing"},
        )
    enforce(limiter, f"agent-task:{actor.user_id}", TASKS_PER_HOUR, HOUR_SECONDS)
    return tasks.start_task(
        session,
        actor,
        body.task_type,
        body.inputs.model_dump(mode="json"),
        idempotency_key,
        gateway,
    )


@router.get("/agent/tasks/{task_id}")
def get(task_id: UUID, session=Depends(get_session), actor=Depends(require_actor)):
    return tasks.get_task(session, actor, task_id)


@router.get("/agent/tasks/{task_id}/events")
def events(
    task_id: UUID,
    after_seq: int = 0,
    limit: int = 200,
    session=Depends(get_session),
    actor=Depends(require_actor),
):
    return list_events(session, actor, task_id, after_seq, limit)


@router.get("/agent/tasks/{task_id}/stream")
def stream(
    task_id: UUID,
    request: Request,
    after_seq: int = 0,
    last_event_id: str | None = Header(default=None, alias="Last-Event-ID"),
):
    """Tail the task's event log over SSE, resuming from the last seq the client read.

    Ownership is checked before the response starts, so another user's task is the
    same `not_found` JSON error the events route returns. After that each tick opens
    its own short session and reuses `list_events`, which keeps the tenant check and
    the redaction boundary in one place.
    """
    cursor = _resume_cursor(after_seq, last_event_id)
    if cursor < 0:
        raise PlatformError("validation_error", "Invalid event cursor")
    session_factory = request.app.state.session_factory
    registry = request.app.state.registry
    with session_scope(session_factory) as session:
        session.info["platform_registry"] = registry
        actor = _stream_actor(request, session)
        tasks.owned(session, actor, task_id)
    if not _open_stream_slot(actor.user_id):
        raise PlatformError("rate_limited", "Too many open task streams")

    def read_page(from_seq):
        with session_scope(session_factory) as tick:
            tick.info["platform_registry"] = registry
            return list_events(tick, actor, task_id, from_seq)

    def frames():
        try:
            yield from stream_frames(read_page, cursor)
        except PlatformError:
            # The session or the membership changed under the stream. The client's
            # polling fallback re-reads and gets the same refusal as JSON.
            return
        finally:
            _close_stream_slot(actor.user_id)

    return StreamingResponse(
        frames(),
        media_type="text/event-stream",
        headers={
            # Proxies must not cache or buffer a stream; Next only rewrites the path.
            "Cache-Control": "no-cache, no-transform",
            "X-Accel-Buffering": "no",
        },
    )


@router.post("/agent/agui")
def agui_attach(body: AguiAttachment, request: Request):
    """Start or attach to a chat run and stream it as AG-UI events.

    With ``forwardedProps.taskId`` this is the PR 1 attach path: a second read of that task's
    log, with the same ownership check, stream slots and events as the SSE route. Without it,
    the run input starts a normal platform chat task (``agui_runs``): a thread that is still
    queued or running is attached instead of started twice, and a start is BYOK-only, paid by
    the signed-in user's own key. In both modes the wall-clock cap closes with
    ``RUN_ERROR stream_timeout`` so the client attaches again instead of believing it finished.
    """
    settings = request.app.state.settings
    if not settings.agent_agui_enabled:
        # Hidden, not forbidden: a deployment that has not adopted AG-UI should not advertise it.
        raise PlatformError("not_found")
    limiter = request.app.state.rate_limiter
    if limiter is None:
        raise PlatformError(
            "service_unavailable",
            "Rate limit store is not configured",
            details={"reason": "rate_limit_store_missing"},
        )
    session_factory = request.app.state.session_factory
    registry = request.app.state.registry
    gateway = getattr(request.app.state, "agent_gateway", SDKGateway())
    with session_scope(session_factory) as session:
        session.info["platform_registry"] = registry
        # Who is asking comes before what they are asking for: a signed-out POST is 401 whether
        # or not its body is well formed.
        actor = _stream_actor(request, session)
        props = body.forwarded_props or {}
        raw_task_id = props.get("taskId")
        if raw_task_id is not None:
            task_id = _agui_task_id(raw_task_id)
            row = tasks.owned(session, actor, task_id)
            thread_id = str(row.conversation_id or row.id)
            enforce(limiter, f"agent-agui:{actor.user_id}", AGUI_ATTACHES_PER_HOUR, HOUR_SECONDS)
        else:
            gateway.policy.require_available()
            spec = agui_runs.start_spec(
                actor=actor,
                messages=body.messages,
                forwarded_props=body.forwarded_props,
                thread_id=body.thread_id,
                run_id=body.run_id,
            )
            conversation_id = agui_runs.conversation_for(actor, spec)
            agui_runs.lock_user(session, actor)
            active = agui_runs.active_task(session, actor, conversation_id)
            if active is not None:
                # A reload, retry or second tab must not spend twice on the same thread.
                task_id = active.id
                thread_id = str(active.conversation_id or active.id)
                enforce(
                    limiter, f"agent-agui:{actor.user_id}", AGUI_ATTACHES_PER_HOUR, HOUR_SECONDS
                )
            else:
                agui_runs.require_user_key(session, actor, gateway)
                enforce(limiter, f"agent-task:{actor.user_id}", TASKS_PER_HOUR, HOUR_SECONDS)
                view = tasks.start_task(
                    session,
                    actor,
                    spec.task_type,
                    spec.inputs,
                    spec.idempotency_key,
                    gateway,
                )
                task_id = UUID(view["id"])
                thread_id = view.get("conversation_id") or str(task_id)
    if not _open_stream_slot(actor.user_id):
        raise PlatformError("rate_limited", "Too many open task streams")

    def read_page(from_seq):
        with session_scope(session_factory) as tick:
            tick.info["platform_registry"] = registry
            return list_events(tick, actor, task_id, from_seq)

    def frames():
        try:
            yield from agui.frames(read_page, task_id, thread_id=thread_id)
        finally:
            _close_stream_slot(actor.user_id)

    return StreamingResponse(
        frames(),
        media_type="text/event-stream",
        headers={
            "Cache-Control": "no-cache, no-transform",
            "X-Accel-Buffering": "no",
        },
    )


def _agui_task_id(raw) -> UUID:
    if not isinstance(raw, str) or not raw.strip():
        raise PlatformError(
            "validation_error",
            "forwardedProps.taskId is not an id",
            details={"field": "taskId"},
        )
    try:
        return UUID(raw)
    except ValueError as exc:
        raise PlatformError(
            "validation_error",
            "forwardedProps.taskId is not an id",
            details={"field": "taskId"},
        ) from exc


@router.post("/agent/tasks/{task_id}/cancel")
def cancel(task_id: UUID, session=Depends(get_session), actor=Depends(require_actor)):
    return tasks.cancel_task(session, actor, task_id)


@router.post("/agent/courses/{course_id}/build", status_code=202)
def start_course_build(
    course_id: UUID,
    request: Request,
    idempotency_key: str = Header(alias="Idempotency-Key"),
    session=Depends(get_session),
    actor=Depends(require_verified_actor),
):
    """Fill in the content of a course the caller created. Refused while a build already runs."""
    gateway = getattr(request.app.state, "agent_gateway", SDKGateway())
    gateway.policy.require_available()
    limiter = request.app.state.rate_limiter
    if limiter is None:
        raise PlatformError(
            "service_unavailable",
            "Rate limit store is not configured",
            details={"reason": "rate_limit_store_missing"},
        )
    enforce(limiter, f"agent-task:{actor.user_id}", TASKS_PER_HOUR, HOUR_SECONDS)
    return course_build.start_build(session, actor, course_id, idempotency_key)


@router.get("/agent/courses/{course_id}/build")
def latest_course_build(
    course_id: UUID, session=Depends(get_session), actor=Depends(require_actor)
):
    """The newest build of a course the caller created, or ``null``."""
    return {"build": course_build.latest_build(session, actor, course_id)}


@proposals_router.get("/courses/{course_id}/proposals")
def list_course_proposals(
    course_id: UUID,
    status: str = Query("pending"),
    session=Depends(get_session),
    actor=Depends(require_actor),
):
    return proposal_service.list_proposals(session, actor, course_id, status)


@proposals_router.post("/proposals/{proposal_id}/accept")
def accept_proposal(
    proposal_id: UUID,
    response: Response,
    body: AcceptProposal | None = None,
    if_match: str | None = Header(None),
    session=Depends(get_session),
    actor=Depends(require_actor),
):
    # A create-course proposal has no revision to guard; an op proposal without one is still
    # refused by the revision check inside ``accept_proposal``.
    expected = parse_revision(if_match) if if_match is not None else None
    result = proposal_service.accept_proposal(
        session,
        actor,
        proposal_id,
        body.op_indexes if body is not None else None,
        expected,
    )
    if result.get("stale"):
        response.status_code = 409
    return result


@proposals_router.post("/proposals/{proposal_id}/discard")
def discard_proposal(
    proposal_id: UUID,
    session=Depends(get_session),
    actor=Depends(require_actor),
):
    return proposal_service.discard_proposal(session, actor, proposal_id)


@proposals_router.get("/agent/home/conversations")
def home_conversations(
    limit: int = Query(20, ge=1, le=50),
    session=Depends(get_session),
    actor=Depends(require_actor),
):
    return list_home_conversations(session, actor, limit)


@proposals_router.get("/agent/lesson-threads/{enrollment_id}/{lesson_id}")
def lesson_thread_turns(
    enrollment_id: UUID,
    lesson_id: UUID,
    session=Depends(get_session),
    actor=Depends(require_actor),
):
    return lesson_thread(session, actor, enrollment_id, lesson_id)


@proposals_router.get("/agent/conversations/{conversation_id}")
def conversation(
    conversation_id: UUID,
    session=Depends(get_session),
    actor=Depends(require_actor),
):
    return get_conversation(session, actor, conversation_id)


def register(
    registry, *, gateway=None, factory=None, storage=None, scanner=None, deletion_ledger=None
):
    # Settings and key routes are registered with the agent domain but live in their own module:
    # they must work while the agent is off, so they never touch the gateway.
    from . import settings_router

    settings_router.register(registry)
    gateway = gateway or SDKGateway()
    registry.register_domain(
        "agent",
        router,
        {
            "agent_task": tasks.resolve_task,
            "memory_subject": consolidation_job.resolve_memory_subject,
        },
        {
            tasks.JOB_KIND: JobHandler(
                "agent.run",
                tasks.task_handler(gateway, factory, registry, storage, scanner, deletion_ledger),
            ),
            consolidation_job.JOB_KIND: JobHandler(
                "agent.run", consolidation_job.consolidation_handler(gateway, deletion_ledger)
            ),
            course_build.JOB_KIND: JobHandler(
                "agent.run",
                course_build.course_build_handler(
                    gateway, factory, registry, storage, scanner, deletion_ledger
                ),
            ),
        },
    )
    registry.register_domain("agent_proposals", proposals_router)
