import hmac
from uuid import UUID

from fastapi import Depends, Request

from mytutoros.platform.database import get_session as _get_session
from mytutoros.platform.errors import PlatformError
from mytutoros.platform.identity.service import load_session, resolve_actor


def get_session(request: Request):
    yield from _get_session(request)


def check_csrf(request, session):
    if request.method in {"GET", "HEAD", "OPTIONS"}:
        return
    if request.headers.get("origin") not in request.app.state.settings.frontend_origins:
        raise PlatformError("forbidden", "Invalid request origin")
    record = load_session(session, request.cookies.get("mt_session"))
    if not hmac.compare_digest(record.csrf_token, request.headers.get("x-csrf-token", "")):
        raise PlatformError("forbidden", "Invalid CSRF token")


def require_actor(request: Request, session=Depends(get_session)):
    check_csrf(request, session)
    tenant = request.headers.get("x-tenant-id")
    try:
        tenant = UUID(tenant) if tenant else None
    except ValueError as exc:
        raise PlatformError("validation_error") from exc
    return resolve_actor(session, request.cookies.get("mt_session"), tenant)


get_actor = require_actor
