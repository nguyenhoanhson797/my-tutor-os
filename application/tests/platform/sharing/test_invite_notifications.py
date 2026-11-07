"""An invite notifies the invitee when that email already has an account."""

from uuid import UUID, uuid4

from fastapi import APIRouter

from mytutoros.platform.courses import service as courses
from mytutoros.platform.courses.models import CourseDraft, CourseRelease, ReleaseAnswer
from mytutoros.platform.identity.service import actor_for_user, signup
from mytutoros.platform.notifications import service as notifications
from mytutoros.platform.notifications.models import Notification


def test_invite_notifies_an_existing_invitee_only(pg_session):
    from mytutoros.platform.sharing import register as register_sharing
    from mytutoros.platform.sharing.invites import create_invite
    from mytutoros.platform.sharing.models import CourseGrant, CourseInvite

    session = pg_session
    for model in (
        CourseDraft,
        CourseRelease,
        ReleaseAnswer,
        CourseGrant,
        CourseInvite,
        Notification,
    ):
        model.__table__.create(session.connection(), checkfirst=True)
    session.info["platform_registry"].register_domain(
        "courses",
        APIRouter(),
        {"course": courses.resolve_course, "release": courses.resolve_release},
    )
    register_sharing(session.info["platform_registry"])

    owner_user, owner_tenant = signup(session, "owner@example.test", "SafePassword123!", "Owner")
    owner = actor_for_user(session, owner_user.id, owner_tenant.id, uuid4())
    invitee_email = f"invitee-{uuid4().hex}@example.test"
    invitee_user, invitee_tenant = signup(session, invitee_email, "SafePassword123!", "Invitee")
    invitee = actor_for_user(session, invitee_user.id, invitee_tenant.id, uuid4())
    draft = courses.create_course(
        session,
        owner,
        {
            "title": "Shared course",
            "modules": [{"id": str(uuid4()), "title": "M", "position": 0, "lessons": []}],
        },
    )

    invite = create_invite(session, owner, UUID(draft["id"]), invitee_email)
    rows = notifications.list_notifications(session, invitee)["items"]
    assert [(row["kind"], row["ref"]["id"]) for row in rows] == [
        ("invite_received", str(invite.id))
    ]
    assert rows[0]["title"] == "Course invitation"
    assert rows[0]["body"] == "Shared course"

    # No account for this address, so nothing is created for anyone.
    create_invite(session, owner, UUID(draft["id"]), f"nobody-{uuid4().hex}@example.test")
    assert len(notifications.list_notifications(session, invitee)["items"]) == 1
