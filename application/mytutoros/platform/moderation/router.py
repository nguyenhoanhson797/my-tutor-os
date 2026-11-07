from uuid import UUID

from fastapi import APIRouter, Depends
from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy.orm import Session

from mytutoros.platform.context import ActorContext
from mytutoros.platform.dependencies import get_actor, get_session
from mytutoros.platform.moderation import service

router = APIRouter(tags=["moderation"])


class ReportInput(BaseModel):
    model_config = ConfigDict(extra="forbid")
    listing_id: UUID
    reason: str = Field(min_length=1, max_length=40)
    description: str = Field(min_length=1, max_length=2000)


class AppealInput(BaseModel):
    model_config = ConfigDict(extra="forbid")
    reason: str = Field(min_length=1, max_length=2000)


@router.post("/moderation/reports", status_code=201)
def report(
    body: ReportInput,
    session: Session = Depends(get_session),
    actor: ActorContext = Depends(get_actor),
):
    return service.report_listing(session, actor, body.listing_id, body.reason, body.description)


@router.post("/moderation/listings/{listing_id}/appeal")
def appeal(
    listing_id: UUID,
    body: AppealInput,
    session: Session = Depends(get_session),
    actor: ActorContext = Depends(get_actor),
):
    return service.appeal_listing(session, actor, listing_id, body.reason)


def register(registry):
    registry.register_domain("moderation", router)
