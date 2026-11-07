"""A takedown needs a public listing, and a dismissal leaves the listing exactly as it was."""

from uuid import UUID, uuid4

from fastapi import APIRouter
import pytest
from sqlalchemy import func, select

from mytutoros.platform.courses import service as courses
from mytutoros.platform.courses.models import CourseDraft, CourseRelease, ReleaseAnswer
from mytutoros.platform.errors import PlatformError
from mytutoros.platform.identity.service import actor_for_user, signup
from mytutoros.platform.notifications import service as notifications
from mytutoros.platform.notifications.models import Notification


def _world(session):
    from mytutoros.platform.catalog import service
    from mytutoros.platform.catalog.models import CatalogListing, CatalogReview
    from mytutoros.platform.learning.models import Enrollment
    from mytutoros.platform.moderation.models import ModerationAudit, ModerationReport
    from mytutoros.platform.moderation.service import decide_listing, report_listing, resolve_report
    from mytutoros.platform.sharing import register as register_sharing
    from mytutoros.platform.sharing.models import CourseGrant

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
        # Submission approves immediately, so the listing is public as soon as it is returned.
        return service.submit_listing(session, owner, release.id, "technical", "en")

    return {
        "session": session,
        "owner": owner,
        "learner": learner,
        "operator": operator,
        "publish": publish,
        "report_listing": report_listing,
        "decide_listing": decide_listing,
        "resolve_report": resolve_report,
        "CatalogListing": CatalogListing,
        "ModerationAudit": ModerationAudit,
        "ModerationReport": ModerationReport,
    }


def _kinds(session, owner, listing_id):
    rows = notifications.list_notifications(session, owner)["items"]
    return [row["kind"] for row in rows if row["ref"]["id"] == listing_id]


def test_takedown_of_a_non_public_listing_conflicts_and_sends_no_notice(pg_session):
    world = _world(pg_session)
    session, owner, learner, operator = (
        world["session"],
        world["owner"],
        world["learner"],
        world["operator"],
    )
    listing = world["publish"]("Suspended before the takedown")
    listing_id = UUID(listing["id"])
    report = world["report_listing"](session, learner, listing_id, "copyright", "Rights concern")
    # The listing leaves the public catalog while the report is still open.
    world["decide_listing"](session, operator, listing_id, "suspend", "Pending review")
    before = _kinds(session, owner, listing["id"])

    with pytest.raises(PlatformError) as caught:
        world["resolve_report"](session, operator, UUID(report["id"]), "takedown", "rights")

    assert caught.value.code == "conflict"
    session.flush()
    row = session.get(world["CatalogListing"], listing_id)
    assert row.state == "suspended"
    assert session.get(world["ModerationReport"], UUID(report["id"])).state == "open"
    assert _kinds(session, owner, listing["id"]) == before
    assert "listing_removed" not in before


def test_dismiss_changes_only_the_report(pg_session):
    world = _world(pg_session)
    session, owner, learner, operator = (
        world["session"],
        world["owner"],
        world["learner"],
        world["operator"],
    )
    listing = world["publish"]("Dismissed report")
    listing_id = UUID(listing["id"])
    report = world["report_listing"](session, learner, listing_id, "misleading", "Looks wrong")
    row = session.get(world["CatalogListing"], listing_id)
    state_before, updated_before = row.state, row.updated_at
    audits_before = session.scalar(
        select(func.count())
        .select_from(world["ModerationAudit"])
        .where(world["ModerationAudit"].listing_id == listing_id)
    )
    kinds_before = _kinds(session, owner, listing["id"])

    result = world["resolve_report"](session, operator, UUID(report["id"]), "dismiss", "no fault")

    session.flush()
    assert result["state"] == "dismissed"
    row = session.get(world["CatalogListing"], listing_id)
    assert row.state == state_before == "approved"
    assert row.updated_at == updated_before
    audits_after = session.scalar(
        select(func.count())
        .select_from(world["ModerationAudit"])
        .where(world["ModerationAudit"].listing_id == listing_id)
    )
    assert audits_after == audits_before
    assert _kinds(session, owner, listing["id"]) == kinds_before
