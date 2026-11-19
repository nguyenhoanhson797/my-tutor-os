from uuid import UUID

from fastapi import APIRouter, Depends, Query
from pydantic import BaseModel, Field

from mytutoros.platform.dependencies import get_session, require_actor

from . import service

router = APIRouter(tags=["notifications"])


class ReadInput(BaseModel):
    ids: list[UUID] = Field(min_length=1, max_length=100)


@router.get("/notifications")
def notifications(
    limit: int = Query(default=service.PAGE_SIZE, ge=1, le=100),
    actor=Depends(require_actor),
    session=Depends(get_session),
):
    return service.list_notifications(session, actor, limit)


@router.get("/notifications/unread-count")
def unread_count(actor=Depends(require_actor), session=Depends(get_session)):
    return service.unread_count(session, actor)


@router.post("/notifications/read")
def mark_read(body: ReadInput, actor=Depends(require_actor), session=Depends(get_session)):
    return service.mark_read(session, actor, body.ids)


def register(registry):
    registry.register_domain("notifications", router, {}, {})
