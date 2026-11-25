"""The chat quiz against the real services and a real Postgres schema.

Present, grade, and an attempt recorded: the grade path writes through
``learning.service.submit_attempt``. A foreign enrollment is refused at present and another
learner cannot grade a quiz that is not theirs, and the card the client receives carries no key.
"""

from __future__ import annotations

import json
from uuid import UUID

import pytest
from sqlalchemy import select

from mytutoros.platform.agent.tools import learner_service
from mytutoros.platform.errors import PlatformError
from mytutoros.platform.learning.models import Attempt, LearnerQuiz
from tests.platform.agent.test_learner_tools_db import _course, _same_tenant_learner


def test_present_then_grade_records_the_attempt_and_keeps_the_key_server_side(planner_db):
    session, actor, _, *_ = planner_db
    course = _course(session, actor)
    card = learner_service.present_quiz(
        session,
        actor,
        enrollment_id=str(course["enrollment_id"]),
        lesson_id=str(course["quiz_lesson_id"]),
        count=5,
    )
    assert card["type"] == "quiz"
    assert card["quiz_id"]
    assert card["questions"], "the lesson's own quiz block is reused"
    payload = json.dumps(card)
    # The card may show the options; it may never carry the key, the answer or the explanation.
    assert '"key"' not in payload
    assert '"answer"' not in payload
    assert '"explanation"' not in payload

    question = card["questions"][0]
    assert question["kind"] == "choice"
    assert question["source_block_id"] == str(course["quiz_block_id"])

    graded = learner_service.grade_quiz(
        session,
        actor,
        card["quiz_id"],
        [{"question_id": question["id"], "choice_id": "b"}],
    )
    assert graded["summary"]["correct"] == 1
    assert graded["results"][0]["recorded"] is True
    assert graded["results"][0]["pointer"]["block_id"] == str(course["quiz_block_id"])
    attempt = session.scalar(
        select(Attempt).where(Attempt.block_id == UUID(question["id"]))
    )
    assert attempt is not None and attempt.passed is True

    # The stored row is what grading reads: it holds the key the card did not.
    stored = session.get(LearnerQuiz, UUID(card["quiz_id"]))
    assert "key" in stored.questions[0]


def test_a_foreign_enrollment_is_refused_at_present(planner_db):
    session, actor, outsider, *_ = planner_db
    course = _course(session, actor)
    with pytest.raises(PlatformError) as refused:
        learner_service.present_quiz(
            session,
            outsider,
            enrollment_id=str(course["enrollment_id"]),
            lesson_id=str(course["quiz_lesson_id"]),
        )
    assert refused.value.code == "not_found"


def test_another_learner_cannot_grade_this_quiz(planner_db):
    session, actor, _, *_ = planner_db
    course = _course(session, actor)
    card = learner_service.present_quiz(
        session,
        actor,
        enrollment_id=str(course["enrollment_id"]),
        lesson_id=str(course["quiz_lesson_id"]),
    )
    classmate = _same_tenant_learner(session, actor)
    with pytest.raises(PlatformError) as refused:
        learner_service.grade_quiz(
            session,
            classmate,
            card["quiz_id"],
            [{"question_id": card["questions"][0]["id"], "choice_id": "b"}],
        )
    assert refused.value.code == "not_found"
