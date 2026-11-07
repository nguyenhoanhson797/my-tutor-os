"""What a lesson chat turn knows: its thread history, memory, note, settings and a missed question.

Everything here is built from the learner's own rows and without writing. A quiz's answer,
explanation and feedback never reach the context.
"""

from datetime import datetime, timedelta, timezone
import json
from uuid import UUID, uuid4

import pytest
from sqlalchemy import func, select

from mytutoros.platform.agent import adapters
from mytutoros.platform.agent.conversations import (
    LESSON_KIND,
    ensure_conversation,
    lesson_conversation_id,
)
from mytutoros.platform.errors import PlatformError
from mytutoros.platform.learning.models import Attempt, Enrollment
from mytutoros.platform.memory import lesson_settings, notes
from mytutoros.platform.memory import service as memory
from mytutoros.platform.memory.models import MemoryPreference
from tests.platform.agent.test_home_conversations import _foreign_turn, _setup

DAY_ONE = datetime(2026, 11, 1, 9, tzinfo=timezone.utc)
FEEDBACK_SECRET = "FEEDBACK-EXPLANATION-SECRET"


def _build(session, actor, enrollment, lesson, **extra):
    inputs = {
        "message": "Why is this true?",
        "enrollment_id": str(enrollment),
        "lesson_id": str(lesson),
        **extra,
    }
    context, _resource = adapters.AgentContextAdapter().build(
        session, actor, "learner_chat", inputs
    )
    return context


def _thread_turns(session, actor, enrollment, lesson, count, *, offset=0):
    conversation_id = lesson_conversation_id(actor, enrollment, lesson)
    ensure_conversation(session, actor, conversation_id, kind=LESSON_KIND)
    for index in range(count):
        _foreign_turn(
            session,
            tenant_id=actor.tenant_id,
            user_id=actor.user_id,
            conversation_id=conversation_id,
            message=f"m{offset + index}",
            created_at=DAY_ONE + timedelta(minutes=offset + index),
        )


def _attempt(session, enrollment, lesson, block, *, response=None, passed=False, number=1):
    release_id = session.get(Enrollment, enrollment).release_id
    session.add(
        Attempt(
            enrollment_id=enrollment,
            release_id=release_id,
            lesson_id=lesson,
            block_id=block,
            attempt_number=number,
            response=response if response is not None else {"value": False},
            score=1.0 if passed else 0.0,
            max_score=1.0,
            passed=passed,
            feedback={"message": "Not quite", "explanation": FEEDBACK_SECRET},
        )
    )
    session.flush()


def _with_second_block(monkeypatch, second_block, block_type="rich_text"):
    """Make the lesson hold a second block, so narrowing to a block id can be seen."""
    original = adapters._learner_context

    def wrapped(session, actor, inputs):
        row, release, lesson = original(session, actor, inputs)
        extra = {"id": str(second_block), "type": block_type, "schemaVersion": 1, "data": {}}
        return row, release, {**lesson, "blocks": [*lesson["blocks"], extra]}

    monkeypatch.setattr(adapters, "_learner_context", wrapped)


def _keys(value):
    if isinstance(value, dict):
        for key, item in value.items():
            yield key
            yield from _keys(item)
    elif isinstance(value, list):
        for item in value:
            yield from _keys(item)


def test_history_is_the_newest_twenty_turns_of_this_lessons_thread(planner_db):
    session, actor, _, enrollment, lesson = _setup(planner_db)
    _thread_turns(session, actor, enrollment, lesson, 22)
    _thread_turns(session, actor, uuid4(), uuid4(), 2, offset=100)

    history = _build(session, actor, enrollment, lesson)["history"]

    assert len(history) == 40
    assert history[0] == {"role": "user", "content": "m2"}
    assert history[-2] == {"role": "user", "content": "m21"}
    assert history[-1]["role"] == "assistant"
    assert "m100" not in {item["content"] for item in history}


def test_history_is_empty_before_the_first_turn(planner_db):
    session, actor, _, enrollment, lesson = _setup(planner_db)
    assert _build(session, actor, enrollment, lesson)["history"] == []


def test_the_context_carries_memory_the_note_and_the_lead_level(planner_db):
    session, actor, _, enrollment, lesson = _setup(planner_db)
    memory.create_memory(
        session,
        actor,
        {"text": "I write TypeScript", "category": "profile", "user_confirmed": True},
    )
    notes.upsert_note(
        session,
        actor,
        enrollment,
        "Slips on sign errors",
        [{"kind": "attempt", "id": str(uuid4())}],
    )
    lesson_settings.save_settings(session, actor, lead="only_when_asked")

    context = _build(session, actor, enrollment, lesson)

    assert context["personalization"] is True
    assert [(fact["text"], fact["source"]) for fact in context["memory"]] == [
        ("I write TypeScript", "user")
    ]
    assert context["note"] == "Slips on sign errors"
    assert context["settings"] == {"lead": "only_when_asked"}


def test_the_lead_level_defaults_and_personalization_off_hides_memory_and_the_note(planner_db):
    session, actor, _, enrollment, lesson = _setup(planner_db)
    memory.create_memory(
        session, actor, {"text": "I like examples", "category": "profile", "user_confirmed": True}
    )
    notes.upsert_note(
        session,
        actor,
        enrollment,
        "Slips on sign errors",
        [{"kind": "attempt", "id": str(uuid4())}],
    )
    assert _build(session, actor, enrollment, lesson)["settings"] == {
        "lead": "kick_off_each_lesson"
    }

    memory.preferences(session, actor, False)
    context = _build(session, actor, enrollment, lesson)

    assert context["personalization"] is False
    assert context["memory"] == [] and context["note"] is None
    assert context["settings"] == {"lead": "kick_off_each_lesson"}


def test_building_the_context_writes_no_preference_row(planner_db):
    session, actor, _, enrollment, lesson = _setup(planner_db)
    _build(session, actor, enrollment, lesson)
    assert session.scalar(select(func.count()).select_from(MemoryPreference)) == 0


def test_an_anchored_turn_narrows_the_lesson_to_its_block(planner_db, monkeypatch):
    session, actor, _, enrollment, lesson, block, _ = planner_db
    _setup(planner_db)
    second = uuid4()
    _with_second_block(monkeypatch, second)

    whole = _build(session, actor, enrollment, lesson)
    anchored = _build(session, actor, enrollment, lesson, block_ids=[str(second)])

    assert len(whole["lesson"]["blocks"]) == 2
    assert [item["id"] for item in anchored["lesson"]["blocks"]] == [str(second)]


def test_an_opening_turn_is_taught_against_the_whole_lesson(planner_db, monkeypatch):
    session, actor, _, enrollment, lesson, block, _ = planner_db
    _setup(planner_db)
    second = uuid4()
    _with_second_block(monkeypatch, second)

    context = _build(session, actor, enrollment, lesson, turn="start", block_ids=[str(second)])

    assert len(context["lesson"]["blocks"]) == 2
    assert "focus" not in context


def test_a_missed_question_adds_the_response_and_never_the_feedback(planner_db, monkeypatch):
    session, actor, _, enrollment, lesson, block, _ = planner_db
    _setup(planner_db)
    second = uuid4()
    _with_second_block(monkeypatch, second)
    _attempt(session, enrollment, lesson, block, response={"value": False}, number=1)
    _attempt(session, enrollment, lesson, block, response={"value": True}, passed=True, number=2)
    _attempt(session, enrollment, lesson, block, response={"value": False}, number=3)

    context = _build(session, actor, enrollment, lesson, turn="adapt", block_ids=[str(block)])

    assert context["focus"] == {
        "block_id": str(block),
        "response": {"value": False},
        "passed": False,
    }
    assert len(context["lesson"]["blocks"]) == 2
    assert FEEDBACK_SECRET not in json.dumps(context)
    assert not {"answer", "explanation", "feedback"} & set(_keys(context))


def test_a_missed_question_needs_one_answered_quiz_block(planner_db, monkeypatch):
    session, actor, _, enrollment, lesson, block, _ = planner_db
    _setup(planner_db)
    second = uuid4()
    _with_second_block(monkeypatch, second)

    for extra in (
        {"turn": "adapt"},
        {"turn": "adapt", "block_ids": [str(block), str(second)]},
        {"turn": "adapt", "block_ids": [str(block)]},
        {"turn": "adapt", "block_ids": [str(second)]},
    ):
        with pytest.raises(PlatformError) as refused:
            _build(session, actor, enrollment, lesson, **extra)
        assert refused.value.code == "validation_error"


def test_an_attempt_on_another_block_is_not_the_focus(planner_db):
    session, actor, _, enrollment, lesson, block, _ = planner_db
    _setup(planner_db)
    _attempt(session, enrollment, lesson, uuid4())
    with pytest.raises(PlatformError) as refused:
        _build(session, actor, enrollment, lesson, turn="adapt", block_ids=[str(block)])
    assert refused.value.code == "validation_error"


def test_the_fitted_context_stays_under_the_cap_and_keeps_what_the_turn_needs():
    history = [{"role": "user", "content": f"{index} " + "h" * 900} for index in range(40)]
    memory_facts = [
        {"text": f"{index} " + "m" * 250, "category": "preferences", "source": "user"}
        for index in range(10)
    ]
    blocks = [
        {"id": str(uuid4()), "type": "rich_text", "data": {"markdown": "b" * 600}} for _ in range(8)
    ]
    context = {
        "course_id": "c",
        "course_title": "Course",
        "lesson": {"id": "l", "title": "Lesson", "blocks": blocks},
        "progress": {"percent": 10},
        "message": "keep me",
        "history": history,
        "memory": memory_facts,
        "personalization": True,
        "note": "n" * 300,
        "settings": {"lead": "only_when_asked"},
        "focus": {"block_id": "b", "response": {"value": False}, "passed": False},
    }

    fitted = adapters._fit_lesson_context(context)

    assert len(json.dumps(fitted, ensure_ascii=False)) <= adapters.HOME_CONTEXT_MAX_CHARS
    kept = len(fitted["history"])
    assert 0 < kept < len(history)
    assert fitted["history"] == history[len(history) - kept :]
    for name in ("message", "personalization", "settings", "focus", "progress", "course_title"):
        assert fitted[name] == context[name]
    assert fitted["memory"] == memory_facts and fitted["note"] == context["note"]
    assert fitted["lesson"]["blocks"] == blocks
    assert context["history"] == history and len(context["lesson"]["blocks"]) == 8


def test_the_fit_drops_history_then_memory_then_the_note_then_the_lessons_last_blocks():
    blocks = [
        {"id": str(uuid4()), "type": "rich_text", "data": {"markdown": "b" * 3000}}
        for _ in range(5)
    ]
    context = {
        "course_id": "c",
        "course_title": "Course",
        "lesson": {"id": "l", "title": "Lesson", "blocks": blocks},
        "progress": {},
        "message": "hi",
        "history": [{"role": "user", "content": "x" * 900} for _ in range(40)],
        "memory": [{"text": "t" * 250, "category": "profile", "source": "user"} for _ in range(40)],
        "personalization": True,
        "note": "n" * 300,
        "settings": {"lead": "kick_off_each_lesson"},
    }
    fitted = adapters._fit_lesson_context(context)
    assert fitted["history"] == [] and fitted["memory"] == [] and fitted["note"] is None
    assert 0 < len(fitted["lesson"]["blocks"]) < len(blocks)
    assert fitted["lesson"]["blocks"] == blocks[: len(fitted["lesson"]["blocks"])]
    assert len(json.dumps(fitted, ensure_ascii=False)) <= adapters.HOME_CONTEXT_MAX_CHARS


def test_the_fit_never_drops_the_block_a_missed_question_is_about():
    blocks = [
        {"id": f"b{index}", "type": "rich_text", "data": {"markdown": "b" * 3000}}
        for index in range(5)
    ]
    context = {
        "course_id": "c",
        "course_title": "Course",
        "lesson": {"id": "l", "title": "Lesson", "blocks": blocks},
        "progress": {},
        "message": "hi",
        "history": [],
        "memory": [],
        "personalization": True,
        "note": None,
        "settings": {"lead": "kick_off_each_lesson"},
        "focus": {"block_id": "b0", "response": {"value": False}, "passed": False},
    }
    fitted = adapters._fit_lesson_context(context)
    kept = [item["id"] for item in fitted["lesson"]["blocks"]]
    assert kept[0] == "b0" and len(kept) < len(blocks)


def test_a_turn_kind_belongs_only_to_a_lesson_chat(planner_db):
    session, actor, _, enrollment, lesson = _setup(planner_db)
    with pytest.raises(PlatformError) as refused:
        adapters.AgentContextAdapter().build(
            session,
            actor,
            "home_chat",
            {"message": "Hi", "conversation_id": str(uuid4()), "turn": "adapt"},
        )
    assert refused.value.code == "validation_error"
