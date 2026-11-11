from datetime import timedelta
import secrets

from sqlalchemy import select

from mytutoros.platform.context import ResourceRef
from mytutoros.platform.errors import PlatformError
from mytutoros.platform.events.outbox import append_event
from mytutoros.platform.identity.models import User, utcnow
from mytutoros.platform.identity.security import digest
from mytutoros.platform.identity.service import actor_for_user
from mytutoros.platform.notifications.service import notify
from mytutoros.platform.sharing.models import CourseGrant, CourseInvite
from mytutoros.platform.sharing.service import READ_ACTIONS, manage_course

INVITE_TTL = timedelta(days=7)
DEFAULT_ACTIONS = ("course.read", "release.read")


def _normal_email(value):
    email = value.strip().casefold()
    if "@" not in email or len(email) > 320:
        raise PlatformError("validation_error")
    return email


def create_invite(session, actor, course_id, email, actions=None):
    actor = actor_for_user(session, actor.user_id, actor.tenant_id, actor.session_id)
    course = manage_course(session, actor, course_id)
    invited_email = _normal_email(email)
    granted = sorted(set(actions if actions is not None else DEFAULT_ACTIONS))
    if not granted or not set(granted) <= READ_ACTIONS:
        raise PlatformError("validation_error")
    invite = CourseInvite(
        course_id=course.id,
        source_tenant_id=course.tenant_id,
        created_by=actor.user_id,
        invited_email=invited_email,
        token_digest=None,
        actions=granted,
        expires_at=utcnow() + INVITE_TTL,
    )
    session.add(invite)
    session.flush()
    append_event(
        session,
        actor,
        "invite.created",
        ResourceRef("invite", invite.id, actor.tenant_id, actor.user_id),
        str(invite.id),
        {"invite_id": str(invite.id)},
    )
    invitee = session.scalar(
        select(User).where(
            User.email == invited_email, User.disabled.is_(False), User.deleted_at.is_(None)
        )
    )
    if invitee is not None:
        notify(
            session,
            actor.tenant_id,
            invitee.id,
            "invite_received",
            "Course invitation",
            course.title,
            {"type": "invite", "id": str(invite.id), "course_id": str(course.id)},
            dedupe_key=f"invite:{invite.id}",
        )
    return invite


def issue_accept_token(session, invite):
    """Mint a fresh accept token. Its digest replaces any earlier one, so old links die."""
    token = secrets.token_urlsafe(32)
    invite.token_digest = digest(token)
    session.flush()
    return token


def accept_invite(session, actor, token):
    actor = actor_for_user(session, actor.user_id, actor.tenant_id, actor.session_id)
    now = utcnow()
    invite = session.scalar(
        select(CourseInvite).where(CourseInvite.token_digest == digest(token)).with_for_update()
    )
    if (
        invite is None
        or invite.revoked_at is not None
        or invite.accepted_at is not None
        or invite.expires_at <= now
    ):
        raise PlatformError("invite_unavailable", "Invite is no longer available", 410)
    user = session.get(User, actor.user_id)
    if user is None or user.email != invite.invited_email:
        raise PlatformError("invite_email_mismatch", "Sign in with the invited email", 403)
    session.add(
        CourseGrant(
            course_id=invite.course_id,
            source_tenant_id=invite.source_tenant_id,
            created_by=invite.created_by,
            scope="user",
            target_id=actor.user_id,
            actions=list(invite.actions),
        )
    )
    invite.accepted_by = actor.user_id
    invite.accepted_at = now
    session.flush()
    return {"course_id": str(invite.course_id), "status": "accepted"}


def invite_state(invite, now):
    """The public state of an invite: valid, expired, accepted or invalid.

    A revoked invite reads as invalid, the same as an unknown token, so a revocation
    is never disclosed to someone who holds the link.
    """
    if invite is None or invite.revoked_at is not None:
        return "invalid"
    if invite.accepted_at is not None:
        return "accepted"
    if invite.expires_at <= now:
        return "expired"
    return "valid"


def lookup_invite_state(session, token):
    """Read-only pre-check for the accept page. It takes no row lock and writes nothing."""
    invite = session.scalar(select(CourseInvite).where(CourseInvite.token_digest == digest(token)))
    return invite_state(invite, utcnow())


def invite_view(invite):
    return {
        "id": str(invite.id),
        "course_id": str(invite.course_id),
        "invited_email": invite.invited_email,
        "status": "pending",
        "expires_at": invite.expires_at.isoformat(),
    }
