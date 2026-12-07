from datetime import datetime, timezone

from fastapi import APIRouter, Depends, Request
from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy import select

from mytutoros.platform.consent import rights, service
from mytutoros.platform.consent.models import RightsRequest
from mytutoros.platform.dependencies import get_session, require_actor
from mytutoros.platform.errors import PlatformError

router = APIRouter(tags=["consent"])


class ConsentChange(BaseModel):
    model_config = ConfigDict(extra="forbid")
    purpose: str = Field(max_length=40)
    granted: bool


class RightsInput(BaseModel):
    model_config = ConfigDict(extra="forbid")
    request_type: str = Field(max_length=30)
    purpose: str | None = Field(default=None, max_length=40)


def _rights_view(row):
    return {
        "id": str(row.id),
        "request_type": row.request_type,
        "purpose": row.purpose,
        "received_at": row.received_at.isoformat(),
        "acknowledge_due_at": row.acknowledge_due_at.isoformat(),
        "due_at": row.due_at.isoformat(),
    }


@router.get("/consent")
def read_consent(session=Depends(get_session), actor=Depends(require_actor)):
    return {"items": service.state(session, actor.user_id)}


@router.post("/consent")
def change_consent(body: ConsentChange, session=Depends(get_session), actor=Depends(require_actor)):
    if body.granted:
        service.grant(session, actor.user_id, body.purpose)
    else:
        service.withdraw(session, actor.user_id, body.purpose)
    return {"items": service.state(session, actor.user_id)}


@router.get("/rights-requests")
def list_rights(session=Depends(get_session), actor=Depends(require_actor)):
    rows = session.scalars(
        select(RightsRequest)
        .where(RightsRequest.user_id == actor.user_id)
        .order_by(RightsRequest.received_at.desc(), RightsRequest.id)
    ).all()
    return {"items": [_rights_view(row) for row in rows]}


@router.post("/rights-requests", status_code=201)
def open_rights_request(
    body: RightsInput,
    request: Request,
    session=Depends(get_session),
    actor=Depends(require_actor),
):
    if body.request_type not in rights.REQUEST_TYPES:
        raise PlatformError("validation_error", "Unknown request type")
    if body.request_type == "withdraw_consent" and body.purpose not in service.OPTIONAL_PURPOSES:
        raise PlatformError("validation_error", "Name the optional consent to withdraw")
    received = datetime.now(timezone.utc)
    row = RightsRequest(
        user_id=actor.user_id,
        request_type=body.request_type,
        purpose=body.purpose,
        received_at=received,
        acknowledge_due_at=rights.acknowledge_due(received),
        due_at=rights.completion_due(body.request_type, received),
    )
    session.add(row)
    session.flush()
    return _rights_view(row)


def register(registry):
    registry.register_domain("consent", router)
