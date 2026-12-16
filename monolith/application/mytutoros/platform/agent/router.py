import queue
import threading
from uuid import UUID

from fastapi import APIRouter, Depends, Header, Query, Request, Response
from fastapi.responses import StreamingResponse
from pydantic import BaseModel, ConfigDict, Field

from mytutoros.platform.courses.service import parse_revision
from mytutoros.platform.database import session_scope
from mytutoros.platform.dependencies import get_session, require_actor
from mytutoros.platform.errors import PlatformError
from mytutoros.platform.identity.service import resolve_actor
from mytutoros.platform.identity.verification import require_verified_actor
from mytutoros.platform.jobs.service import JobHandler
from mytutoros.platform.ratelimit import enforce

from . import activity, consolidation_job, course_build, tasks
from . import proposals as proposal_service
from .conversations import get_conversation, lesson_thread, list_home_conversations
from .events import list_events, run_summary, stream_frames
from .gateway import STATUS_MESSAGES, SDKGateway
from .policy import TaskInputs, TaskType

router = APIRouter(tags=["agent"])
# Proposal and conversation reads/writes live alongside the task routes but are a
# separate domain so the agent router keeps its job-handler registration.
proposals_router = APIRouter(tags=["agent"])
TASKS_PER_HOUR = 30
HOUR_SECONDS = 3600
# Concurrent live streams per user, per process. A tailing reader mostly waits on
# NOTIFY (item 479) and falls back to one cursor query per second, so the bound is
# about not letting one tab farm connections and listener threads.
# It is not a cluster-wide limit: each process counts its own streams.
STREAMS_PER_USER = 4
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
    stay open (and its transaction with it) for the life of the stream.
    """
    tenant = request.headers.get("x-tenant-id")
    try:
        tenant = UUID(tenant) if tenant else None
    except ValueError as exc:
        raise PlatformError("validation_error") from exc
    return resolve_actor(session, request.cookies.get("mt_session"), tenant)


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


class StartTask(BaseModel):
    model_config = ConfigDict(extra="forbid")
    task_type: TaskType
    inputs: TaskInputs


class AcceptProposal(BaseModel):
    model_config = ConfigDict(extra="forbid")
    op_indexes: list[int] | None = Field(default=None, max_length=200)


@router.get("/agent/status")
def status(
    request: Request,
    session=Depends(get_session),
    actor=Depends(require_verified_actor),
    profile_id: str | None = Query(default=None, max_length=64),
    model_id: str | None = Query(default=None, max_length=200),
):
    gateway = getattr(request.app.state, "agent_gateway", SDKGateway())
    # Per actor: a saved member/workspace key admits a run (see `require_startable`), so the
    # learner must not be told the agent is offline when only the platform key is missing.
    status_for = getattr(gateway, "status_for", None)
    # A conversation may name its own pinned profile and model: the answer is then for the profile
    # its run would use. Without the query, the saved layers answer as before.
    conversation_model = (
        {"profile_id": profile_id, "model_id": model_id or ""} if profile_id else None
    )
    state = status_for(session, actor, conversation_model) if status_for else gateway.status()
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


@router.get("/agent/tasks/{task_id}/summary")
def summary(task_id: UUID, session=Depends(get_session), actor=Depends(require_actor)):
    """The run's cold-start numbers: status, lessons (or one turn), tokens and cost."""
    return run_summary(session, actor, task_id)


def _require_activity_enabled(request):
    settings = getattr(request.app.state, "settings", None)
    if settings is None:
        from mytutoros.platform.config import PlatformSettings

        settings = PlatformSettings()
    if not settings.agent_activity_enabled:
        raise PlatformError("not_found")


@router.get("/agent/activity/sessions")
def activity_sessions(
    request: Request,
    mode: list[str] = Query(default=[]),
    status: list[str] = Query(default=[]),
    course_id: str | None = None,
    lesson_id: str | None = None,
    block_id: str | None = None,
    q: str = "",
    cursor: str | None = None,
    limit: int = 20,
    session=Depends(get_session),
    actor=Depends(require_actor),
):
    """Activity history sessions (item 79): one row per conversation/build, newest first."""
    _require_activity_enabled(request)
    return activity.list_sessions(
        session,
        actor,
        mode=mode,
        status=status,
        course_id=course_id,
        lesson_id=lesson_id,
        block_id=block_id,
        q=q,
        cursor=cursor,
        limit=limit,
    )


@router.get("/agent/activity/sessions/{session_id}/events")
def activity_session_events(
    session_id: str,
    request: Request,
    cursor: str | None = None,
    task_id: UUID | None = None,
    after_seq: int | None = None,
    kinds: str = "",
    q: str = "",
    limit: int = 200,
    session=Depends(get_session),
    actor=Depends(require_actor),
):
    """One session's events across its tasks: ``(task time, seq)`` order, page cursor."""
    _require_activity_enabled(request)
    return activity.session_events(
        session,
        actor,
        session_id,
        cursor=cursor,
        task_id=task_id,
        after_seq=after_seq,
        kinds=[kind for kind in kinds.split(",") if kind],
        q=q,
        limit=limit,
    )


def _stream_wake(request, task_id, job_id):
    """Wake a stream generator the moment its task log or job state changes.

    Returns ``(wait, close)``: ``wait(seconds)`` blocks until a matching
    notification arrives or the budget passes (a timeout is a normal fallback
    tick, so the ownership re-check cadence is preserved), and ``close`` releases
    the listener connection and thread. When PostgreSQL notifications are
    unavailable (no server, unreachable DSN, listen refused) the pair degrades to
    ``(None, noop)`` and the stream polls exactly as before.
    """
    try:
        import psycopg
        from sqlalchemy.engine import make_url

        url = make_url(request.app.state.settings.database_url)
        dsn = url.set(drivername="postgresql").render_as_string(hide_password=False)
        connection = psycopg.connect(dsn, autocommit=True, connect_timeout=5)
        connection.execute("LISTEN mtos_task_events")
        connection.execute("LISTEN mtos_job_done")
    except Exception:
        return None, lambda: None
    wakes = queue.Queue(maxsize=1)
    wanted = {str(task_id), str(job_id)}

    def listen():
        try:
            for notify in connection.notifies():
                if notify.payload in wanted:
                    try:
                        wakes.put_nowait(True)
                    except queue.Full:
                        pass  # coalesce: one pending wake already means "re-read"
        except Exception:
            return

    thread = threading.Thread(target=listen, daemon=True, name="task-stream-listen")
    thread.start()

    def wait(timeout):
        try:
            wakes.get(timeout=timeout)
        except queue.Empty:
            pass

    def close():
        try:
            connection.close()
        except Exception:
            pass
        thread.join(timeout=1)

    return wait, close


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
        owned_row = tasks.owned(session, actor, task_id)
    if not _open_stream_slot(actor.user_id):
        raise PlatformError("rate_limited", "Too many open task streams")

    def read_page(from_seq):
        with session_scope(session_factory) as tick:
            tick.info["platform_registry"] = registry
            return list_events(tick, actor, task_id, from_seq)

    def frames():
        wait, close_wake = _stream_wake(request, task_id, owned_row.job_id)
        try:
            yield from stream_frames(read_page, cursor, wake=wait)
        except PlatformError:
            # The session or the membership changed under the stream. The client's
            # polling fallback re-reads and gets the same refusal as JSON.
            return
        finally:
            close_wake()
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
    from . import agent_settings_router, backends_router, providers_router, settings_router

    settings_router.register(registry)
    # Per-mode/per-agent settings (item 77 slice B): every route answers 404 while
    # PLATFORM_AGENT_AGENT_SETTINGS_ENABLED is off, so registering it changes nothing
    # until the flag flips.
    agent_settings_router.register(registry)
    # Backend detection is read-only and independent of the agent switch; the route's own
    # PLATFORM_AGENT_BACKENDS_ENABLED flag answers 404 until it is turned on.
    backends_router.register(registry)
    # Personal provider profiles (R1b): the member's own named providers and their models. They
    # are configuration that a turn reads, so they register with the rest and never touch the
    # gateway.
    providers_router.register(registry)
    # Workspace skills are the same kind of surface: configuration that a turn reads. Register
    # here so the routes exist with the rest of the agent's, and never touch the gateway.
    from . import skills_router

    skills_router.register(registry)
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
