"""The learner tools against the real services and a real Postgres schema.

These cases are about scope and writes, not wording: another learner's id and a cross-tenant id are
``not_found`` through the tool, a recorded step goes through ``learning.service.save_progress`` and
lands once, and a graded answer never carries the key out of the service.
"""

from __future__ import annotations

import asyncio
import json
from uuid import UUID, uuid4

import pytest
from sqlalchemy import func, select

from mytutoros.platform.agent.tools import learner_service
from mytutoros.platform.agent.tools.learner import (
    PlanTodayTool,
    PracticeNextTool,
    ProgressMarkTool,
    ProgressReadTool,
    QuizCheckTool,
)
from mytutoros.platform.context import ActorContext
from mytutoros.platform.courses import service as courses
from mytutoros.platform.identity.models import Membership
from mytutoros.platform.identity.service import signup
from mytutoros.platform.learning import service as learning
from mytutoros.platform.learning.models import LearningActivity, LearningCommand, LessonProgress
from mytutoros.platform.paths import service as paths
from mytutoros.platform.paths.models import LearningPath, LearningPathFollow, LearningPathItem

CORRECT_OPTION = "Carbon is released as carbon dioxide"
WRONG_OPTION = "Carbon stays in the leaf"
EXPLANATION = "The plant releases carbon dioxide in respiration"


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
    """The worker's callable, with the test's own transaction instead of a fresh one."""

    def call(method, **kwargs):
        return getattr(learner_service, method)(session, actor, **kwargs)

    return call


def _course(session, actor):
    """A readable two-lesson course: one viewable block, one single-choice question."""
    rich_block, quiz_block = uuid4(), uuid4()
    view_lesson, quiz_lesson = uuid4(), uuid4()
    outline = {
        "title": "The Carbon Cycle",
        "modules": [
            {
                "id": str(uuid4()),
                "title": "Foundations",
                "position": 0,
                "lessons": [
                    {
                        "id": str(view_lesson),
                        "title": "Where carbon goes",
                        "position": 0,
                        "estimated_minutes": 10,
                        "blocks": [
                            {
                                "id": str(rich_block),
                                "type": "rich_text",
                                "schemaVersion": 1,
                                "data": {"markdown": "Carbon moves between air, plants and soil."},
                            }
                        ],
                    },
                    {
                        "id": str(quiz_lesson),
                        "title": "Check what moved",
                        "position": 1,
                        "estimated_minutes": 5,
                        "blocks": [
                            {
                                "id": str(quiz_block),
                                "type": "quiz.single_choice",
                                "schemaVersion": 1,
                                "data": {
                                    "prompt": "What happens to carbon in respiration?",
                                    "options": [
                                        {"id": "a", "text": WRONG_OPTION},
                                        {"id": "b", "text": CORRECT_OPTION},
                                    ],
                                    "answer": {"option_id": "b"},
                                    "explanation": EXPLANATION,
                                },
                            }
                        ],
                    },
                ],
            }
        ],
    }
    draft = courses.create_course(session, actor, outline)
    release = courses.publish_course(session, actor, UUID(draft["id"]), 1)
    enrollment = UUID(learning.enroll(session, actor, release.id, f"enroll-{uuid4()}")["id"])
    return {
        "course_id": UUID(draft["id"]),
        "release_id": release.id,
        "enrollment_id": enrollment,
        "view_lesson_id": view_lesson,
        "rich_block_id": rich_block,
        "quiz_lesson_id": quiz_lesson,
        "quiz_block_id": quiz_block,
    }


def _context(course):
    return {
        "lesson": {"id": str(course["quiz_lesson_id"])},
        "progress": {"id": str(course["enrollment_id"])},
    }


def _same_tenant_learner(session, actor):
    """A second learner in the same tenant: not an outsider, still not the owner."""
    user, _ = signup(session, f"{uuid4()}@test.invalid", "Strong-password-482!", "Classmate")
    membership = session.scalar(select(Membership).where(Membership.user_id == user.id))
    session.delete(membership)
    session.add(Membership(user_id=user.id, tenant_id=actor.tenant_id, role="learner"))
    session.flush()
    return ActorContext(user.id, actor.tenant_id, uuid4())


# --- quiz.check -----------------------------------------------------------------------------


def test_quiz_check_grades_the_real_question_and_returns_only_the_verdict(planner_db):
    session, actor, *_ = planner_db
    course = _course(session, actor)
    tool = QuizCheckTool(_context(course), _access(session, actor))

    right = _run(tool, block_id=str(course["quiz_block_id"]), response={"option_id": "b"})
    wrong = _run(tool, block_id=str(course["quiz_block_id"]), response={"option_id": "a"})

    assert json.loads(right.content) == {"correct": True, "feedback": "Correct"}
    assert json.loads(wrong.content) == {"correct": False, "feedback": "Try again"}
    serialized = right.content + wrong.content
    for forbidden in (CORRECT_OPTION, EXPLANATION, "option_id", "answer"):
        assert forbidden not in serialized


def test_quiz_check_refuses_an_option_that_is_not_in_the_question(planner_db):
    session, actor, *_ = planner_db
    course = _course(session, actor)
    tool = QuizCheckTool(_context(course), _access(session, actor))

    result = _run(tool, block_id=str(course["quiz_block_id"]), response={"option_id": "zzz"})

    assert result.success is False
    for forbidden in (CORRECT_OPTION, EXPLANATION, "option_id"):
        assert forbidden not in result.content


def test_quiz_check_refuses_another_learners_enrollment(planner_db):
    session, actor, outsider, *_ = planner_db
    course = _course(session, actor)
    context = {
        "lesson": {"id": str(course["quiz_lesson_id"])},
        "progress": {"id": str(course["enrollment_id"])},
    }

    result = _run(
        QuizCheckTool(context, _access(session, outsider)),
        block_id=str(course["quiz_block_id"]),
        response={"option_id": "b"},
    )

    assert result.success is False
    assert "not available to this learner" in result.content
    assert CORRECT_OPTION not in result.content


# --- progress.read --------------------------------------------------------------------------


def test_progress_read_reports_the_learners_own_record_without_keys(planner_db):
    session, actor, *_ = planner_db
    course = _course(session, actor)

    result = _run(
        ProgressReadTool({}, _access(session, actor)),
        enrollment_id=str(course["enrollment_id"]),
    )

    item = json.loads(result.content)["enrollments"][0]
    assert item["enrollment_id"] == str(course["enrollment_id"])
    assert item["current_lesson_id"] == str(course["view_lesson_id"])
    assert item["completed_lesson_ids"] == []
    assert item["scores"] == []
    for forbidden in (CORRECT_OPTION, EXPLANATION, "answer"):
        assert forbidden not in result.content


@pytest.mark.parametrize("stranger", ["outsider", "classmate"])
def test_cross_tenant_and_other_learner_ids_are_not_found(planner_db, stranger):
    session, actor, outsider, enrollment, *_ = planner_db
    other = outsider if stranger == "outsider" else _same_tenant_learner(session, actor)

    result = _run(ProgressReadTool({}, _access(session, other)), enrollment_id=str(enrollment))

    assert result.success is False
    assert "not available to this learner" in result.content


def test_the_plan_is_built_from_the_callers_own_enrollments(planner_db):
    session, actor, outsider, enrollment, *_ = planner_db

    plan = learner_service.today_plan(session, outsider)

    assert all(step.get("enrollment_id") != str(enrollment) for step in plan["steps"])


def test_practice_next_and_progress_mark_refuse_a_cross_tenant_id(planner_db):
    session, actor, outsider, enrollment, lesson, block, _ = planner_db
    for stranger in (outsider, _same_tenant_learner(session, actor)):
        access = _access(session, stranger)
        next_step = _run(PracticeNextTool({}, access), enrollment_id=str(enrollment))
        marked = _run(
            ProgressMarkTool({}, access),
            enrollment_id=str(enrollment),
            lesson_id=str(lesson),
            block_ids=[str(block)],
        )
        assert next_step.success is False and marked.success is False
        assert "not available to this learner" in next_step.content
        assert "not available to this learner" in marked.content
    assert (
        session.scalar(
            select(func.count())
            .select_from(LearningCommand)
            .where(LearningCommand.operation == "progress")
        )
        == 0
    )


# --- practice.next --------------------------------------------------------------------------


def test_practice_next_offers_a_real_lesson_and_writes_nothing(planner_db):
    session, actor, *_ = planner_db
    course = _course(session, actor)
    attempts_before = session.scalar(select(func.count()).select_from(LearningActivity))

    result = _run(
        PracticeNextTool({}, _access(session, actor)), enrollment_id=str(course["enrollment_id"])
    )

    step = json.loads(result.content)
    assert step["kind"] in {"lesson", "practice", "review"}
    assert step["lesson_id"] in {
        str(course["view_lesson_id"]),
        str(course["quiz_lesson_id"]),
    }
    # A lesson step names the quiz block to practise when the lesson has one, and never its key.
    assert "block_id" in step
    assert CORRECT_OPTION not in result.content and EXPLANATION not in result.content
    assert session.scalar(select(func.count()).select_from(LearningActivity)) == attempts_before
    assert (
        session.scalar(
            select(func.count())
            .select_from(LearningCommand)
            .where(LearningCommand.operation == "progress")
        )
        == 0
    )


# --- progress.mark --------------------------------------------------------------------------


def test_progress_mark_writes_through_the_service_and_is_idempotent(planner_db):
    session, actor, *_ = planner_db
    course = _course(session, actor)
    tool = ProgressMarkTool(
        {
            "lesson": {"id": str(course["view_lesson_id"])},
            "progress": {"id": str(course["enrollment_id"])},
        },
        _access(session, actor),
    )

    first = _run(tool, block_ids=[str(course["rich_block_id"])])
    second = _run(tool, block_ids=[str(course["rich_block_id"])])

    assert first.success and second.success
    assert json.loads(first.content) == json.loads(second.content)
    progress = session.scalar(
        select(LessonProgress).where(
            LessonProgress.enrollment_id == course["enrollment_id"],
            LessonProgress.lesson_id == course["view_lesson_id"],
        )
    )
    assert progress.completed_block_ids == [str(course["rich_block_id"])]
    # One service command, and one activity row for the block that became complete.
    assert (
        session.scalar(
            select(func.count())
            .select_from(LearningCommand)
            .where(LearningCommand.operation == "progress")
        )
        == 1
    )
    assert session.scalar(select(func.count()).select_from(LearningActivity)) == 1


def test_progress_mark_records_the_same_step_for_a_second_enrollment(planner_db):
    """A new release of the same course is a second enrollment with the same lesson ids.

    The idempotency key names the enrollment, so marking the step in the new enrollment records
    it there instead of replaying the first enrollment's stored result.
    """
    session, actor, *_ = planner_db
    course = _course(session, actor)
    courses.update_course(
        session, actor, course["course_id"], {"title": "The Carbon Cycle, second edition"}, 1
    )
    release_two = courses.publish_course(session, actor, course["course_id"], 2)
    second = UUID(learning.enroll(session, actor, release_two.id, f"enroll-{uuid4()}")["id"])
    assert second != course["enrollment_id"]

    def mark(enrollment_id):
        tool = ProgressMarkTool(
            {
                "lesson": {"id": str(course["view_lesson_id"])},
                "progress": {"id": str(enrollment_id)},
            },
            _access(session, actor),
        )
        return _run(tool, block_ids=[str(course["rich_block_id"])])

    first = mark(course["enrollment_id"])
    replayed = mark(second)

    assert first.success and replayed.success
    assert json.loads(first.content)["enrollment_id"] == str(course["enrollment_id"])
    assert json.loads(replayed.content)["enrollment_id"] == str(second)
    for enrollment_id in (course["enrollment_id"], second):
        assert (
            session.scalar(
                select(func.count())
                .select_from(LessonProgress)
                .where(
                    LessonProgress.enrollment_id == enrollment_id,
                    LessonProgress.lesson_id == course["view_lesson_id"],
                )
            )
            == 1
        )


def test_progress_mark_refuses_a_block_that_is_not_in_the_lesson(planner_db):
    session, actor, *_ = planner_db
    course = _course(session, actor)
    tool = ProgressMarkTool(
        {
            "lesson": {"id": str(course["view_lesson_id"])},
            "progress": {"id": str(course["enrollment_id"])},
        },
        _access(session, actor),
    )

    result = _run(tool, block_ids=[str(uuid4())])

    assert result.success is False
    assert "block id from the lesson" in result.content
    assert (
        session.scalar(
            select(func.count())
            .select_from(LearningCommand)
            .where(LearningCommand.operation == "progress")
        )
        == 0
    )


# --- plan.today -----------------------------------------------------------------------------


def test_plan_today_starts_with_the_followed_path(planner_db):
    session, actor, *_ = planner_db
    course = _course(session, actor)
    path = paths.create_path(
        session, actor, "Carbon", items=[{"release_id": course["release_id"]}], visibility="public"
    )
    paths.follow_path(session, actor, UUID(path["id"]))

    plan = learner_service.today_plan(session, actor)

    assert plan["steps"], "a followed path with a readable course has at least one step"
    first = plan["steps"][0]
    assert first["kind"] == "lesson"
    assert first["enrollment_id"] == str(course["enrollment_id"])
    assert first["lesson_id"] == str(course["view_lesson_id"])
    assert len(plan["steps"]) <= 5


def test_plan_today_says_so_plainly_when_nothing_is_due(planner_db):
    session, actor, *_ = planner_db
    # A brand-new learner owns no enrollment and follows no path.
    newcomer, _ = signup(session, f"{uuid4()}@test.invalid", "Strong-password-482!", "Newcomer")
    membership = session.scalar(select(Membership).where(Membership.user_id == newcomer.id))
    fresh = ActorContext(newcomer.id, membership.tenant_id, uuid4())

    plan = learner_service.today_plan(session, fresh)

    assert plan["steps"] == []
    assert "Nothing is due today" in plan["note"]
