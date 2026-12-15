from contextlib import contextmanager
from datetime import timedelta
import secrets
from uuid import UUID

from sqlalchemy import select, update

from mytutoros.platform.context import ActorContext
from mytutoros.platform.errors import PlatformError
from mytutoros.platform.identity import allowlist
from mytutoros.platform.identity.models import (
    AuthSession,
    IdentityToken,
    Membership,
    Tenant,
    User,
    utcnow,
)
from mytutoros.platform.identity.security import digest, hash_password, verify_password

# Checked against unknown addresses so that sign-in takes the same time either way.
DUMMY_PASSWORD_HASH = hash_password("dummy-password-never-issued")


# Granted to operators. Operator routes require all of these (admin.service.require_operator),
# and GET /auth/session reports the same set, so the UI and the API agree.
OPERATOR_PERMISSIONS = frozenset({"platform.operator", "catalog.moderate"})


def role_permissions(role):
    read = {"course.read", "release.read", "asset.read"}
    learn = read | {"learning.read", "learning.write", "job.read", "job.cancel", "agent.run"}
    create = learn | {
        "course.edit",
        "course.publish",
        "course.share",
        "release.export",
        "asset.write",
    }
    return frozenset(
        {
            "viewer": read,
            "learner": learn,
            "creator": create,
            "admin": create | {"organization.manage"},
            "owner": create | {"organization.manage"},
        }.get(role, set())
    )


def signup(session, email, password, display_name, settings=None):
    """Return (new user, new tenant), or (existing user, None) when the address is taken.

    Validation and hashing run on both paths, so the response does not reveal the address.
    ``settings=None`` keeps today's open behavior; callers that carry the request settings
    pass them, and when the mode is invite_only a new account needs an allowlist row. The
    gate sits behind the taken-address check: an address that already has an account is
    answered exactly as before, in the same order, so a stranger cannot use the sign-up
    response to probe which addresses are invited.
    """
    email = email.strip().casefold()
    if "@" not in email or len(email) > 320 or not 1 <= len(display_name.strip()) <= 120:
        raise PlatformError("validation_error")
    try:
        password_hash = hash_password(password)
    except ValueError as exc:
        raise PlatformError("validation_error", str(exc)) from exc
    existing = session.scalar(select(User).where(User.email == email))
    if existing is not None:
        return existing, None
    gated = settings is not None and allowlist.invite_only(settings)
    if gated:
        allowlist.require_invite(session, email)
    user = User(email=email, password_hash=password_hash, display_name=display_name.strip())
    tenant = Tenant(name=display_name.strip(), kind="personal")
    session.add_all([user, tenant])
    session.flush()
    session.add(Membership(user_id=user.id, tenant_id=tenant.id, role="owner"))
    if gated:
        allowlist.consume_invite(session, email, user.id)
    session.flush()
    return user, tenant


def create_session(session, user=None, tenant=None, hours=24):
    token = secrets.token_urlsafe(48)
    record = AuthSession(
        token_digest=digest(token),
        csrf_token=secrets.token_urlsafe(32),
        user_id=user.id if user else None,
        tenant_id=tenant.id if tenant else None,
        expires_at=utcnow() + timedelta(hours=hours),
    )
    session.add(record)
    session.flush()
    return record, token


def load_session(session, token):
    record = session.scalar(
        select(AuthSession).where(
            AuthSession.token_digest == digest(token or ""),
            AuthSession.revoked_at.is_(None),
            AuthSession.expires_at > utcnow(),
        )
    )
    if record is None:
        raise PlatformError("unauthenticated")
    return record


def resolve_actor(session, session_token, active_tenant=None):
    record = load_session(session, session_token)
    if not record.user_id:
        raise PlatformError("unauthenticated")
    return actor_for_user(session, record.user_id, active_tenant or record.tenant_id, record.id)


_ACTOR_MEMO_KEY = "_actor_resolution_memo"


@contextmanager
def actor_resolution_cache(session):
    """Memoize ``actor_for_user`` for one short read (a context build, a list).

    The scope is the with-block only: the memo lives on ``session.info`` and is removed on
    exit, so it can never leak across requests, SSE ticks or worker phases. Nested blocks reuse
    the enclosing memo. A failing resolution is never cached.
    """
    existing = session.info.get(_ACTOR_MEMO_KEY)
    if existing is not None:
        yield existing
        return
    memo = {}
    session.info[_ACTOR_MEMO_KEY] = memo
    try:
        yield memo
    finally:
        session.info.pop(_ACTOR_MEMO_KEY, None)


def actor_for_user(session, user_id, tenant_id, session_id):
    memo = session.info.get(_ACTOR_MEMO_KEY)
    key = (user_id, tenant_id, session_id)
    if memo is not None and key in memo:
        return memo[key][0]
    ledger = session.info.get("deletion_ledger")
    if ledger is not None:
        try:
            if ledger.contains(user_id):
                raise PlatformError("unauthenticated")
        except (OSError, ValueError, RuntimeError) as exc:
            raise PlatformError("service_unavailable", "Deletion authority unavailable") from exc
    user = session.get(User, user_id, populate_existing=True)
    membership = session.scalar(
        select(Membership)
        .where(
            Membership.user_id == user_id,
            Membership.tenant_id == tenant_id,
            Membership.revoked_at.is_(None),
        )
        .execution_options(populate_existing=True)
    )
    if not user or user.disabled or user.deleted_at:
        raise PlatformError("unauthenticated")
    if not membership:
        raise PlatformError("not_found")
    permissions = role_permissions(membership.role)
    if user.is_operator:
        permissions |= OPERATOR_PERMISSIONS
    actor = ActorContext(
        user.id, tenant_id, session_id, frozenset({membership.role}), frozenset(permissions)
    )
    if memo is not None:
        # The User row is kept strongly too: the session identity map is weak, so an otherwise
        # unreferenced row would be collected and re-fetched by each later authorization check.
        memo[key] = (actor, user)
    return actor


def authenticate(session, email, password):
    user = session.scalar(select(User).where(User.email == email.strip().casefold()))
    # One password check on every path, so an unknown address is not answered faster.
    password_ok = verify_password(password, user.password_hash if user else DUMMY_PASSWORD_HASH)
    if not user or user.disabled or user.deleted_at or not password_ok:
        raise PlatformError("unauthenticated", "Invalid email or password")
    tenant = session.scalar(
        select(Tenant)
        .join(Membership, Membership.tenant_id == Tenant.id)
        .where(Membership.user_id == user.id, Membership.revoked_at.is_(None))
        .order_by(Tenant.created_at)
    )
    if tenant is None:
        raise PlatformError("unauthenticated")
    actor_for_user(session, user.id, tenant.id, UUID(int=0))
    return user, tenant


def issue_identity_token(session, user, purpose):
    token = secrets.token_urlsafe(48)
    record = IdentityToken(
        user_id=user.id,
        purpose=purpose,
        token_digest=digest(token),
        expires_at=utcnow() + timedelta(minutes=30),
    )
    session.add(record)
    session.flush()
    return token


def consume_identity_token(session, token, purpose, password=None):
    record = session.scalar(
        select(IdentityToken)
        .where(IdentityToken.token_digest == digest(token), IdentityToken.purpose == purpose)
        .with_for_update()
    )
    if not record or record.consumed_at or record.expires_at <= utcnow():
        raise PlatformError("validation_error", "Invalid or expired token")
    user = session.get(User, record.user_id)
    if not user or user.disabled or user.deleted_at:
        raise PlatformError("validation_error")
    record.consumed_at = utcnow()
    # Both purposes prove control of the mailbox, so both verify the address.
    user.email_verified = True
    if purpose != "verification":
        try:
            user.password_hash = hash_password(password)
        except (ValueError, TypeError) as exc:
            raise PlatformError("validation_error") from exc
        session.execute(
            update(AuthSession).where(AuthSession.user_id == user.id).values(revoked_at=utcnow())
        )
    return user
