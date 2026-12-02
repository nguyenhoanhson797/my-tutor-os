"""The invite-only sign-up gate and the operator surface over the allowlist rows.

``PLATFORM_SIGNUP_MODE=invite_only`` makes an address on ``platform_signup_allowlist`` the
only way to create an account, so "invited" is a product fact rather than a private list
(the gap named in ``docs/operations/launch/WEEK_ONE_METRICS.md`` §7). The gate answers only
the creation of a *new* account: a taken address returns exactly what it returned before,
so the response cannot be used to probe the invite list. Accounts that already exist are
handled by disabling them through the operator surface, never by this table.

The operator endpoints live in ``admin/router.py``; the functions here import
``admin.service.require_operator`` lazily, because that module imports this one's siblings.
"""

from sqlalchemy import select

from mytutoros.platform.errors import PlatformError
from mytutoros.platform.identity.models import SignupAllowlist, utcnow

SIGNUP_MODES = frozenset({"open", "invite_only"})
MAX_EMAIL = 320
MAX_NOTE = 280


def normalize(email):
    """The one address form the gate, the table and the operator routes agree on."""
    return (email or "").strip().casefold()


def invite_only(settings):
    return getattr(settings, "signup_mode", "open") == "invite_only"


def validate_address(email):
    """The same shape ``identity.service.signup`` already demands, named for the operator."""
    email = normalize(email)
    if "@" not in email or len(email) > MAX_EMAIL or len(email) < 3:
        raise PlatformError("validation_error", "Not a usable email address")
    return email


def require_invite(session, email):
    """Refuse the address unless an allowlist row stands for it. Timing-neutral: one query."""
    row = session.scalar(select(SignupAllowlist).where(SignupAllowlist.email == normalize(email)))
    if row is None:
        raise PlatformError(
            "signup_not_invited", "Sign-up is invite-only for this pilot", status_code=403
        )


def consume_invite(session, email, user_id):
    """Stamp the row when the invited address becomes an account. Best-effort by design.

    No row, an already-consumed row or a gone row (removed between the gate and here, in a
    race) all leave the account standing: the invite list gates creation, it does not own it.
    """
    row = session.scalar(select(SignupAllowlist).where(SignupAllowlist.email == normalize(email)))
    if row is None or row.consumed_at is not None:
        return
    row.consumed_at = utcnow()
    row.consumed_user_id = user_id
    session.flush()


def invite_view(row):
    return {
        "email": row.email,
        "note": row.note,
        "added_by": str(row.added_by) if row.added_by else None,
        "created_at": row.created_at.isoformat(),
        "consumed_at": row.consumed_at.isoformat() if row.consumed_at else None,
        "consumed_user_id": str(row.consumed_user_id) if row.consumed_user_id else None,
    }


def _require_operator(session, actor):
    from mytutoros.platform.admin.service import require_operator

    return require_operator(session, actor)


def list_invites(session, actor, limit=50, cursor=None):
    # Loaded here, not at module level: courses.service reaches assets.service and
    # permissions, which import identity.service, so a top-level import is a cycle.
    from mytutoros.platform.courses.service import _cursor, _page

    _require_operator(session, actor)
    if not 1 <= limit <= 100:
        raise PlatformError("validation_error")
    statement = select(SignupAllowlist).order_by(SignupAllowlist.id).limit(limit + 1)
    after = _cursor(cursor)
    if after:
        statement = statement.where(SignupAllowlist.id > after)
    return _page(session.scalars(statement).all(), limit, invite_view)


def add_invite(session, actor, email, note=None):
    operator = _require_operator(session, actor)
    address = validate_address(email)
    note = (note or "").strip()
    if len(note) > MAX_NOTE:
        raise PlatformError("validation_error", "Note too long")
    row = session.scalar(select(SignupAllowlist).where(SignupAllowlist.email == address))
    created = row is None
    if created:
        row = SignupAllowlist(email=address, note=note or None, added_by=operator.user_id)
        session.add(row)
        session.flush()
    elif note:
        row.note = note
        session.flush()
    return {**invite_view(row), "created": created}


def remove_invite(session, actor, email):
    _require_operator(session, actor)
    address = validate_address(email)
    row = session.scalar(select(SignupAllowlist).where(SignupAllowlist.email == address))
    if row is None:
        raise PlatformError("not_found", "No invite stands for that address", status_code=404)
    session.delete(row)
    session.flush()
    return {"email": address, "removed": True}
