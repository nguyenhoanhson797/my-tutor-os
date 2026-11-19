from datetime import datetime
from uuid import UUID

from fastapi import APIRouter, Depends
from pydantic import Field

from mytutoros.platform.content.registry import StrictModel
from mytutoros.platform.dependencies import get_session, require_actor
from mytutoros.platform.identity.verification import require_verified_actor
from mytutoros.platform.organizations import service

router = APIRouter(prefix="/organizations", tags=["organizations"])


class NameInput(StrictModel):
    name: str = Field(min_length=1, max_length=120)


class InviteInput(StrictModel):
    email: str = Field(max_length=320)
    role: str


class TokenInput(StrictModel):
    token: str = Field(min_length=20, max_length=200)


class ReleaseInput(StrictModel):
    release_id: UUID


class AssignInput(ReleaseInput):
    learner_id: UUID
    due_at: datetime | None = None


@router.post("")
def create(body: NameInput, session=Depends(get_session), actor=Depends(require_verified_actor)):
    return service.create_organization(session, actor, body.name)


@router.post("/invitations")
def invite(body: InviteInput, session=Depends(get_session), actor=Depends(require_verified_actor)):
    return service.invite(session, actor, body.email, body.role)


@router.post("/invitations/accept")
def accept(body: TokenInput, session=Depends(get_session), actor=Depends(require_actor)):
    return service.accept_invitation(session, actor, body.token)


@router.delete("/invitations/{invitation_id}")
def revoke_invitation(
    invitation_id: UUID, session=Depends(get_session), actor=Depends(require_actor)
):
    service.revoke_invitation(session, actor, invitation_id)
    return {"revoked": True}


@router.delete("/members/{user_id}")
def revoke_member(user_id: UUID, session=Depends(get_session), actor=Depends(require_actor)):
    service.revoke_member(session, actor, user_id)
    return {"revoked": True}


@router.post("/groups")
def group(body: NameInput, session=Depends(get_session), actor=Depends(require_actor)):
    return service.create_group(session, actor, body.name)


@router.put("/groups/{group_id}/members/{user_id}")
def group_member(
    group_id: UUID, user_id: UUID, session=Depends(get_session), actor=Depends(require_actor)
):
    service.add_group_member(session, actor, group_id, user_id)
    return {"added": True}


@router.get("/library")
def library(session=Depends(get_session), actor=Depends(require_actor)):
    return service.list_library(session, actor)


@router.post("/library")
def add_library(body: ReleaseInput, session=Depends(get_session), actor=Depends(require_actor)):
    return service.add_library(session, actor, body.release_id)


@router.post("/assignments")
def assign(body: AssignInput, session=Depends(get_session), actor=Depends(require_actor)):
    return service.assign(session, actor, **body.model_dump())


@router.get("/assignments")
def assignments(session=Depends(get_session), actor=Depends(require_actor)):
    return service.list_assignments(session, actor)


@router.delete("/groups/{group_id}/members/{user_id}")
def remove_group_member(
    group_id: UUID, user_id: UUID, session=Depends(get_session), actor=Depends(require_actor)
):
    service.remove_group_member(session, actor, group_id, user_id)
    return {"removed": True}


@router.delete("/library/{item_id}")
def remove_library(item_id: UUID, session=Depends(get_session), actor=Depends(require_actor)):
    service.remove_library(session, actor, item_id)
    return {"removed": True}


@router.delete("/assignments/{assignment_id}")
def remove_assignment(
    assignment_id: UUID, session=Depends(get_session), actor=Depends(require_actor)
):
    service.remove_assignment(session, actor, assignment_id)
    return {"removed": True}
