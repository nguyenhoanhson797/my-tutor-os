"""Permanent guards for private-search leakage and revoked public access."""

from uuid import UUID, uuid4

from fastapi import APIRouter
import pytest

from mytutoros.platform.courses import service as courses
from mytutoros.platform.courses.models import CourseDraft, CourseRelease, ReleaseAnswer
from mytutoros.platform.errors import PlatformError
from mytutoros.platform.identity.service import actor_for_user, signup
from mytutoros.platform.notifications.models import Notification


def test_listing_publication_reviews_and_takedown(pg_session):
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
            "title": "Published title",
            "modules": [{"id": str(uuid4()), "title": "M", "position": 0, "lessons": [lesson]}],
        },
    )
    release = courses.publish_course(session, owner, UUID(draft["id"]), 1)
    # Submission approves immediately, so the listing is public from this point.
    listing = service.submit_listing(session, owner, release.id, "technical", "en")
    assert listing["state"] == "approved"
    assert [row["id"] for row in service.search(session, learner)["items"]] == [listing["id"]]
    from mytutoros.platform.admin.service import preview as operator_preview

    with pytest.raises(PlatformError):
        operator_preview(session, learner, UUID(listing["id"]))
    assert (
        operator_preview(session, operator, UUID(listing["id"]))["release"]["title"]
        == "Published title"
    )
    session.get(CourseDraft, release.course_id).title = "Private secret title"
    session.flush()
    assert service.search(session, learner, query="Private secret")["items"] == []
    assert len(service.search(session, learner, query="Published")["items"]) == 1
    assert service.preview(session, learner, listing["id"])["release"]["title"] == "Published title"
    from mytutoros.platform.context import ResourceRef

    ref = ResourceRef("release", release.id, release.tenant_id, release.owner_id)
    assert service.evaluate_public_release_policy(session, learner, ref, "release.read")
    assert not service.evaluate_public_release_policy(session, learner, ref, "release.export")
    courses.get_reader_release(session, learner, release.id)
    with pytest.raises(PlatformError):
        service.review_listing(session, learner, listing["id"], 5, "Useful")
    session.add(
        Enrollment(
            tenant_id=learner.tenant_id,
            learner_id=learner.user_id,
            release_id=release.id,
            course_id=release.course_id,
        )
    )
    session.flush()
    assert service.review_listing(session, learner, listing["id"], 5, "Useful")["verified_use"]
    report = report_listing(session, learner, listing["id"], "copyright", "Rights concern")
    resolve_report(session, operator, UUID(report["id"]), "takedown", "rights")
    # A removed listing is not operator-approvable through the decision path by a non-operator.
    with pytest.raises(PlatformError):
        decide_listing(session, learner, listing["id"], "approve", "Not an operator")
    assert service.search(session, learner)["items"] == []
    assert not service.evaluate_public_release_policy(session, learner, ref, "release.read")
    with pytest.raises(PlatformError):
        courses.get_reader_release(session, learner, release.id)
    assert appeal_listing(session, owner, listing["id"], "I own the rights")["state"] == "appealed"
    # The creator cannot decide their own appeal. Only an operator can approve it.
    with pytest.raises(PlatformError):
        decide_listing(session, owner, listing["id"], "approve", "Self approval")
    assert not service.evaluate_public_release_policy(session, learner, ref, "release.read")
    decide_listing(session, operator, listing["id"], "approve", "appeal accepted")
    assert service.evaluate_public_release_policy(session, learner, ref, "release.read")
    # Suspend, then restore with no appeal. Both are operator decisions with audit rows.
    decide_listing(session, operator, listing["id"], "suspend", "Pending review")
    assert service.search(session, learner)["items"] == []
    decide_listing(session, operator, listing["id"], "restore", "Review cleared")
    assert [row["id"] for row in service.search(session, learner)["items"]] == [listing["id"]]
    # Takedown, appeal, approval, suspension, restore: five decisions. Submission writes no audit row.
    assert session.query(ModerationAudit).count() == 5
