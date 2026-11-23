from datetime import datetime
from uuid import UUID

from fastapi import APIRouter, Depends, Request, Response
from pydantic import Field

from mytutoros.platform.clientip import client_ip
from mytutoros.platform.content.registry import StrictModel
from mytutoros.platform.dependencies import get_session, require_actor
from mytutoros.platform.errors import PlatformError
from mytutoros.platform.identity.verification import require_verified_actor
from mytutoros.platform.ratelimit import enforce
from mytutoros.platform.sharing import service
from mytutoros.platform.sharing.invites import (
    accept_invite,
    create_invite,
    invite_view,
    lookup_invite_state,
)

router = APIRouter(tags=["sharing"])
INVITES_PER_DAY = 20
DAY_SECONDS = 86400
INVITE_STATE_PER_MINUTE = 60


class GrantInput(StrictModel):
    scope: str
    target_id: UUID | None = None
    actions: list[str] = Field(default_factory=lambda: ["course.read", "release.read"])
    expires_at: datetime | None = None


class LinkInput(StrictModel):
    token: str = Field(min_length=20, max_length=200)


class InviteInput(StrictModel):
    email: str = Field(max_length=320)
    actions: list[str] = Field(default_factory=lambda: ["course.read", "release.read"])


@router.get("/courses/{course_id}/grants")
def list_grants(course_id: UUID, session=Depends(get_session), actor=Depends(require_actor)):
    return service.list_grants(session, actor, course_id)


@router.post("/courses/{course_id}/grants")
def create(
    course_id: UUID, body: GrantInput, session=Depends(get_session), actor=Depends(require_actor)
):
    grant, token = service.create_grant(session, actor, course_id, **body.model_dump())
    return {**service.grant_view(grant), "token": token}


@router.delete("/grants/{grant_id}")
def revoke(grant_id: UUID, session=Depends(get_session), actor=Depends(require_actor)):
    service.revoke_grant(session, actor, grant_id)
    return {"revoked": True}


@router.post("/sharing/redeem")
def redeem(body: LinkInput, session=Depends(get_session), actor=Depends(require_verified_actor)):
    return service.redeem_unlisted(session, actor, body.token)


@router.post("/courses/{course_id}/invites", status_code=202)
def invite(
    course_id: UUID,
    body: InviteInput,
    request: Request,
    session=Depends(get_session),
    actor=Depends(require_verified_actor),
):
    limiter = request.app.state.rate_limiter
    if limiter is None:
        raise PlatformError("service_unavailable", "Rate limit store unavailable")
    enforce(limiter, f"invite:{actor.user_id}", INVITES_PER_DAY, DAY_SECONDS)
    created = create_invite(session, actor, course_id, body.email, body.actions)
    return invite_view(created)


@router.get("/invites/{token}")
def invite_state(
    token: str,
    request: Request,
    response: Response,
    session=Depends(get_session),
):
    """Public pre-check: the state of an invite token and nothing else.

    Signed-out visitors get the same answer. The token is the secret, so the only
    thing this route can disclose is the state, and it is limited per client IP.
    """
    limiter = request.app.state.rate_limiter
    if limiter is None:
        raise PlatformError("service_unavailable", "Rate limit store unavailable")
    enforce(limiter, f"invite-state:{client_ip(request)}", INVITE_STATE_PER_MINUTE, 60)
    response.headers["Cache-Control"] = "no-store"
    return {"state": lookup_invite_state(session, token)}


@router.post("/invites/{token}/accept")
def accept(
    token: str,
    session=Depends(get_session),
    actor=Depends(require_verified_actor),
):
    return accept_invite(session, actor, token)
