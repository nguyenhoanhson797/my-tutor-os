from uuid import UUID

from fastapi import APIRouter, Depends, Header, Query, Request, Response

from mytutoros.platform.courses import service
from mytutoros.platform.courses.schemas import CourseInput, CoursePatch, DraftOpsInput
from mytutoros.platform.dependencies import get_session, require_actor
from mytutoros.platform.errors import PlatformError
from mytutoros.platform.identity.verification import require_verified_actor
from mytutoros.platform.ratelimit import enforce

router = APIRouter(tags=["courses"])
OPS_PER_MINUTE = 120


@router.get("/courses")
def list_courses(
    limit: int = Query(25, ge=1, le=100),
    cursor: str | None = None,
    session=Depends(get_session),
    actor=Depends(require_actor),
):
    return service.list_courses(session, actor, limit, cursor)


@router.post("/courses", status_code=201)
def create_course(
    body: CourseInput,
    response: Response,
    session=Depends(get_session),
    actor=Depends(require_actor),
):
    result = service.create_course(session, actor, body.model_dump(mode="json", exclude_none=True))
    response.headers["ETag"] = f'"{result["revision"]}"'
    return result


@router.get("/courses/accessible")
def list_accessible_courses(
    limit: int = Query(25, ge=1, le=100),
    cursor: str | None = None,
    session=Depends(get_session),
    actor=Depends(require_actor),
):
    return service.list_accessible_courses(session, actor, limit, cursor)


@router.get("/courses/{course_id}")
def get_course(
    course_id: UUID, response: Response, session=Depends(get_session), actor=Depends(require_actor)
):
    result = service.get_draft(session, actor, course_id)
    response.headers["ETag"] = f'"{result["revision"]}"'
    return result


@router.get("/courses/{course_id}/preview")
def preview_course(
    course_id: UUID,
    lesson_id: UUID | None = Query(None),
    session=Depends(get_session),
    actor=Depends(require_actor),
):
    return service.preview_draft(session, actor, course_id, lesson_id)


@router.patch("/courses/{course_id}")
def update_course(
    course_id: UUID,
    body: CoursePatch,
    response: Response,
    if_match: str | None = Header(None),
    session=Depends(get_session),
    actor=Depends(require_actor),
):
    result = service.update_course(
        session,
        actor,
        course_id,
        body.model_dump(mode="json", exclude_unset=True),
        service.parse_revision(if_match),
    )
    response.headers["ETag"] = f'"{result["revision"]}"'
    return result


@router.post("/courses/{course_id}/ops")
def apply_draft_ops(
    course_id: UUID,
    body: DraftOpsInput,
    request: Request,
    response: Response,
    if_match: str | None = Header(None),
    session=Depends(get_session),
    actor=Depends(require_actor),
):
    # Abuse protection before course authorization and before any mutation: the rate limit and
    # If-Match parsing run before authorization on purpose. Observable consequence: an
    # unauthorized request with a missing or malformed If-Match gets 422 and still consumes
    # rate-limit budget.
    limiter = request.app.state.rate_limiter
    if limiter is None:
        raise PlatformError("service_unavailable", "Rate limit store unavailable")
    enforce(limiter, f"draft-ops:{actor.user_id}", OPS_PER_MINUTE, 60)
    result = service.apply_draft_ops(
        session, actor, course_id, body.ops, service.parse_revision(if_match)
    )
    response.headers["ETag"] = f'"{result["revision"]}"'
    return result


@router.post("/courses/{course_id}/validate")
def validate_course(course_id: UUID, session=Depends(get_session), actor=Depends(require_actor)):
    return service.validate_course(session, actor, course_id)


@router.post("/courses/{course_id}/publish", status_code=201)
def publish_course(
    course_id: UUID,
    if_match: str | None = Header(None),
    session=Depends(get_session),
    actor=Depends(require_verified_actor),
):
    return service.release_view(
        service.publish_course(session, actor, course_id, service.parse_revision(if_match))
    )


@router.get("/courses/{course_id}/releases")
def list_releases(
    course_id: UUID,
    limit: int = Query(25, ge=1, le=100),
    cursor: str | None = None,
    session=Depends(get_session),
    actor=Depends(require_actor),
):
    return service.list_releases(session, actor, course_id, limit, cursor)


@router.get("/courses/{course_id}/removal")
def removal_plan(course_id: UUID, session=Depends(get_session), actor=Depends(require_actor)):
    """What removing this course would do: ``archived`` when a learner or release depends on it,
    ``deleted`` when nothing does. Only the owner (or an organization admin) is answered; anyone
    else gets ``not_found``."""
    from mytutoros.platform.courses import removal

    return removal.removal_plan(session, actor, course_id)


@router.delete("/courses/{course_id}")
def remove_course(course_id: UUID, session=Depends(get_session), actor=Depends(require_actor)):
    """Remove one course. Owner-only: another user or tenant gets ``not_found``.

    A course with a published release or an enrollment by another user is archived - it leaves
    course lists, the catalog and search, and existing learners keep the release they pinned. An
    unpublished draft with no other enrollees is deleted with its children. The mode comes back in
    the body. A second call on an archived course answers the same way; a deleted course answers
    ``not_found`` because there is no row left."""
    from mytutoros.platform.courses import removal

    return removal.remove_course(session, actor, course_id)


@router.get("/courses/{course_id}/releases/diff")
def release_diff(
    course_id: UUID,
    from_release_id: UUID,
    to_release_id: UUID,
    session=Depends(get_session),
    actor=Depends(require_actor),
):
    return service.release_diff(session, actor, course_id, from_release_id, to_release_id)


@router.get("/releases/{release_id}")
def get_release(release_id: UUID, session=Depends(get_session), actor=Depends(require_actor)):
    return service.get_reader_release(session, actor, release_id)


@router.get("/releases/{release_id}/lessons/{lesson_id}")
def get_lesson(
    release_id: UUID, lesson_id: UUID, session=Depends(get_session), actor=Depends(require_actor)
):
    return service.get_reader_lesson(session, actor, release_id, lesson_id)


def register(registry):
    registry.register_domain(
        "courses",
        router,
        {"course": service.resolve_course, "release": service.resolve_release},
        {},
        asset_usage_verifiers={"release": service.release_contains_asset},
        asset_release_resolvers={"course": service.course_asset_release_ids},
    )
