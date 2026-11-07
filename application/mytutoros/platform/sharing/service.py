import secrets

from sqlalchemy import select

from mytutoros.platform.context import ResourceRef
from mytutoros.platform.courses.models import CourseDraft, CourseRelease
from mytutoros.platform.errors import PlatformError
from mytutoros.platform.identity.models import Membership, User, utcnow
from mytutoros.platform.identity.security import digest
from mytutoros.platform.identity.service import actor_for_user
from mytutoros.platform.permissions import authorize
from mytutoros.platform.sharing.models import CourseGrant

READ_ACTIONS = frozenset({"course.read", "release.read"})


def _current(session, actor):
    return actor_for_user(session, actor.user_id, actor.tenant_id, actor.session_id)


def manage_course(session, actor, course_id):
    actor = _current(session, actor)
    course = session.get(CourseDraft, course_id)
    if course is None:
        raise PlatformError("not_found")
    authorize(
        session,
        actor,
        "course.share",
        ResourceRef("course", course.id, course.tenant_id, course.owner_id),
    )
    return course


def create_grant(session, actor, course_id, scope, target_id=None, actions=None, expires_at=None):
    course = manage_course(session, actor, course_id)
    actions = set(actions if actions is not None else {"course.read", "release.read"})
    if (
        not actions
        or not actions <= READ_ACTIONS
        or scope not in {"user", "organization", "group", "unlisted"}
    ):
        raise PlatformError("validation_error")
    if expires_at and (expires_at.tzinfo is None or expires_at <= utcnow()):
        raise PlatformError("validation_error")
    if (
        scope in {"user", "organization", "group"}
        and target_id is None
        or scope == "unlisted"
        and target_id is not None
    ):
        raise PlatformError("validation_error")
    if scope == "user":
        user = session.get(User, target_id)
        if not user or user.disabled or user.deleted_at:
            raise PlatformError("not_found")
    if scope == "organization":
        from mytutoros.platform.identity.models import Tenant

        target = session.get(Tenant, target_id)
        if not target or target.kind != "organization" or target.id != course.tenant_id:
            raise PlatformError("not_found")
    if scope == "group":
        from mytutoros.platform.organizations.models import Group

        group = session.get(Group, target_id)
        if group is None or group.tenant_id != course.tenant_id:
            raise PlatformError("not_found")
    token = secrets.token_urlsafe(32) if scope == "unlisted" else None
    grant = CourseGrant(
        course_id=course.id,
        source_tenant_id=course.tenant_id,
        created_by=actor.user_id,
        scope=scope,
        target_id=target_id,
        token_digest=digest(token) if token else None,
        actions=sorted(actions),
        expires_at=expires_at,
    )
    session.add(grant)
    session.flush()
    return grant, token


def revoke_grant(session, actor, grant_id):
    grant = session.scalar(select(CourseGrant).where(CourseGrant.id == grant_id).with_for_update())
    if not grant:
        raise PlatformError("not_found")
    manage_course(session, actor, grant.course_id)
    grant.revoked_at = utcnow()
    session.flush()


def redeem_unlisted(session, actor, token):
    actor = _current(session, actor)
    grant = session.scalar(
        select(CourseGrant)
        .where(CourseGrant.token_digest == digest(token), CourseGrant.revoked_at.is_(None))
        .with_for_update()
    )
    if not grant or grant.expires_at and grant.expires_at <= utcnow():
        raise PlatformError("not_found")
    from mytutoros.platform.organizations.models import LinkRedemption

    existing = session.scalar(
        select(LinkRedemption).where(
            LinkRedemption.grant_id == grant.id, LinkRedemption.user_id == actor.user_id
        )
    )
    if not existing:
        session.add(LinkRedemption(grant_id=grant.id, user_id=actor.user_id))
        session.flush()
    return {"course_id": str(grant.course_id)}


def evaluate_read_policy(session, actor, resource, action):
    if resource.kind not in {"course", "release"} or action not in READ_ACTIONS:
        return False
    actor = _current(session, actor)
    if resource.kind == "release":
        release = session.get(CourseRelease, resource.id)
        if not release or release.tenant_id != resource.tenant_id:
            return False
        course_id = release.course_id
    else:
        course_id = resource.id
    course = session.get(CourseDraft, course_id)
    if not course or course.tenant_id != resource.tenant_id:
        return False
    from mytutoros.platform.organizations.models import Group, GroupMember, LinkRedemption

    grants = session.scalars(
        select(CourseGrant)
        .where(
            CourseGrant.course_id == course_id,
            CourseGrant.source_tenant_id == course.tenant_id,
            CourseGrant.revoked_at.is_(None),
        )
        .execution_options(populate_existing=True)
    )
    for grant in grants:
        if action not in grant.actions or grant.expires_at and grant.expires_at <= utcnow():
            continue
        if grant.scope == "user" and grant.target_id == actor.user_id:
            return True
        if grant.scope == "organization" and session.scalar(
            select(Membership.id).where(
                Membership.tenant_id == grant.target_id,
                Membership.user_id == actor.user_id,
                Membership.revoked_at.is_(None),
            )
        ):
            return True
        if grant.scope == "group" and session.scalar(
            select(GroupMember.id)
            .join(Group, Group.id == GroupMember.group_id)
            .join(Membership, Membership.tenant_id == Group.tenant_id)
            .where(
                GroupMember.group_id == grant.target_id,
                GroupMember.user_id == actor.user_id,
                GroupMember.revoked_at.is_(None),
                Membership.user_id == actor.user_id,
                Membership.revoked_at.is_(None),
            )
        ):
            return True
        if grant.scope == "unlisted" and session.scalar(
            select(LinkRedemption.id).where(
                LinkRedemption.grant_id == grant.id, LinkRedemption.user_id == actor.user_id
            )
        ):
            return True
    if resource.kind == "release" and action == "release.read":
        try:
            from mytutoros.platform.catalog.service import evaluate_public_release_policy
        except ModuleNotFoundError as error:
            if error.name not in {
                "mytutoros.platform.catalog",
                "mytutoros.platform.catalog.service",
            }:
                raise
            return False
        return bool(evaluate_public_release_policy(session, actor, resource, action))
    return False


def grant_view(grant):
    return {
        "id": str(grant.id),
        "course_id": str(grant.course_id),
        "scope": grant.scope,
        "target_id": str(grant.target_id) if grant.target_id else None,
        "actions": grant.actions,
        "expires_at": grant.expires_at.isoformat() if grant.expires_at else None,
        "revoked_at": grant.revoked_at.isoformat() if grant.revoked_at else None,
    }


def list_grants(session, actor, course_id):
    manage_course(session, actor, course_id)
    grants = session.scalars(
        select(CourseGrant)
        .where(CourseGrant.course_id == course_id)
        .order_by(CourseGrant.id)
        .limit(100)
    )
    return {"items": [grant_view(grant) for grant in grants], "next_cursor": None}
