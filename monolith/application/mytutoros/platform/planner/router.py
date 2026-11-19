from uuid import UUID

from fastapi import APIRouter, Depends, Header, Response

from mytutoros.platform.dependencies import get_session, require_actor
from mytutoros.platform.errors import PlatformError
from mytutoros.platform.jobs.service import JobHandler
from mytutoros.platform.mastery.service import mastery_view
from mytutoros.platform.memory import lesson_settings, notes, onboarding
from mytutoros.platform.memory import service as memory
from mytutoros.platform.memory.models import MemoryFact

from . import service
from .models import Goal, LearningPlan
from .schemas import (
    GoalInput,
    GoalPatch,
    LessonSettingsInput,
    MemoryInput,
    NoteInput,
    OnboardingInput,
    PlanEdit,
    PreferencesInput,
    ProfileInput,
    ProposalInput,
)

router = APIRouter(tags=["planner"])


def expected_revision(if_match):
    if (
        not if_match
        or len(if_match) < 3
        or not if_match.startswith('"')
        or not if_match.endswith('"')
    ):
        raise PlatformError("validation_error", "If-Match revision is required")
    try:
        value = int(if_match[1:-1])
        if value < 1:
            raise ValueError()
        return value
    except ValueError:
        raise PlatformError("validation_error") from None


@router.get("/goals")
def goals(
    limit: int = 25,
    cursor: str | None = None,
    actor=Depends(require_actor),
    session=Depends(get_session),
):
    return service.list_owned(session, actor, Goal, limit, cursor)


@router.post("/goals", status_code=201)
def create_goal(data: GoalInput, actor=Depends(require_actor), session=Depends(get_session)):
    return service.create_goal(session, actor, data.model_dump())


@router.patch("/goals/{goal_id}")
def edit_goal(
    goal_id: UUID,
    data: GoalPatch,
    if_match: str | None = Header(default=None),
    actor=Depends(require_actor),
    session=Depends(get_session),
):
    return service.edit_goal(
        session, actor, goal_id, expected_revision(if_match), data.model_dump(exclude_none=True)
    )


@router.post("/goals/{goal_id}/proposals", status_code=201)
def propose(
    goal_id: UUID, data: ProposalInput, actor=Depends(require_actor), session=Depends(get_session)
):
    return service.propose_plan(
        session, actor, goal_id, data.model_dump(mode="json")["availability"]
    )


@router.get("/plans")
def plans(
    limit: int = 25,
    cursor: str | None = None,
    actor=Depends(require_actor),
    session=Depends(get_session),
):
    return service.list_owned(session, actor, LearningPlan, limit, cursor)


@router.get("/plans/today")
def plans_today(actor=Depends(require_actor), session=Depends(get_session)):
    return service.plans_today(session, actor)


@router.get("/plans/{plan_id}")
def plan(
    plan_id: UUID, response: Response, actor=Depends(require_actor), session=Depends(get_session)
):
    row = service.owned(session, actor, LearningPlan, plan_id)
    goal = service.owned(session, actor, Goal, row.goal_id)
    service._enrollment(session, actor, goal.enrollment_id)
    response.headers["ETag"] = f'"{row.revision}"'
    return service.view(row)


@router.post("/plans/{plan_id}/accept")
def accept(
    plan_id: UUID,
    if_match: str | None = Header(default=None),
    idempotency_key: str = Header(alias="Idempotency-Key"),
    actor=Depends(require_actor),
    session=Depends(get_session),
):
    return service.accept_plan(
        session, actor, plan_id, expected_revision(if_match), idempotency_key
    )


@router.patch("/plans/{plan_id}")
def edit_plan(
    plan_id: UUID,
    data: PlanEdit,
    if_match: str | None = Header(default=None),
    actor=Depends(require_actor),
    session=Depends(get_session),
):
    return service.edit_plan(
        session, actor, plan_id, expected_revision(if_match), data.model_dump(exclude_none=True)
    )


@router.get("/learning-profile")
def profile(response: Response, actor=Depends(require_actor), session=Depends(get_session)):
    result = service.profile(session, actor)
    response.headers["ETag"] = f'"{result["revision"]}"'
    return result


@router.put("/learning-profile")
def save_profile(
    data: ProfileInput,
    if_match: str | None = Header(default=None),
    actor=Depends(require_actor),
    session=Depends(get_session),
):
    return service.profile(
        session, actor, data.model_dump(mode="json"), expected_revision(if_match)
    )


@router.get("/mastery")
def mastery(
    enrollment_id: UUID | None = None, actor=Depends(require_actor), session=Depends(get_session)
):
    return mastery_view(session, actor, enrollment_id)


@router.get("/onboarding")
def get_onboarding(actor=Depends(require_actor), session=Depends(get_session)):
    return onboarding.onboarding_view(session, actor)


@router.put("/onboarding")
def put_onboarding(
    data: OnboardingInput, actor=Depends(require_actor), session=Depends(get_session)
):
    return onboarding.finish_onboarding(
        session,
        actor,
        state=data.state,
        pace=data.pace.model_dump() if data.pace else None,
        tutor_lead=data.tutor_lead,
    )


@router.get("/lesson-settings")
def get_lesson_settings(actor=Depends(require_actor), session=Depends(get_session)):
    return lesson_settings.settings_view(session, actor)


@router.put("/lesson-settings")
def put_lesson_settings(
    data: LessonSettingsInput, actor=Depends(require_actor), session=Depends(get_session)
):
    return lesson_settings.save_settings(session, actor, view=data.view, lead=data.lead)


@router.get("/memory/export")
def export_memory(actor=Depends(require_actor), session=Depends(get_session)):
    return memory.export_memory(session, actor)


@router.get("/memory/preferences")
def preferences(actor=Depends(require_actor), session=Depends(get_session)):
    return memory.preferences(session, actor)


@router.put("/memory/preferences")
def save_preferences(
    data: PreferencesInput, actor=Depends(require_actor), session=Depends(get_session)
):
    return memory.preferences(session, actor, data.personalization)


@router.get("/memory/notes")
def memory_notes(actor=Depends(require_actor), session=Depends(get_session)):
    return {"items": notes.list_notes(session, actor)}


@router.patch("/memory/notes/{note_id}")
def correct_note(
    note_id: UUID,
    data: NoteInput,
    if_match: str | None = Header(default=None),
    actor=Depends(require_actor),
    session=Depends(get_session),
):
    return notes.correct_note(session, actor, note_id, expected_revision(if_match), data.text)


@router.delete("/memory/notes/{note_id}", status_code=204)
def delete_note(note_id: UUID, actor=Depends(require_actor), session=Depends(get_session)):
    notes.delete_note(session, actor, note_id)
    return Response(status_code=204)


@router.delete("/memory")
def delete_all_memory(actor=Depends(require_actor), session=Depends(get_session)):
    return memory.delete_all_memory(session, actor)


@router.get("/memory")
def memories(
    limit: int = 25,
    cursor: str | None = None,
    actor=Depends(require_actor),
    session=Depends(get_session),
):
    return service.list_owned(session, actor, MemoryFact, limit, cursor)


@router.post("/memory", status_code=201)
def create_memory(data: MemoryInput, actor=Depends(require_actor), session=Depends(get_session)):
    return memory.create_memory(session, actor, data.model_dump())


@router.patch("/memory/{memory_id}")
def correct_memory(
    memory_id: UUID,
    data: MemoryInput,
    if_match: str | None = Header(default=None),
    actor=Depends(require_actor),
    session=Depends(get_session),
):
    return memory.correct_memory(
        session, actor, memory_id, expected_revision(if_match), data.model_dump()
    )


@router.delete("/memory/{memory_id}", status_code=204)
def delete_memory(memory_id: UUID, actor=Depends(require_actor), session=Depends(get_session)):
    memory.delete_memory(session, actor, memory_id)
    return Response(status_code=204)


def register(registry):
    from mytutoros.platform.events.consumers.planner import JOB_KIND, handle_job

    registry.register_domain(
        "planner",
        router,
        {"goal": service.resolve_goal},
        {JOB_KIND: JobHandler("learning.read", handle_job)},
    )
