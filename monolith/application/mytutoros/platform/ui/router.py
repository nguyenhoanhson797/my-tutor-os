"""Shell context read: GET /ui/context (09-context-contract.md).

Authenticates exactly like every other platform read, with one contract-local
deviation: an `X-Tenant-ID` the actor has no membership in falls back to the
session's tenant instead of 404, so a stale workspace switcher can never blank
the shell. Fail closed otherwise — no session is 401, and the client renders a
shell error rather than a guessed nav.
"""

from uuid import UUID

from fastapi import APIRouter, Depends, Request, Response
from pydantic import BaseModel, Field

from mytutoros.platform.dependencies import check_csrf, get_session, require_actor
from mytutoros.platform.errors import PlatformError
from mytutoros.platform.identity.service import actor_for_user, load_session

from . import preferences, service

router = APIRouter(tags=["ui"])


class PreferencesInput(BaseModel):
    """Every field is optional so a client can send only what it changed.

    An explicit ``null`` clears the field, which hands that choice back to the
    device; an absent field keeps the stored value.
    """

    theme: str | None = Field(default=None, max_length=preferences.MAX_TEXT)
    color_mode: str | None = Field(default=None, max_length=16)
    language: str | None = Field(default=None, max_length=16)
    response_language: str | None = Field(default=None, max_length=16)
    code_block_theme: str | None = Field(default=None, max_length=preferences.MAX_TEXT)
    code_block_show_line_numbers: bool | None = None
    code_block_wrap_long_lines: bool | None = None


@router.get("/ui/context")
def ui_context(request: Request, response: Response, session=Depends(get_session)):
    check_csrf(request, session)
    record = load_session(session, request.cookies.get("mt_session"))
    header_tenant = request.headers.get("x-tenant-id")
    active_tenant = None
    if header_tenant:
        try:
            active_tenant = UUID(header_tenant)
        except ValueError as exc:
            raise PlatformError("validation_error") from exc
    try:
        actor = actor_for_user(
            session, record.user_id, active_tenant or record.tenant_id, record.id
        )
    except PlatformError as exc:
        # Unknown tenant header: ignore it and compile for the session tenant.
        if exc.code == "not_found" and active_tenant:
            actor = actor_for_user(session, record.user_id, record.tenant_id, record.id)
        else:
            raise
    gateway = getattr(request.app.state, "agent_gateway", None)
    payload = service.compile_context(session, actor, gateway.status() if gateway else None)
    etag = f'"{payload["etag"]}"'
    response.headers["ETag"] = etag
    response.headers["Cache-Control"] = "no-store"
    if_none_match = request.headers.get("if-none-match")
    if if_none_match and service.etag_matches(if_none_match, payload["etag"]):
        return Response(status_code=304, headers={"ETag": etag, "Cache-Control": "no-store"})
    return payload


@router.get("/ui/preferences")
def get_preferences(
    response: Response,
    actor=Depends(require_actor),
    session=Depends(get_session),
):
    """The caller's own theme and language choices, or null before the first save."""
    response.headers["Cache-Control"] = "no-store"
    return {"preferences": preferences.read(session, actor)}


@router.put("/ui/preferences")
def put_preferences(
    body: PreferencesInput,
    actor=Depends(require_actor),
    session=Depends(get_session),
):
    """Save the caller's own choices. Account-scoped: no admin gate and no other reader."""
    return {"preferences": preferences.save(session, actor, body.model_dump(exclude_unset=True))}
