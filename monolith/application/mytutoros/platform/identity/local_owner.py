"""The one owner a desktop install runs as before anyone signs in.

A desktop install is one person on one machine, so the first session read creates a
single account and personal workspace and the product opens without a password. An
account (Google or email) stays an opt-in for cloud sync later; until then this owner
has no usable password and no deliverable address.

Only ``identity/router.py`` calls this, only when ``MYTUTOROS_DESKTOP_LOCAL_AUTH`` is
on, and ``PlatformSettings`` refuses that flag outside the local profile or behind a
public origin. No request header, cookie or body can reach the path.
"""

import secrets
from uuid import uuid4

from sqlalchemy import select, text

from .models import Membership, Tenant, User
from .security import hash_password

# RFC 2606 reserves .invalid: no mail server can ever accept this address.
LOCAL_OWNER_EMAIL = "local-owner@desktop.invalid"
LOCAL_OWNER_NAME = "Learner"
LOCAL_WORKSPACE_NAME = "Personal"
# One value in every process: it serialises the first reads of a fresh install, so two of
# them cannot each decide the database is empty. The loser waits and reads the winner's rows.
_CREATE_LOCK_KEY = 0x6D746F73


def ensure_local_owner(session):
    """Return this install's ``(user, tenant)``, creating the local owner when missing.

    The desktop is local-first: the local owner exists even beside a real account that
    was signed in for cloud sync, because the person's local profile must always open
    without a wall. The account keeps its own tenant and data; this owner has the
    personal workspace the desktop starts in.
    """
    session.execute(text("SELECT pg_advisory_xact_lock(:key)"), {"key": _CREATE_LOCK_KEY})
    user = session.scalar(
        select(User).where(
            User.is_local_owner.is_(True),
            User.disabled.is_(False),
            User.deleted_at.is_(None),
        )
    )
    if user is None:
        user = User(
            id=uuid4(),
            email=LOCAL_OWNER_EMAIL,
            # Discarded immediately: nobody, including the person, can sign in with it.
            password_hash=hash_password(secrets.token_urlsafe(48)),
            display_name=LOCAL_OWNER_NAME,
            # Publish and invites are gated on this flag; a local owner has no mailbox to
            # verify, and blocking those actions offline would make the install useless.
            email_verified=True,
            is_local_owner=True,
        )
        tenant = Tenant(id=uuid4(), name=LOCAL_WORKSPACE_NAME, kind="personal")
        session.add_all([user, tenant])
        session.flush()
        session.add(Membership(user_id=user.id, tenant_id=tenant.id, role="owner"))
        session.flush()
        return user, tenant
    tenant = session.scalar(
        select(Tenant)
        .join(Membership, Membership.tenant_id == Tenant.id)
        .where(Membership.user_id == user.id, Membership.revoked_at.is_(None))
        .order_by(Tenant.created_at)
    )
    return (user, tenant) if tenant is not None else None
