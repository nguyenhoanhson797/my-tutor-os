"""Shell reads: GET /ui/context and the GET /ui/bootstrap gate aggregate (09-context-contract.md).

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
from mytutoros.platform.identity.router import (
    issue_session_cookie,
    resolve_session_record,
    session_view_for_request,
)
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


def _actor_for_session(request, session, record):
    """The actor for a session record under this request's tenant selection.

    An ``X-Tenant-ID`` the actor has no membership in falls back to the
    record's tenant instead of 404, so a stale workspace switcher can never
    blank the shell — the contract-local deviation /ui/context documents.
    """
    header_tenant = request.headers.get("x-tenant-id")
    active_tenant = None
    if header_tenant:
        try:
            active_tenant = UUID(header_tenant)
        except ValueError as exc:
            raise PlatformError("validation_error") from exc
    try:
        return actor_for_user(
            session, record.user_id, active_tenant or record.tenant_id, record.id
        )
    except PlatformError as exc:
        # Unknown tenant header: ignore it and compile for the session tenant.
        if exc.code == "not_found" and active_tenant:
            return actor_for_user(session, record.user_id, record.tenant_id, record.id)
        raise


def _compile_context(request, session, record):
    gateway = getattr(request.app.state, "agent_gateway", None)
    actor = _actor_for_session(request, session, record)
    return service.compile_context(session, actor, gateway.status() if gateway else None)


@router.get("/ui/context")
def ui_context(request: Request, response: Response, session=Depends(get_session)):
    check_csrf(request, session)
    record = load_session(session, request.cookies.get("mt_session"))
    payload = _compile_context(request, session, record)
    etag = f'"{payload["etag"]}"'
    response.headers["ETag"] = etag
    response.headers["Cache-Control"] = "no-store"
    if_none_match = request.headers.get("if-none-match")
    if if_none_match and service.etag_matches(if_none_match, payload["etag"]):
        return Response(status_code=304, headers={"ETag": etag, "Cache-Control": "no-store"})
    return payload


@router.get("/ui/bootstrap")
def ui_bootstrap(request: Request, response: Response, session=Depends(get_session)):
    """One read answering the shell gate: the session view plus its context.

    The session half is exactly GET /auth/session — same resolution, same
    anonymous/local-owner creation, same cookie — resolved through the shared
    helper so the two reads can never drift. The context half is the
    /ui/context payload compiled from the record this read resolved (never
    re-read from the cookie: on a fresh install the cookie is only issued by
    this very response), or ``null`` when the visitor is signed out or the
    context cannot be compiled; the client then uses the standalone context
    read as before, so its fail-closed card is unchanged. No CSRF check,
    like the session read it replaces: bootstrap is the handshake that hands
    the browser its ``csrf_token``, so requiring one would deadlock a first
    visit. Read-only apart from the session creation /auth/session performs.
    """
    record, token = resolve_session_record(request, session)
    response.headers["Cache-Control"] = "no-store"
    view = session_view_for_request(request, session, record)
    payload = None
    if view["user"]:
        try:
            payload = _compile_context(request, session, record)
        except PlatformError:
            payload = None
    # The next request may arrive the moment this response lands; commit before it does.
    if token is not None:
        issue_session_cookie(response, request, session, token)
    if payload is not None:
        response.headers["ETag"] = f'"{payload["etag"]}"'
    return {"session": view, "context": payload}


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
