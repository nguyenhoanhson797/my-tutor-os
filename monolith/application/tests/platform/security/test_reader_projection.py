"""Learner and public reader views never carry answer keys, explanations, or instructor blocks."""

import json
from uuid import UUID, uuid4

from fastapi import APIRouter

from mytutoros.platform.courses import service as courses
from mytutoros.platform.courses.models import CourseDraft, CourseRelease, ReleaseAnswer
from mytutoros.platform.identity.service import actor_for_user, signup


def test_learner_and_public_views_strip_answers_explanations_and_instructor_blocks(pg_session):
    from mytutoros.platform.catalog import service
    from mytutoros.platform.catalog.models import CatalogListing, CatalogReview
    from mytutoros.platform.learning.models import Enrollment
    from mytutoros.platform.moderation.models import ModerationAudit, ModerationReport
    from mytutoros.platform.notifications.models import Notification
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

    owner, viewer, operator = actor("owner"), actor("viewer"), actor("operator", True)
    quiz = {
        "id": str(uuid4()),
        "type": "quiz.true_false",
        "schemaVersion": 1,
        "data": {
            "prompt": "Water boils at 100C?",
            "answer": {"value": True},
            "explanation": "SECRET-EXPLANATION",
        },
    }
    instructor_only = {
        "id": str(uuid4()),
        "type": "heading",
        "schemaVersion": 1,
        "visibility": "instructor",
        "data": {"text": "INSTRUCTOR-ONLY-BLOCK", "level": 2},
    }
    learner_heading = {
        "id": str(uuid4()),
        "type": "heading",
        "schemaVersion": 1,
        "data": {"text": "Learner heading", "level": 2},
    }
    lesson = {
        "id": str(uuid4()),
        "title": "Lesson",
        "position": 0,
        "blocks": [learner_heading, quiz, instructor_only],
    }
    draft = courses.create_course(
        session,
        owner,
        {
            "title": "Public course",
            "modules": [{"id": str(uuid4()), "title": "M", "position": 0, "lessons": [lesson]}],
        },
    )
    release = courses.publish_course(session, owner, UUID(draft["id"]), 1)
    # Submission approves immediately, so the listing is already public for the views below.
    listing = service.submit_listing(session, owner, release.id, "technical", "en")
    assert listing["state"] == "approved"

    views = {
        "learner release": courses.get_reader_release(session, viewer, release.id),
        "public catalog preview": service.preview(session, viewer, listing["id"])["release"],
    }
    for name, view in views.items():
        text = json.dumps(view)
        assert "Learner heading" in text, name
        for leaked in ("SECRET-EXPLANATION", '"answer"', '"explanation"', "INSTRUCTOR-ONLY-BLOCK"):
            assert leaked not in text, f"{name} leaked {leaked}"
