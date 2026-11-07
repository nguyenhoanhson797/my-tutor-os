"""A moderation decision tells the listing's creator, and nobody else."""

from uuid import UUID, uuid4

from fastapi import APIRouter

from mytutoros.platform.courses import service as courses
from mytutoros.platform.courses.models import CourseDraft, CourseRelease, ReleaseAnswer
from mytutoros.platform.identity.service import actor_for_user, signup
from mytutoros.platform.notifications import service as notifications
from mytutoros.platform.notifications.models import Notification


def test_listing_decisions_notify_the_creator_only(pg_session):
    from mytutoros.platform.catalog import service
    from mytutoros.platform.catalog.models import CatalogListing, CatalogReview
    from mytutoros.platform.learning.models import Enrollment
    from mytutoros.platform.moderation.models import ModerationAudit, ModerationReport
    from mytutoros.platform.moderation.service import (
        appeal_listing,
        decide_listing,
        report_listing,
        resolve_report,
    )
    from mytutoros.platform.sharing import register as register_sharing
    from mytutoros.platform.sharing.models import CourseGrant

    session = pg_session
    for model in (
        CourseDraft,
        CourseRelease,
        ReleaseAnswer,
        Enrollment,
        CatalogListing,
        CatalogReview,
        ModerationReport,
        ModerationAudit,
        CourseGrant,
        Notification,
    ):
        model.__table__.create(session.connection(), checkfirst=True)
    session.info["platform_registry"].register_domain(
        "courses",
        APIRouter(),
        {"course": courses.resolve_course, "release": courses.resolve_release},
    )
    register_sharing(session.info["platform_registry"])

    def actor(name, operator=False):
        user, tenant = signup(session, name + "@example.test", "SafePassword123!", name)
        user.is_operator = operator
        user.email_verified = True
        session.flush()
        return actor_for_user(session, user.id, tenant.id, uuid4())

    owner, learner, operator = actor("owner"), actor("learner"), actor("operator", True)

    def publish(title):
        lesson = {
            "id": str(uuid4()),
            "title": "Visible",
            "position": 0,
            "blocks": [
                {
                    "id": str(uuid4()),
                    "type": "heading",
                    "schemaVersion": 1,
                    "data": {"text": "Public", "level": 2},
                }
            ],
        }
        draft = courses.create_course(
            session,
            owner,
            {
                "title": title,
                "modules": [{"id": str(uuid4()), "title": "M", "position": 0, "lessons": [lesson]}],
            },
        )
        release = courses.publish_course(session, owner, UUID(draft["id"]), 1)
        return service.submit_listing(session, owner, release.id, "technical", "en")

    # Submission approves immediately (open publishing), so the approval notice comes from submit.
    approved, removed = publish("Approve me"), publish("Reject me")
    report = report_listing(session, learner, removed["id"], "copyright", "Rights concern")
    resolve_report(session, operator, UUID(report["id"]), "takedown", "rights")
    appeal_listing(session, owner, removed["id"], "I own the rights")
    decide_listing(session, operator, removed["id"], "reject", "not suitable")
    # Takedown then operator restore on the approved listing, with no appeal in between.
    report = report_listing(session, learner, approved["id"], "copyright", "Rights concern")
    resolve_report(session, operator, UUID(report["id"]), "takedown", "rights")
    decide_listing(session, operator, approved["id"], "restore", "Rights cleared")
    # A repeat takedown and restore on the same listing must each send their own notice.
    report = report_listing(session, learner, approved["id"], "copyright", "Rights concern again")
    resolve_report(session, operator, UUID(report["id"]), "takedown", "rights")
    decide_listing(session, operator, approved["id"], "restore", "Cleared again")
    # Suspension takes the listing off the public catalog, so the creator hears about it too.
    decide_listing(session, operator, approved["id"], "suspend", "Pending review")
    assert service.search(session, learner)["items"] == []

    owner_rows = notifications.list_notifications(session, owner)["items"]
    approved_kinds = [row["kind"] for row in owner_rows if row["ref"]["id"] == approved["id"]]
    assert approved_kinds.count("listing_removed") == 2
    assert approved_kinds.count("listing_restored") == 2
    assert {(row["kind"], row["ref"]["id"]) for row in owner_rows} == {
        ("listing_approved", approved["id"]),
        ("listing_approved", removed["id"]),
        ("listing_removed", removed["id"]),
        ("listing_rejected", removed["id"]),
        ("listing_removed", approved["id"]),
        ("listing_restored", approved["id"]),
        ("listing_suspended", approved["id"]),
    }
    assert notifications.list_notifications(session, learner)["items"] == []
