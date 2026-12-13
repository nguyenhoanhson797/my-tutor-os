"""Request-local current user context."""

from __future__ import annotations

from contextvars import ContextVar, Token
from typing import Any

from .models import CurrentUser, normalize_role
from .paths import local_admin_user, scope_for_user

_current_user: ContextVar[CurrentUser | None] = ContextVar("mytutoros_current_user", default=None)


def set_current_user(user: CurrentUser) -> Token[CurrentUser | None]:
    return _current_user.set(user)


def reset_current_user(token: Token[CurrentUser | None]) -> None:
    _current_user.reset(token)


def auth_enabled() -> bool:
    """Whether multi-account authentication is on, read live.

    Mirrors the lazy live reads in
    :func:`mytutoros.multi_user.book_access._auth_enabled` and
    :func:`mytutoros.services.subagent.access.may_drive_local_cli`:
    ``services.auth.AUTH_ENABLED`` is the one source of truth, read at call
    time so patch points on that module are honoured. An unreadable auth
    layer fails closed (treated as enabled) so no caller widens access on
    a broken read.
    """
    try:
        from mytutoros.services import auth as _auth_service
    except Exception:  # noqa: BLE001 - fail closed: never widen on a broken read
        return True
    return bool(_auth_service.AUTH_ENABLED)


def _absent_context_identity() -> CurrentUser:
    """The identity for a caller with no user installed in the context.

    Only the explicit AUTH-off single-user mode (``AUTH_ENABLED=false``,
    where request auth already installs this same synthetic admin) may
    resolve to the local administrator. With authentication on, a missing
    context is an error rather than a silent ride as the deployment's most
    privileged account — that fallback is what let partner turns and
    background jobs act as admin.
    """
    if auth_enabled():
        raise LookupError(
            "No current user context installed: request auth or an explicit "
            "user_context must establish identity before this call"
        )
    return local_admin_user()


def get_current_user() -> CurrentUser:
    user = _current_user.get()
    if user is not None:
        return user
    return _absent_context_identity()


def get_current_user_or_none() -> CurrentUser | None:
    return _current_user.get()


def user_from_token_payload(payload: Any | None) -> CurrentUser:
    if payload is None:
        return _absent_context_identity()
    user_id = str(getattr(payload, "user_id", "") or "")
    username = str(getattr(payload, "username", "") or "local")
    role = normalize_role(str(getattr(payload, "role", "user") or "user"))
    if not user_id:
        user_id = "local-admin" if role == "admin" and username == "local" else username
    return CurrentUser(
        id=user_id,
        username=username,
        role=role,  # type: ignore[arg-type]
        scope=scope_for_user(user_id, is_admin=role == "admin"),
    )
