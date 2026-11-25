"""Start learning: the learner's course list and the one enrollment a start creates, on real services.

Cases are about scope and writes: an own published course is offered, an unpublished draft and
another person's private course are not, an enrolled course is not offered again, and starting a
course creates exactly one enrollment however many times it is asked for.
"""

from __future__ import annotations

import asyncio
from uuid import UUID, uuid4

import pytest
from sqlalchemy import func, select

from mytutoros.platform.agent.tools import learner_service
from mytutoros.platform.agent.tools.learner import CoursesAvailableTool, CourseStartTool
from mytutoros.platform.courses import service as courses
from mytutoros.platform.errors import PlatformError
from mytutoros.platform.learning import service as learning
from mytutoros.platform.learning.models import Enrollment
from mytutoros.platform.paths.models import LearningPath, LearningPathFollow, LearningPathItem

pytestmark = pytest.mark.integration


def _run(tool, **kwargs):
    return asyncio.run(tool.execute(**kwargs))


@pytest.fixture(autouse=True)
def path_tables(planner_db):
    """The planner schema the agent tests share does not include the path tables."""
    session = planner_db[0]
    for model in (LearningPath, LearningPathItem, LearningPathFollow):
        model.__table__.create(session.connection(), checkfirst=True)
    return session


def _access(session, actor):
    def call(method, **kwargs):
        return getattr(learner_service, method)(session, actor, **kwargs)

    return call


def _outline(title):
    return {
        "title": title,
        "description": "A short course about the subject.",
        "modules": [
            {
                "id": str(uuid4()),
                "title": "Start",
                "position": 0,
                "lessons": [
                    {
                        "id": str(uuid4()),
                        "title": "First lesson",
                        "position": 0,
                        "estimated_minutes": 10,
                        "blocks": [
                            {
                                "id": str(uuid4()),
                                "type": "rich_text",
                                "schemaVersion": 1,
                                "data": {"markdown": "Read this first."},
                            }
                        ],
                    }
                ],
            }
        ],
    }


def _course(session, actor, title, publish=True):
    draft = courses.create_course(session, actor, _outline(title))
    if not publish:
        return UUID(draft["id"]), None
    release = courses.publish_course(session, actor, UUID(draft["id"]), 1)
    return UUID(draft["id"]), release.id


def _offered_ids(session, actor):
    return {
        item["course_id"] for item in learner_service.available_courses(session, actor)["courses"]
    }


def test_own_published_course_is_offered_and_its_draft_is_not(planner_db):
    session, actor, *_ = planner_db
    published_id, _ = _course(session, actor, "Own published")
    draft_id, _ = _course(session, actor, "Own draft", publish=False)

    offered = learner_service.available_courses(session, actor)["courses"]

    assert [item["course_id"] for item in offered] == [str(published_id)]
    assert offered[0]["is_own"] is True
    assert offered[0]["title"] == "Own published"
    assert offered[0]["module_count"] == 1
    assert offered[0]["lesson_count"] == 1
    assert str(draft_id) not in _offered_ids(session, actor)


def test_already_enrolled_course_is_not_offered_again(planner_db):
    session, actor, *_ = planner_db
    course_id, release_id = _course(session, actor, "Already in")
    learning.enroll(session, actor, release_id, f"enroll-{uuid4()}")

    assert str(course_id) not in _offered_ids(session, actor)


def test_another_persons_private_course_is_hidden(planner_db):
    session, actor, outsider, *_ = planner_db
    private_id, _ = _course(session, outsider, "Outsider private")

    assert str(private_id) not in _offered_ids(session, actor)


def test_start_creates_exactly_one_enrollment_and_is_idempotent(planner_db):
    session, actor, *_ = planner_db
    course_id, _ = _course(session, actor, "Start me")

    first = learner_service.start_course(session, actor, str(course_id))
    second = learner_service.start_course(session, actor, str(course_id))

    assert first["created"] is True
    assert second["created"] is False
    assert first["enrollment_id"] == second["enrollment_id"]
    assert first["route"] == f"/learn/courses/{first['enrollment_id']}"
    count = session.scalar(
        select(func.count())
        .select_from(Enrollment)
        .where(Enrollment.learner_id == actor.user_id, Enrollment.course_id == course_id)
    )
    assert count == 1
    assert str(course_id) not in _offered_ids(session, actor)


def test_start_refuses_a_course_the_learner_cannot_read(planner_db):
    session, actor, outsider, *_ = planner_db
    private_id, _ = _course(session, outsider, "Not yours")

    with pytest.raises(PlatformError) as error:
        learner_service.start_course(session, actor, str(private_id))

    assert error.value.code == "not_found"
    count = session.scalar(
        select(func.count()).select_from(Enrollment).where(Enrollment.course_id == private_id)
    )
    assert count == 0


def test_tools_report_the_offer_and_the_start_through_the_service(planner_db):
    session, actor, *_ = planner_db
    course_id, _ = _course(session, actor, "Tool path")
    access = _access(session, actor)

    listed = _run(CoursesAvailableTool({}, access))
    started = _run(CourseStartTool({}, access), course_id=str(course_id))
    again = _run(CourseStartTool({}, access), course_id=str(course_id))

    assert listed.success is True
    assert str(course_id) in listed.content
    assert started.success is True and '"created": true' in started.content
    assert again.success is True and '"created": false' in again.content
    refused = _run(CourseStartTool({}, access), course_id=str(uuid4()))
    assert refused.success is False
    assert "not available to this learner" in refused.content
