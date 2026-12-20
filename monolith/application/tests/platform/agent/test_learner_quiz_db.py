"""The chat quiz against the real services and a real Postgres schema.

Present, grade, and an attempt recorded: the grade path writes through
``learning.service.submit_attempt`` for block-backed questions, while questions generated from a
rich_text passage stay chat-only (``recorded`` false, no ``Attempt`` row). A foreign enrollment is
refused at present and another learner cannot grade a quiz that is not theirs, and the card the
client receives carries no key.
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
    attempt = session.scalar(select(Attempt).where(Attempt.block_id == UUID(question["id"])))
    assert attempt is not None and attempt.passed is True

    # The stored row is what grading reads: it holds the key the card did not.
    stored = session.get(LearnerQuiz, UUID(card["quiz_id"]))
    assert "key" in stored.questions[0]


def test_a_passage_generated_short_answer_grades_in_chat_without_an_attempt(planner_db):
    session, actor, _, *_ = planner_db
    course = _course(session, actor)
    card = learner_service.present_quiz(
        session,
        actor,
        enrollment_id=str(course["enrollment_id"]),
        lesson_id=str(course["view_lesson_id"]),
        kinds=["short"],
        count=1,
    )
    assert card["quiz_id"]
    assert len(card["questions"]) == 1
    question = card["questions"][0]
    assert question["kind"] == "short"
    assert question["id"] == str(course["rich_block_id"])

    stored = session.get(LearnerQuiz, UUID(card["quiz_id"]))
    assert stored.questions[0]["block_type"] is None
    accepted = stored.questions[0]["key"]["accepted"][0]

    graded = learner_service.grade_quiz(
        session,
        actor,
        card["quiz_id"],
        [{"question_id": question["id"], "text": accepted}],
    )
    assert graded["results"][0]["verdict"] == "correct"
    assert graded["results"][0]["recorded"] is False
    assert graded["summary"]["correct"] == 1

    session.flush()
    session.refresh(stored)
    assert stored.graded_at is not None

    attempts = session.scalars(
        select(Attempt).where(Attempt.enrollment_id == UUID(str(course["enrollment_id"])))
    ).all()
    assert attempts == []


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


def test_a_quiz_turn_on_the_default_engine_presents_a_card(
    planner_db, pg_factory, tmp_path, monkeypatch
):
    """A learner_chat turn that calls quiz.present on the default (deepagents) engine.

    Reproduces the QA live-window defect: the turn failed terminally with a single
    ``{"code": "conflict"}`` error event and no quiz card, while an explain turn on the
    same path succeeded. The scripted model presents from the text-only lesson, exactly
    the seeded shape that failed live.
    """
    from mytutoros.platform.agent import tasks as agent_tasks
    from mytutoros.platform.agent.adapters import StorageAdapter
    from mytutoros.platform.agent.events import AgentEvent
    from mytutoros.platform.agent.gateway import SDKGateway
    from mytutoros.platform.agent.models import AgentTask
    from mytutoros.platform.agent.policy import AgentPolicy
    from mytutoros.platform.agent.router import register as register_agent
    from mytutoros.platform.jobs.dispatcher import run_one
    from mytutoros.platform.jobs.service import WorkerScope
    from tests.platform.agent.test_deepagents_runner import ScriptedClient, reply, tool_call

    session, actor, *_ = planner_db
    course = _course(session, actor)
    AgentTask.__table__.create(session.connection(), checkfirst=True)
    AgentEvent.__table__.create(session.connection(), checkfirst=True)
    monkeypatch.delenv("PLATFORM_AGENT_ENGINE", raising=False)

    async def auxiliary(prompt, system):
        return "{}"

    client = ScriptedClient(
        [
            reply(
                calls=[
                    tool_call(
                        "quiz_present",
                        {
                            "enrollment_id": str(course["enrollment_id"]),
                            "lesson_id": str(course["view_lesson_id"]),
                        },
                    )
                ]
            ),
            reply("Here is a quick quiz on the lesson."),
        ]
    )

    async def healthy_probe():
        return True

    def no_turn_host(*args):
        raise AssertionError("a tool task must not open a turn host")

    gateway = SDKGateway(
        AgentPolicy(enabled=True),
        StorageAdapter(tmp_path),
        auxiliary,
        None,
        turn_host_factory=no_turn_host,
        probe=healthy_probe,
        spawn=lambda refresh: refresh(),
        tool_client=client,
    )
    from mytutoros.platform.operations.ledger import DeletionLedger

    ledger_path = tmp_path / "ledger"
    ledger_path.write_text("")
    ledger = DeletionLedger(ledger_path)
    registry = session.info["platform_registry"]
    register_agent(registry, gateway=gateway, factory=pg_factory, deletion_ledger=ledger)
    task = agent_tasks.start_task(
        session,
        actor,
        "learner_chat",
        {
            "message": "Quiz me on this lesson.",
            "enrollment_id": str(course["enrollment_id"]),
            "lesson_id": str(course["view_lesson_id"]),
        },
        f"quiz-{UUID(int=0)}",
        gateway,
    )
    session.commit()
    scope = WorkerScope("test", frozenset({agent_tasks.JOB_KIND}))
    assert run_one(pg_factory, registry, scope, deletion_ledger=ledger)
    session.expire_all()
    row = session.get(AgentTask, UUID(task["id"]))
    errors = session.scalars(
        select(AgentEvent).where(AgentEvent.task_id == row.id, AgentEvent.type == "error")
    ).all()
    assert errors == [], [event.payload for event in errors]
    assert row.output and row.output.get("quiz"), row.output
    assert row.output["quiz"]["quiz_id"]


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
