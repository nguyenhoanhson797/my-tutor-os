from uuid import UUID

from fastapi import APIRouter, Depends, Request, Response
from pydantic import BaseModel, ConfigDict, Field

from mytutoros.platform.dependencies import get_session, require_actor
from mytutoros.platform.errors import PlatformError
from mytutoros.platform.operations.instruction import classify_instruction
from mytutoros.platform.operations.safety import rate_limit
from mytutoros.platform.operations.service import confirm

router = APIRouter(prefix="/account", tags=["account"])


class Confirmation(BaseModel):
    model_config = ConfigDict(extra="forbid")
    password: str = Field(min_length=1, max_length=1024)
    confirmation: str = Field(max_length=30)


def coordinator(request):
    service = getattr(request.app.state, "operations", None)
    if service is None:
        raise PlatformError("service_unavailable", "Account lifecycle storage unavailable")
    return service


@router.post("/export")
def export_account(
    body: Confirmation,
    request: Request,
    response: Response,
    actor=Depends(require_actor),
    session=Depends(get_session),
):
    rate_limit(request.app.state.session_factory, actor.user_id, "account_export", limit=3)
    confirm(session, actor, body.password)
    if body.confirmation != "EXPORT":
        raise PlatformError("validation_error", "Type EXPORT to confirm")
    response.headers["Cache-Control"] = "no-store"
    response.headers["Content-Disposition"] = 'attachment; filename="account-export.json"'
    return coordinator(request).export(session, actor)


@router.post("/delete")
def delete_account(
    body: Confirmation,
    request: Request,
    response: Response,
    actor=Depends(require_actor),
    session=Depends(get_session),
):
    rate_limit(request.app.state.session_factory, actor.user_id, "account_delete", limit=3)
    confirm(session, actor, body.password)
    if body.confirmation != "DELETE":
        raise PlatformError("validation_error", "Type DELETE to confirm")
    result = coordinator(request).delete(session, actor)
    response.delete_cookie("mt_session")
    response.headers["Cache-Control"] = "no-store"
    return result


def register(registry):
    registry.register_domain("operations", router)


class InstructionReview(BaseModel):
    model_config = ConfigDict(extra="forbid")
    state: str
    confirmation: str


@router.post("/instruction/{release_id}/classify")
def classify(
    release_id: UUID,
    body: InstructionReview,
    actor=Depends(require_actor),
    session=Depends(get_session),
):
    if body.confirmation != "CLASSIFY":
        raise PlatformError("validation_error")
    return classify_instruction(session, actor, release_id, body.state)
