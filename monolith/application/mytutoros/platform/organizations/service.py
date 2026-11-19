from datetime import timedelta
import secrets

from sqlalchemy import select

from mytutoros.platform.errors import PlatformError
from mytutoros.platform.identity.models import Membership, Tenant, User, utcnow
from mytutoros.platform.identity.security import digest
from mytutoros.platform.identity.service import actor_for_user
from mytutoros.platform.organizations.models import (
    Assignment,
    Group,
    GroupMember,
    Invitation,
    LibraryItem,
)


def current_actor(session, actor):
    return actor_for_user(session, actor.user_id, actor.tenant_id, actor.session_id)


def manage(session, actor):
    actor = current_actor(session, actor)
    tenant = session.get(Tenant, actor.tenant_id)
    if tenant.kind != "organization" or not actor.roles & {"admin", "owner"}:
        raise PlatformError("forbidden")
    return actor


def create_organization(session, actor, name):
    actor = current_actor(session, actor)
    if not isinstance(name, str) or not 1 <= len(name.strip()) <= 120:
        raise PlatformError("validation_error")
    tenant = Tenant(name=name.strip(), kind="organization")
    session.add(tenant)
    session.flush()
    session.add(Membership(tenant_id=tenant.id, user_id=actor.user_id, role="owner"))
    session.flush()
    return {"id": str(tenant.id), "name": tenant.name, "kind": tenant.kind}


def invite(session, actor, email, role):
    actor = manage(session, actor)
    if (
        role not in {"admin", "creator", "learner", "viewer"}
        or role == "admin"
        and "owner" not in actor.roles
    ):
        raise PlatformError("forbidden")
    email = email.strip().casefold()
    if "@" not in email or len(email) > 320:
        raise PlatformError("validation_error")
    token = secrets.token_urlsafe(32)
    invitation = Invitation(
        tenant_id=actor.tenant_id,
        invited_by=actor.user_id,
        email=email,
        role=role,
        token_digest=digest(token),
        expires_at=utcnow() + timedelta(days=7),
    )
    session.add(invitation)
    session.flush()
    return {
        "id": str(invitation.id),
        "token": token,
        "expires_at": invitation.expires_at.isoformat(),
    }


def accept_invitation(session, actor, token):
    actor = current_actor(session, actor)
    user = session.get(User, actor.user_id)
    invitation = session.scalar(
        select(Invitation).where(Invitation.token_digest == digest(token)).with_for_update()
    )
    if (
        not invitation
        or invitation.revoked_at
        or invitation.accepted_at
        or invitation.expires_at <= utcnow()
        or user.email != invitation.email
        or not user.email_verified
    ):
        raise PlatformError("not_found")
    # Revoked inviters cannot leave durable authority-bearing invitations behind.
    inviter = session.scalar(
        select(Membership).where(
            Membership.user_id == invitation.invited_by,
            Membership.tenant_id == invitation.tenant_id,
            Membership.revoked_at.is_(None),
        )
    )
    if (
        not inviter
        or inviter.role not in {"owner", "admin"}
        or invitation.role == "admin"
        and inviter.role != "owner"
    ):
        raise PlatformError("not_found")
    membership = session.scalar(
        select(Membership)
        .where(Membership.tenant_id == invitation.tenant_id, Membership.user_id == actor.user_id)
        .with_for_update()
    )
    if membership and not membership.revoked_at:
        raise PlatformError("conflict")
    if membership:
        membership.role, membership.revoked_at = invitation.role, None
    else:
        session.add(
            Membership(tenant_id=invitation.tenant_id, user_id=actor.user_id, role=invitation.role)
        )
    invitation.accepted_at = utcnow()
    session.flush()
    return {"tenant_id": str(invitation.tenant_id), "role": invitation.role}


def revoke_invitation(session, actor, invitation_id):
    manage(session, actor)
    invitation = session.get(Invitation, invitation_id)
    if not invitation or invitation.tenant_id != actor.tenant_id:
        raise PlatformError("not_found")
    invitation.revoked_at = utcnow()


def revoke_member(session, actor, user_id):
    actor = manage(session, actor)
    membership = session.scalar(
        select(Membership)
        .where(Membership.tenant_id == actor.tenant_id, Membership.user_id == user_id)
        .with_for_update()
    )
    if not membership or membership.revoked_at:
        raise PlatformError("not_found")
    if membership.role == "owner" or membership.role == "admin" and "owner" not in actor.roles:
        raise PlatformError("forbidden")
    membership.revoked_at = utcnow()


def create_group(session, actor, name):
    actor = manage(session, actor)
    if not 1 <= len(name.strip()) <= 120:
        raise PlatformError("validation_error")
    group = Group(tenant_id=actor.tenant_id, name=name.strip())
    session.add(group)
    session.flush()
    return {"id": str(group.id), "name": group.name}


def add_group_member(session, actor, group_id, user_id):
    manage(session, actor)
    group = session.get(Group, group_id)
    membership = session.scalar(
        select(Membership).where(
            Membership.tenant_id == actor.tenant_id,
            Membership.user_id == user_id,
            Membership.revoked_at.is_(None),
        )
    )
    if not group or group.tenant_id != actor.tenant_id or not membership:
        raise PlatformError("not_found")
    member = session.scalar(
        select(GroupMember).where(GroupMember.group_id == group_id, GroupMember.user_id == user_id)
    )
    if member:
        member.revoked_at = None
    else:
        session.add(GroupMember(group_id=group_id, user_id=user_id))
    session.flush()


def remove_group_member(session, actor, group_id, user_id):
    manage(session, actor)
    group = session.get(Group, group_id)
    member = session.scalar(
        select(GroupMember)
        .where(GroupMember.group_id == group_id, GroupMember.user_id == user_id)
        .with_for_update()
    )
    if not group or group.tenant_id != actor.tenant_id or not member:
        raise PlatformError("not_found")
    member.revoked_at = utcnow()


def remove_library(session, actor, item_id):
    manage(session, actor)
    item = session.get(LibraryItem, item_id)
    if not item or item.tenant_id != actor.tenant_id:
        raise PlatformError("not_found")
    session.delete(item)


def remove_assignment(session, actor, assignment_id):
    manage(session, actor)
    assignment = session.get(Assignment, assignment_id)
    if not assignment or assignment.tenant_id != actor.tenant_id:
        raise PlatformError("not_found")
    session.delete(assignment)


def add_library(session, actor, release_id):
    actor = manage(session, actor)
    from mytutoros.platform.courses.service import get_reader_release

    get_reader_release(session, actor, release_id)
    item = session.scalar(
        select(LibraryItem).where(
            LibraryItem.tenant_id == actor.tenant_id, LibraryItem.release_id == release_id
        )
    )
    if not item:
        item = LibraryItem(tenant_id=actor.tenant_id, release_id=release_id, added_by=actor.user_id)
        session.add(item)
        session.flush()
    return {"id": str(item.id), "release_id": str(release_id)}


def list_library(session, actor):
    actor = current_actor(session, actor)
    from mytutoros.platform.courses.service import get_reader_release

    items = []
    for item in session.scalars(
        select(LibraryItem)
        .where(LibraryItem.tenant_id == actor.tenant_id)
        .order_by(LibraryItem.id)
        .limit(100)
    ):
        try:
            items.append(get_reader_release(session, actor, item.release_id))
        except PlatformError as error:
            if error.code not in {"not_found", "forbidden"}:
                raise
    return {"items": items, "next_cursor": None}


def assign(session, actor, release_id, learner_id, due_at=None):
    actor = manage(session, actor)
    if due_at and due_at.tzinfo is None:
        raise PlatformError("validation_error")
    from mytutoros.platform.courses.service import get_reader_release

    membership = session.scalar(
        select(Membership).where(
            Membership.tenant_id == actor.tenant_id,
            Membership.user_id == learner_id,
            Membership.revoked_at.is_(None),
        )
    )
    if not membership:
        raise PlatformError("not_found")
    learner = actor_for_user(session, learner_id, actor.tenant_id, actor.session_id)
    get_reader_release(session, actor, release_id)
    get_reader_release(session, learner, release_id)
    assignment = Assignment(
        tenant_id=actor.tenant_id,
        release_id=release_id,
        learner_id=learner_id,
        assigned_by=actor.user_id,
        due_at=due_at,
    )
    session.add(assignment)
    session.flush()
    return {"id": str(assignment.id), "release_id": str(release_id), "learner_id": str(learner_id)}


def list_assignments(session, actor):
    actor = current_actor(session, actor)
    from mytutoros.platform.courses.service import get_reader_release

    items = []
    for item in session.scalars(
        select(Assignment)
        .where(Assignment.tenant_id == actor.tenant_id, Assignment.learner_id == actor.user_id)
        .limit(100)
    ):
        try:
            release = get_reader_release(session, actor, item.release_id)
        except PlatformError as error:
            if error.code in {"not_found", "forbidden"}:
                continue
            raise
        items.append(
            {
                "id": str(item.id),
                "release_id": str(item.release_id),
                "title": release["title"],
                "due_at": item.due_at.isoformat() if item.due_at else None,
            }
        )
    return {"items": items, "next_cursor": None}
