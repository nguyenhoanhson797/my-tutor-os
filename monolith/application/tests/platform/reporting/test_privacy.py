from uuid import uuid4

import pytest

from mytutoros.platform.courses.models import CourseDraft, CourseRelease
from mytutoros.platform.errors import PlatformError
from mytutoros.platform.identity.models import Membership, Tenant
from mytutoros.platform.identity.service import actor_for_user, signup
from mytutoros.platform.learning.models import Enrollment, PrivateNote


def test_org_aggregate_has_no_private_notes_or_personal_tenant_records(pg_session):
    from mytutoros.platform.reporting.service import organization_report

    session = pg_session
    for model in (CourseDraft, CourseRelease, Enrollment, PrivateNote):
        model.__table__.create(session.connection(), checkfirst=True)
    user, personal = signup(session, "owner@example.test", "SafePassword123!", "Owner")
    org = Tenant(name="Org", kind="organization")
    session.add(org)
    session.flush()
    session.add(Membership(tenant_id=org.id, user_id=user.id, role="owner"))
    session.flush()
    actor = actor_for_user(session, user.id, org.id, uuid4())
    course = CourseDraft(tenant_id=personal.id, owner_id=user.id, title="Course", content={})
    session.add(course)
    session.flush()
    release = CourseRelease(
        course_id=course.id,
        tenant_id=personal.id,
        owner_id=user.id,
        release_number=1,
        draft_revision=1,
        content_hash="a" * 64,
        snapshot={},
    )
    session.add(release)
    session.flush()
    enrolled = Enrollment(
        tenant_id=org.id,
        learner_id=user.id,
        course_id=course.id,
        release_id=release.id,
        progress_percent=50,
    )
    session.add_all(
        [
            enrolled,
            Enrollment(
                tenant_id=personal.id,
                learner_id=user.id,
                course_id=course.id,
                release_id=release.id,
            ),
        ]
    )
    session.flush()
    session.add(
        PrivateNote(
            enrollment_id=enrolled.id,
            release_id=release.id,
            block_id=uuid4(),
            content={"reflection": "PRIVATE SECRET"},
        )
    )
    session.flush()
    result = organization_report(session, actor, org.id)
    assert result["enrollments"] == 1
    assert result["average_progress_percent"] == 50
    assert set(result) == {
        "tenant_id",
        "enrollments",
        "completed_enrollments",
        "average_progress_percent",
        "privacy_policy",
    }
    assert "PRIVATE SECRET" not in str(result)
    with pytest.raises(PlatformError):
        organization_report(session, actor, personal.id)
