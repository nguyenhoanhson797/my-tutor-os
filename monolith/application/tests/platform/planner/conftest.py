from datetime import timedelta
from uuid import UUID, uuid4

import pytest

from mytutoros.platform.agent.models import AgentConversation, DraftProposal
from mytutoros.platform.catalog.models import CatalogListing
from mytutoros.platform.context import ActorContext
from mytutoros.platform.courses import service as courses
from mytutoros.platform.courses.models import CourseDraft, CourseRelease, ReleaseAnswer
from mytutoros.platform.identity.models import utcnow
from mytutoros.platform.identity.service import signup
from mytutoros.platform.learning import service as learning
from mytutoros.platform.learning.models import (
    Attempt,
    Enrollment,
    LearningActivity,
    LearningCommand,
    LessonProgress,
    PrivateNote,
)
from mytutoros.platform.mastery.models import Evidence
from mytutoros.platform.memory.models import (
    MemoryConsolidation,
    MemoryFact,
    MemoryNote,
    MemoryPreference,
)
from mytutoros.platform.notifications.models import Notification
from mytutoros.platform.organizations.models import Group, GroupMember, LinkRedemption
from mytutoros.platform.planner.models import Goal, LearningPlan, LearningProfile, PlanCommand
from mytutoros.platform.planner.router import register
from mytutoros.platform.sharing.models import CourseGrant


@pytest.fixture
def planner_db(pg_session):
    session = pg_session
    for model in (
        CourseDraft,
        CourseRelease,
        ReleaseAnswer,
        Enrollment,
        Attempt,
        LessonProgress,
        PrivateNote,
        LearningCommand,
        LearningActivity,
        Goal,
        LearningProfile,
        LearningPlan,
        PlanCommand,
        MemoryPreference,
        MemoryFact,
        MemoryNote,
        MemoryConsolidation,
        Evidence,
        # Sharing and organization rows that the agent write's authorization reads.
        Group,
        GroupMember,
        CourseGrant,
        LinkRedemption,
        CatalogListing,
        Notification,
        # Agent proposal/conversation storage, written by task starts and the worker.
        AgentConversation,
        DraftProposal,
    ):
        model.__table__.create(session.connection())
    registry = session.info["platform_registry"]
    registry.resource_resolvers.update(
        {
            "course": courses.resolve_course,
            "release": courses.resolve_release,
            "enrollment": learning.resolve_enrollment,
        }
    )
    register(registry)
    user, tenant = signup(session, f"{uuid4()}@test.invalid", "Strong-password-482!", "Learner")
    other, other_tenant = signup(
        session, f"{uuid4()}@test.invalid", "Strong-password-482!", "Other"
    )
    actor = ActorContext(user.id, tenant.id, uuid4())
    outsider = ActorContext(other.id, other_tenant.id, uuid4())
    lesson, block = uuid4(), uuid4()
    outline = {
        "title": "Course",
        "modules": [
            {
                "id": str(uuid4()),
                "title": "Module",
                "position": 0,
                "lessons": [
                    {
                        "id": str(lesson),
                        "title": "Lesson",
                        "position": 0,
                        "estimated_minutes": 20,
                        "blocks": [
                            {
                                "id": str(block),
                                "type": "quiz.true_false",
                                "schemaVersion": 1,
                                "data": {"prompt": "True?", "answer": {"value": True}},
                            }
                        ],
                    }
                ],
            }
        ],
    }
    draft = courses.create_course(session, actor, outline)
    release = courses.publish_course(session, actor, UUID(draft["id"]), 1)
    enrollment = UUID(learning.enroll(session, actor, release.id, "enroll")["id"])
    yield session, actor, outsider, enrollment, lesson, block, (utcnow() + timedelta(days=2)).date()
