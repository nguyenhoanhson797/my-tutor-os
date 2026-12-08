from datetime import datetime, timezone
from uuid import UUID

from fastapi import APIRouter, Depends, Request
from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy import select

from mytutoros.platform.admin.service import require_operator
from mytutoros.platform.consent import rights, service
from mytutoros.platform.consent.models import RightsRequest
from mytutoros.platform.dependencies import get_session, require_actor
from mytutoros.platform.errors import PlatformError

router = APIRouter(tags=["consent"])
operator = APIRouter(prefix="/operator", tags=["consent-operator"])


class ConsentChange(BaseModel):
    model_config = ConfigDict(extra="forbid")
    purpose: str = Field(max_length=40)
    granted: bool


class RightsInput(BaseModel):
    model_config = ConfigDict(extra="forbid")
    request_type: str = Field(max_length=30)
    purpose: str | None = Field(default=None, max_length=40)


class OutcomeInput(BaseModel):
    model_config = ConfigDict(extra="forbid")
    outcome: str = Field(max_length=40)


def _rights_view(row):
    return {
        "id": str(row.id),
        "request_type": row.request_type,
        "purpose": row.purpose,
        "received_at": row.received_at.isoformat(),
        "acknowledge_due_at": row.acknowledge_due_at.isoformat(),
        "due_at": row.due_at.isoformat(),
    }


def _overdue_kind(row, now):
    if row.completed_at is not None:
        return "none"
    if now > row.due_at:
        return "completion"
    if row.acknowledged_at is None and now > row.acknowledge_due_at:
        return "acknowledgement"
    return "none"


def _operator_view(row, now):
    kind = _overdue_kind(row, now)
    return {
        **_rights_view(row),
        "acknowledged_at": row.acknowledged_at.isoformat() if row.acknowledged_at else None,
        "completed_at": row.completed_at.isoformat() if row.completed_at else None,
        "outcome": row.outcome,
        "overdue": kind != "none",
        "overdue_kind": kind,
    }


def _request_or_404(session, request_id):
    row = session.get(RightsRequest, request_id)
    if row is None:
        raise PlatformError("not_found")
    return row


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


@operator.get("/rights-requests")
def list_open_rights(session=Depends(get_session), actor=Depends(require_actor)):
    require_operator(session, actor)
    now = datetime.now(timezone.utc)
    rows = session.scalars(
        select(RightsRequest)
        .where(RightsRequest.completed_at.is_(None))
        .order_by(RightsRequest.due_at, RightsRequest.id)
    ).all()
    return {"items": [_operator_view(row, now) for row in rows]}


@operator.post("/rights-requests/{request_id}/acknowledge")
def acknowledge_rights_request(
    request_id: UUID, session=Depends(get_session), actor=Depends(require_actor)
):
    require_operator(session, actor)
    row = _request_or_404(session, request_id)
    if row.completed_at is not None:
        raise PlatformError("conflict", "This request is already completed")
    if row.acknowledged_at is None:
        row.acknowledged_at = datetime.now(timezone.utc)
        session.flush()
    return _operator_view(row, datetime.now(timezone.utc))


@operator.post("/rights-requests/{request_id}/complete")
def complete_rights_request(
    request_id: UUID,
    body: OutcomeInput,
    session=Depends(get_session),
    actor=Depends(require_actor),
):
    require_operator(session, actor)
    if body.outcome not in rights.OUTCOMES:
        raise PlatformError("validation_error", "Unknown outcome")
    row = _request_or_404(session, request_id)
    if row.completed_at is not None:
        raise PlatformError("conflict", "This request is already completed")
    now = datetime.now(timezone.utc)
    row.completed_at = now
    row.outcome = body.outcome
    session.flush()
    return _operator_view(row, now)


def register(registry):
    registry.register_domain("consent", router)
    registry.register_domain("consent-operator", operator)
