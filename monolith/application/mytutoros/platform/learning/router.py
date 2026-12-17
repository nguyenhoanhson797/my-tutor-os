from uuid import UUID

from fastapi import APIRouter, Depends, Header, Query

from mytutoros.platform.dependencies import get_actor, get_session

from . import activity, service
from . import lesson_bootstrap as lesson_bootstrap_service
from . import today as today_service
from .schemas import AttemptInput, EnrollInput, NoteInput, ProgressInput, UpgradeInput

router = APIRouter(tags=["learning"])


@router.get("/me/streak")
def streak(actor=Depends(get_actor), session=Depends(get_session)):
    return activity.streak(session, actor)


@router.get("/me/today")
def me_today(actor=Depends(get_actor), session=Depends(get_session)):
    return today_service.today(session, actor)


@router.get("/recommendations")
def recommendations(actor=Depends(get_actor), session=Depends(get_session)):
    return activity.recommendations(session, actor)


@router.post("/enrollments", status_code=201)
def enroll(
    body: EnrollInput,
    actor=Depends(get_actor),
    session=Depends(get_session),
    idempotency_key: str = Header(alias="Idempotency-Key"),
):
    return service.enroll(session, actor, body.release_id, idempotency_key)


@router.get("/enrollments")
def library(
    limit: int = Query(default=25, ge=1, le=100),
    cursor: str | None = None,
    summary: bool = False,
    actor=Depends(get_actor),
    session=Depends(get_session),
):
    return service.list_enrollments(session, actor, limit, cursor, summary)


@router.get("/enrollments/{enrollment_id}")
def enrollment(enrollment_id: UUID, actor=Depends(get_actor), session=Depends(get_session)):
    return service.get_enrollment(session, actor, enrollment_id)


@router.get("/enrollments/{enrollment_id}/lessons/{lesson_id}")
def lesson(
    enrollment_id: UUID, lesson_id: UUID, actor=Depends(get_actor), session=Depends(get_session)
):
    return service.get_lesson(session, actor, enrollment_id, lesson_id)


@router.get("/enrollments/{enrollment_id}/lessons/{lesson_id}/bootstrap")
def lesson_bootstrap(
    enrollment_id: UUID, lesson_id: UUID, actor=Depends(get_actor), session=Depends(get_session)
):
    """The lesson page in one read (item 472 slice 2): enrollment, release, reader,
    attempts, notes, thread and settings, each scoped and shaped as its own route."""
    return lesson_bootstrap_service.lesson_bootstrap(session, actor, enrollment_id, lesson_id)


@router.put("/enrollments/{enrollment_id}/progress")
def progress(
    enrollment_id: UUID,
    body: ProgressInput,
    actor=Depends(get_actor),
    session=Depends(get_session),
    idempotency_key: str = Header(alias="Idempotency-Key"),
):
    return service.save_progress(
        session,
        actor,
        enrollment_id,
        body.lesson_id,
        body.model_dump(mode="json", exclude={"lesson_id"}),
        idempotency_key,
    )


@router.post("/enrollments/{enrollment_id}/attempts")
def attempt(
    enrollment_id: UUID,
    body: AttemptInput,
    actor=Depends(get_actor),
    session=Depends(get_session),
    idempotency_key: str = Header(alias="Idempotency-Key"),
):
    return service.submit_attempt(
        session, actor, enrollment_id, body.lesson_id, body.block_id, body.response, idempotency_key
    )


@router.get("/enrollments/{enrollment_id}/attempts")
def attempts(
    enrollment_id: UUID,
    lesson_id: UUID,
    block_id: UUID | None = None,
    limit: int = Query(default=25, ge=1, le=100),
    cursor: str | None = None,
    actor=Depends(get_actor),
    session=Depends(get_session),
):
    return service.list_attempts(session, actor, enrollment_id, lesson_id, block_id, limit, cursor)


@router.get("/enrollments/{enrollment_id}/notes/{block_id}")
def read_note(
    enrollment_id: UUID, block_id: UUID, actor=Depends(get_actor), session=Depends(get_session)
):
    return service.note(session, actor, enrollment_id, block_id)


@router.put("/enrollments/{enrollment_id}/notes/{block_id}")
def write_note(
    enrollment_id: UUID,
    block_id: UUID,
    body: NoteInput,
    actor=Depends(get_actor),
    session=Depends(get_session),
):
    return service.note(session, actor, enrollment_id, block_id, body.model_dump())


@router.post("/enrollments/{enrollment_id}/upgrade-preview")
def preview_upgrade(
    enrollment_id: UUID, body: UpgradeInput, actor=Depends(get_actor), session=Depends(get_session)
):
    return service.upgrade_preview(
        session,
        actor,
        enrollment_id,
        body.release_id,
        {str(k): str(v) for k, v in body.mapping.items()},
    )


@router.post("/enrollments/{enrollment_id}/upgrade")
def upgrade(
    enrollment_id: UUID,
    body: UpgradeInput,
    actor=Depends(get_actor),
    session=Depends(get_session),
    idempotency_key: str = Header(alias="Idempotency-Key"),
):
    return service.upgrade(
        session,
        actor,
        enrollment_id,
        body.release_id,
        {str(k): str(v) for k, v in body.mapping.items()},
        idempotency_key,
    )


def register(registry):
    registry.register_domain("learning", router, {"enrollment": service.resolve_enrollment}, {})
