from uuid import UUID

from fastapi import APIRouter, Depends, Query
from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy.orm import Session

from mytutoros.platform.admin import service
from mytutoros.platform.context import ActorContext
from mytutoros.platform.dependencies import get_actor, get_session
from mytutoros.platform.moderation import service as moderation
from mytutoros.platform.moderation.models import ModerationReport

router = APIRouter(tags=["platform-admin"])


class DecisionInput(BaseModel):
    model_config = ConfigDict(extra="forbid")
    decision: str = Field(min_length=1, max_length=40)
    reason: str = Field(min_length=1, max_length=2000)


@router.get("/platform-admin/access")
def access(session: Session = Depends(get_session), actor: ActorContext = Depends(get_actor)):
    service.require_operator(session, actor)
    return {"operator": True, "commerce_available": False}


@router.get("/platform-admin/listings")
def listings(
    state: str | None = None,
    limit: int = Query(25, ge=1, le=100),
    cursor: str | None = None,
    session: Session = Depends(get_session),
    actor: ActorContext = Depends(get_actor),
):
    return service.listings(session, actor, limit, cursor, state)


@router.post("/platform-admin/listings/{listing_id}/decision")
def decide(
    listing_id: UUID,
    body: DecisionInput,
    session: Session = Depends(get_session),
    actor: ActorContext = Depends(get_actor),
):
    return moderation.decide_listing(session, actor, listing_id, body.decision, body.reason)


@router.get("/platform-admin/listings/{listing_id}/preview")
def preview(
    listing_id: UUID,
    session: Session = Depends(get_session),
    actor: ActorContext = Depends(get_actor),
):
    return service.preview(session, actor, listing_id)


@router.get("/platform-admin/reports")
def reports(
    state: str | None = None,
    limit: int = Query(25, ge=1, le=100),
    cursor: str | None = None,
    session: Session = Depends(get_session),
    actor: ActorContext = Depends(get_actor),
):
    return service.page(
        session, actor, ModerationReport, moderation.report_view, limit, cursor, state
    )


@router.post("/platform-admin/reports/{report_id}/decision")
def resolve(
    report_id: UUID,
    body: DecisionInput,
    session: Session = Depends(get_session),
    actor: ActorContext = Depends(get_actor),
):
    return moderation.resolve_report(session, actor, report_id, body.decision, body.reason)


@router.get("/platform-admin/audit")
def audit(
    limit: int = Query(25, ge=1, le=100),
    cursor: str | None = None,
    session: Session = Depends(get_session),
    actor: ActorContext = Depends(get_actor),
):
    return service.audit_page(session, actor, limit, cursor)


def register(registry):
    registry.register_domain("admin", router)
