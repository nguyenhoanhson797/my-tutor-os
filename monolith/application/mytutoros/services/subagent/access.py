"""Who may drive a host agent CLI — the one admin-gate predicate.

Consolidated in slice 1c from three copies that had drifted apart in
form but not (yet) in semantics: the subagents router (#386), the
handoff sink (#412) and the ``consult_subagent`` tool (#416), all for
audit X-2a1473af1a. A local-CLI backend runs on the host with the host
user's credentials and filesystem, so driving one is admin-only;
remote/partner backends keep their own gates and never consult this.

Semantics (identical at all three sites):

* AUTH disabled -> ``True``: the turn belongs to the synthetic local
  admin (single-user desktop owner flow).
* AUTH enabled -> only a real admin qualifies. ``caller`` omitted means
  "the current request user" (capability turns); no user context fails
  closed rather than falling back to the local-admin default. An
  explicitly passed caller (router ``TokenPayload``) is judged on its
  role, and ``None`` is never admin.
"""

from __future__ import annotations

from typing import Any

_UNSET = object()


def may_drive_local_cli(caller: Any = _UNSET, *, auth_enabled: bool | None = None) -> bool:
    """Whether this caller may drive a local-CLI subagent backend.

    ``auth_enabled=None`` reads ``services.auth.AUTH_ENABLED`` live at
    call time; the router passes its own module value explicitly so its
    existing patch points keep working unchanged.
    """
    if auth_enabled is None:
        from mytutoros.services import auth as _auth

        auth_enabled = _auth.AUTH_ENABLED
    if not auth_enabled:
        return True
    if caller is _UNSET:
        from mytutoros.multi_user.context import get_current_user_or_none

        user = get_current_user_or_none()
        return bool(user is not None and user.is_admin)
    if caller is None:
        return False
    if isinstance(caller, str):
        return caller == "admin"
    is_admin = getattr(caller, "is_admin", None)
    if is_admin is not None:
        return bool(is_admin)
    return getattr(caller, "role", None) == "admin"


__all__ = ["may_drive_local_cli"]
