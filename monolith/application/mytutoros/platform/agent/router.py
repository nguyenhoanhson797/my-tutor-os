from uuid import UUID

from fastapi import APIRouter, Depends, Header, Query, Request, Response
from pydantic import BaseModel, ConfigDict, Field

from mytutoros.platform.courses.service import parse_revision
from mytutoros.platform.dependencies import get_session, require_actor
from mytutoros.platform.errors import PlatformError
from mytutoros.platform.identity.verification import require_verified_actor
from mytutoros.platform.jobs.service import JobHandler
from mytutoros.platform.ratelimit import enforce

from . import consolidation_job, tasks
from . import proposals as proposal_service
from .conversations import get_conversation, lesson_thread, list_home_conversations
from .events import list_events
from .gateway import SDKGateway
from .policy import TaskInputs, TaskType

router = APIRouter(tags=["agent"])
# Proposal and conversation reads/writes live alongside the task routes but are a
# separate domain so the agent router keeps its job-handler registration.
proposals_router = APIRouter(tags=["agent"])
TASKS_PER_HOUR = 30
HOUR_SECONDS = 3600


def agent_surface_enabled(request: Request):
    """Refuse to start agent work while PLATFORM_AGENT_ENABLED is false.

    The launch kill switch. It guards the routes that can begin a model turn: `POST /agent/tasks`
    and, through `AgentPolicy.require_available()`, every worker turn. Read routes stay open on
    purpose: they serve already-stored rows, never call a provider, and the UI needs them to show
    what happened while the agent was on. `status` stays open so the UI can say why the feature
    is unavailable. Fails closed when the app has no gateway: a missing gateway is not permission.
    """
    gateway = getattr(request.app.state, "agent_gateway", None) or SDKGateway()
    gateway.policy.require_available()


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


@router.get("/agent/status")
def status(request: Request, actor=Depends(require_verified_actor)):
    gateway = getattr(request.app.state, "agent_gateway", SDKGateway())
    state = gateway.status()
    return {
        **state,
        "tools_enabled": True,
        "review_required": True,
        "message": STATUS_MESSAGES.get(state["reason"], STATUS_MESSAGES["not_configured"]),
    }


@router.post("/agent/tasks", status_code=202, dependencies=[Depends(agent_surface_enabled)])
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


@router.post("/agent/tasks/{task_id}/cancel")
def cancel(task_id: UUID, session=Depends(get_session), actor=Depends(require_actor)):
    return tasks.cancel_task(session, actor, task_id)


@proposals_router.get(
    "/courses/{course_id}/proposals"
)
def list_course_proposals(
    course_id: UUID,
    status: str = Query("pending"),
    session=Depends(get_session),
    actor=Depends(require_actor),
):
    return proposal_service.list_proposals(session, actor, course_id, status)


@proposals_router.post(
    "/proposals/{proposal_id}/accept"
)
def accept_proposal(
    proposal_id: UUID,
    response: Response,
    body: AcceptProposal | None = None,
    if_match: str | None = Header(None),
    session=Depends(get_session),
    actor=Depends(require_actor),
):
    expected = parse_revision(if_match)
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


@proposals_router.post(
    "/proposals/{proposal_id}/discard"
)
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


@proposals_router.get(
    "/agent/conversations/{conversation_id}"
)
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
        },
    )
    registry.register_domain("agent_proposals", proposals_router)
