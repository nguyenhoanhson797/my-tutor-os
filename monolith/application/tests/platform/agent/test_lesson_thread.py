"""Lesson threads: one server-derived conversation per learner and lesson, and its stored turns."""

import copy
from datetime import datetime, timedelta, timezone
from uuid import UUID, uuid4

from fastapi.testclient import TestClient
import pytest
from sqlalchemy import event as sa_event
from sqlalchemy import func, select

from mytutoros.platform.agent import tasks
from mytutoros.platform.agent.conversations import (
    LESSON_KIND,
    LESSON_THREAD_TURNS,
    bind_lesson_thread,
    ensure_conversation,
    lesson_conversation_id,
    lesson_thread,
    list_home_conversations,
)
from mytutoros.platform.agent.events import AgentEvent, append_event
from mytutoros.platform.agent.models import AgentConversation, AgentTask
from mytutoros.platform.errors import PlatformError
from tests.platform.agent.test_home_conversations import _foreign_turn, _Gateway, _setup
from tests.platform.agent.test_limits import (
    ORIGIN,
    _CountingLimiter,
    _login,
    _route_app,
)
from tests.platform.agent.test_quiz_turns import CARD, RESULT

DAY_ONE = datetime(2026, 11, 1, 9, tzinfo=timezone.utc)


def _thread_setup(planner_db):
    """The usual setup, plus the event log the thread read now reads. The planner schema leaves
    that table out, and it references the task table ``_setup`` creates, so it is made here.
    """
    session, actor, outsider, enrollment, lesson = _setup(planner_db)
    AgentEvent.__table__.create(session.connection(), checkfirst=True)
    return session, actor, outsider, enrollment, lesson


def _start(session, actor, enrollment, lesson, key, **extra):
    inputs = {
        "message": "Why is this true?",
        "enrollment_id": str(enrollment),
        "lesson_id": str(lesson),
        **extra,
    }
    return tasks.start_task(session, actor, "learner_chat", inputs, key, _Gateway())


def _answer(session, view, *, reply="Because.", created_at=DAY_ONE, **output):
    row = session.get(AgentTask, UUID(view["id"]))
    row.output = {"text": reply, **output}
    row.created_at = created_at
    session.flush()
    return row


def _kind(session, conversation_id):
    return session.scalar(
        select(AgentConversation.kind).where(AgentConversation.id == conversation_id)
    )


def test_the_derived_id_is_stable_and_differs_by_learner_enrollment_and_lesson(planner_db):
    _, actor, outsider, enrollment, lesson, *_ = planner_db
    derived = lesson_conversation_id(actor, enrollment, lesson)
    assert isinstance(derived, UUID)
    assert derived == lesson_conversation_id(actor, enrollment, lesson)
    assert derived == lesson_conversation_id(actor, str(enrollment), str(lesson))
    assert derived != lesson_conversation_id(actor, uuid4(), lesson)
    assert derived != lesson_conversation_id(actor, enrollment, uuid4())
    assert derived != lesson_conversation_id(outsider, enrollment, lesson)


def test_a_lesson_turn_joins_the_derived_thread_under_the_lesson_kind(planner_db):
    session, actor, _, enrollment, lesson = _thread_setup(planner_db)
    derived = lesson_conversation_id(actor, enrollment, lesson)
    view = _start(session, actor, enrollment, lesson, "joins-1")
    row = session.get(AgentTask, UUID(view["id"]))
    assert row.conversation_id == derived
    assert row.inputs["conversation_id"] == str(derived)
    assert _kind(session, derived) == LESSON_KIND == "lesson"
    # The derived id itself is accepted, and so is a null one (the router dumps every field).
    _start(session, actor, enrollment, lesson, "joins-2", conversation_id=str(derived))
    _start(session, actor, enrollment, lesson, "joins-3", conversation_id=None)
    assert (
        session.scalar(
            select(func.count()).select_from(AgentTask).where(AgentTask.conversation_id == derived)
        )
        == 3
    )


def test_a_conversation_id_that_is_not_the_derived_one_is_refused(planner_db):
    session, actor, _, enrollment, lesson = _thread_setup(planner_db)
    home = uuid4()
    ensure_conversation(session, actor, home, kind="home")
    for index, extra in enumerate(
        (
            {"conversation_id": str(uuid4())},
            {"conversation_id": str(home)},
        )
    ):
        with pytest.raises(PlatformError) as refused:
            _start(session, actor, enrollment, lesson, f"refused-{index}", **extra)
        assert refused.value.code == "validation_error"
    with pytest.raises(PlatformError) as without_lesson:
        tasks.start_task(
            session,
            actor,
            "learner_chat",
            {
                "message": "Hi",
                "enrollment_id": str(enrollment),
                "conversation_id": str(home),
            },
            "refused-no-lesson",
            _Gateway(),
        )
    assert without_lesson.value.code == "validation_error"
    assert session.scalar(select(func.count()).select_from(AgentTask)) == 0


def test_bind_leaves_other_inputs_alone_and_does_not_mutate_its_argument(planner_db):
    _, actor, _, enrollment, lesson, *_ = planner_db
    inputs = {"message": "Hi", "enrollment_id": str(enrollment), "lesson_id": str(lesson)}
    bound = bind_lesson_thread(actor, inputs)
    assert "conversation_id" not in inputs
    assert bound["conversation_id"] == str(lesson_conversation_id(actor, enrollment, lesson))
    assert {key: value for key, value in bound.items() if key != "conversation_id"} == inputs
    no_thread = {"message": "Hi", "enrollment_id": str(enrollment)}
    assert bind_lesson_thread(actor, no_thread) == no_thread


def test_replaying_a_start_with_the_same_key_returns_the_same_task(planner_db):
    session, actor, _, enrollment, lesson = _thread_setup(planner_db)
    first = _start(session, actor, enrollment, lesson, "replay")
    again = _start(session, actor, enrollment, lesson, "replay")
    assert again["id"] == first["id"]
    assert session.scalar(select(func.count()).select_from(AgentTask)) == 1


def test_lesson_turns_are_not_listed_as_home_conversations(planner_db):
    session, actor, _, enrollment, lesson = _thread_setup(planner_db)
    _start(session, actor, enrollment, lesson, "not-home")
    assert list_home_conversations(session, actor)["items"] == []


def test_the_thread_is_oldest_first_with_anchor_reply_turn_and_remembered(planner_db):
    session, actor, _, enrollment, lesson = _thread_setup(planner_db)
    # The lesson's only block: a task's block ids must exist in the lesson.
    anchor = quiz = str(planner_db[5])
    first = _start(session, actor, enrollment, lesson, "t-1", message="q1", block_ids=[anchor])
    _answer(session, first, reply="a1", created_at=DAY_ONE)
    second = _start(session, actor, enrollment, lesson, "t-2", message="help", block_ids=[quiz])
    stored = session.get(AgentTask, UUID(second["id"]))
    stored.inputs = {**stored.inputs, "turn": "adapt"}
    _answer(
        session,
        second,
        reply="a2",
        created_at=DAY_ONE + timedelta(minutes=1),
        remembered=[{"category": "preferences", "text": "Likes examples"}],
    )
    third = _start(session, actor, enrollment, lesson, "t-3", message="no reply yet")
    session.get(AgentTask, UUID(third["id"])).created_at = DAY_ONE + timedelta(minutes=2)
    session.flush()

    thread = lesson_thread(session, actor, enrollment, lesson)
    assert thread["conversation_id"] == str(lesson_conversation_id(actor, enrollment, lesson))
    assert [turn["task_id"] for turn in thread["turns"]] == [first["id"], second["id"]]
    one, two = thread["turns"]
    assert (one["message"], one["reply"], one["anchor_block_id"]) == ("q1", "a1", anchor)
    assert (one["turn"], one["remembered"]) == ("chat", [])
    assert (two["message"], two["reply"], two["anchor_block_id"]) == ("help", "a2", quiz)
    assert (two["turn"], two["remembered"]) == (
        "adapt",
        [{"category": "preferences", "text": "Likes examples"}],
    )
    assert datetime.fromisoformat(one["created_at"]) == DAY_ONE


def test_a_question_turn_is_open_until_the_next_turn_closes_it(planner_db):
    session, actor, _, enrollment, lesson = _thread_setup(planner_db)
    asked = _start(session, actor, enrollment, lesson, "ask-card")
    _answer(
        session,
        asked,
        reply="Which language first?",
        ask_user={"question": "Which language first?", "options": ["Python", "Rust"]},
    )

    [turn] = lesson_thread(session, actor, enrollment, lesson)["turns"]
    assert turn["ask_user"] == {
        "question": "Which language first?",
        "options": ["Python", "Rust"],
        "closed": False,
    }

    answered = _start(session, actor, enrollment, lesson, "ask-card-answer")
    _answer(
        session,
        answered,
        reply="Python it is.",
        created_at=DAY_ONE + timedelta(minutes=1),
    )

    turns = lesson_thread(session, actor, enrollment, lesson)["turns"]
    assert turns[0]["ask_user"]["closed"] is True, "a stale card must not send a second answer"
    assert turns[1]["reply"] == "Python it is."


def test_an_opening_turn_is_marked_start_and_no_other_turn_value_is_accepted(planner_db):
    session, actor, _, enrollment, lesson = _thread_setup(planner_db)
    anchor = str(planner_db[5])
    view = _start(
        session,
        actor,
        enrollment,
        lesson,
        "opening",
        message="Please introduce this lesson.",
        block_ids=[anchor],
        turn="start",
    )
    _answer(session, view, reply="Welcome to the lesson.")

    [turn] = lesson_thread(session, actor, enrollment, lesson)["turns"]
    assert (turn["turn"], turn["anchor_block_id"], turn["reply"]) == (
        "start",
        anchor,
        "Welcome to the lesson.",
    )
    with pytest.raises((PlatformError, ValueError)):
        _start(session, actor, enrollment, lesson, "bad-turn", turn="explain")


def test_a_turn_with_no_block_has_no_anchor(planner_db):
    session, actor, _, enrollment, lesson = _thread_setup(planner_db)
    view = _start(session, actor, enrollment, lesson, "no-anchor")
    _answer(session, view)
    [turn] = lesson_thread(session, actor, enrollment, lesson)["turns"]
    assert turn["anchor_block_id"] is None


def test_the_thread_returns_the_newest_200_turns_oldest_first(planner_db):
    session, actor, _, enrollment, lesson = _thread_setup(planner_db)
    derived = lesson_conversation_id(actor, enrollment, lesson)
    ensure_conversation(session, actor, derived, kind=LESSON_KIND)
    for index in range(LESSON_THREAD_TURNS + 5):
        _foreign_turn(
            session,
            tenant_id=actor.tenant_id,
            user_id=actor.user_id,
            conversation_id=derived,
            message=f"m{index}",
            created_at=DAY_ONE + timedelta(minutes=index),
        )
    turns = lesson_thread(session, actor, enrollment, lesson)["turns"]
    assert len(turns) == LESSON_THREAD_TURNS == 200
    assert turns[0]["message"] == "m5"
    assert turns[-1]["message"] == "m204"


def test_a_learner_cannot_read_a_thread_for_an_enrollment_or_lesson_they_do_not_own(planner_db):
    session, actor, outsider, enrollment, lesson = _thread_setup(planner_db)
    with pytest.raises(PlatformError) as other_learner:
        lesson_thread(session, outsider, enrollment, lesson)
    assert other_learner.value.code == "not_found"
    with pytest.raises(PlatformError) as other_lesson:
        lesson_thread(session, actor, enrollment, uuid4())
    assert other_lesson.value.code == "not_found"


def test_the_thread_route_returns_the_callers_turns_and_refuses_strangers(
    planner_db, pg_factory, tmp_path
):
    app, email, enrollment, lesson = _route_app(
        planner_db, pg_factory, tmp_path, verified=True, limiter=_CountingLimiter()
    )
    AgentEvent.__table__.create(planner_db[0].connection(), checkfirst=True)
    planner_db[0].commit()
    url = f"/api/v1/agent/lesson-threads/{enrollment}/{lesson}"
    with TestClient(app) as anonymous:
        assert anonymous.get(url).status_code == 401
    with TestClient(app) as learner:
        _login(learner, email)
        assert learner.get(url).json()["turns"] == []
        csrf = learner.get("/api/v1/auth/session").json()["csrf_token"]
        started = learner.post(
            "/api/v1/agent/tasks",
            json={
                "task_type": "learner_chat",
                "inputs": {
                    "message": "Why?",
                    "enrollment_id": str(enrollment),
                    "lesson_id": str(lesson),
                },
            },
            headers={**ORIGIN, "X-CSRF-Token": csrf, "Idempotency-Key": f"route-{uuid4()}"},
        )
        assert started.status_code == 202, started.text
        with pg_factory() as other, other.begin():
            row = other.get(AgentTask, UUID(started.json()["id"]))
            row.output = {"text": "Because."}
        body = learner.get(url).json()
        assert [turn["reply"] for turn in body["turns"]] == ["Because."]
        assert (
            learner.get(f"/api/v1/agent/lesson-threads/{enrollment}/{uuid4()}").status_code == 404
        )


def test_a_turn_stores_its_card_and_the_grading_turn_stores_the_verdict(planner_db):
    session, actor, _, enrollment, lesson = _thread_setup(planner_db)
    anchor = str(planner_db[5])
    presenting = _start(session, actor, enrollment, lesson, "card-present", block_ids=[anchor])
    _answer(session, presenting, reply="Here is a quick check.", created_at=DAY_ONE, quiz=CARD)
    grading = _start(
        session, actor, enrollment, lesson, "card-grade", message="1. 45 and 45", block_ids=[anchor]
    )
    _answer(
        session,
        grading,
        reply="Checked.",
        created_at=DAY_ONE + timedelta(minutes=1),
        quiz_results=[RESULT],
    )

    shown, graded = lesson_thread(session, actor, enrollment, lesson)["turns"]
    assert shown["quiz"] == CARD
    assert "quiz_results" not in shown
    assert graded["quiz_results"] == [RESULT]
    assert "quiz" not in graded


def test_a_stored_card_drops_answer_keys_and_a_malformed_card_is_left_out(planner_db):
    session, actor, _, enrollment, lesson = _thread_setup(planner_db)
    smuggled = copy.deepcopy(CARD)
    smuggled["questions"][0]["answer_key"] = {"choice_id": "o1"}
    kept = _start(session, actor, enrollment, lesson, "card-keys")
    _answer(session, kept, reply="Quick check.", quiz=smuggled)
    broken = _start(session, actor, enrollment, lesson, "card-broken")
    _answer(
        session,
        broken,
        reply="Quick check again.",
        created_at=DAY_ONE + timedelta(minutes=1),
        quiz={"type": "quiz"},
    )

    first, second = lesson_thread(session, actor, enrollment, lesson)["turns"]
    assert first["quiz"] == CARD
    assert second["reply"] == "Quick check again."
    assert "quiz" not in second


def test_a_turn_stored_before_it_kept_its_card_draws_it_from_its_event_log(planner_db):
    # A turn stored before the turn kept its card has no ``quiz`` or ``quiz_results`` on its output;
    # the card and the grade are only in its event log, and the thread read draws them from there.
    session, actor, _, enrollment, lesson = _thread_setup(planner_db)
    anchor = str(planner_db[5])
    presenting = _start(session, actor, enrollment, lesson, "log-card", block_ids=[anchor])
    _answer(session, presenting, reply="Here is a quick check.", created_at=DAY_ONE)
    append_event(session, UUID(presenting["id"]), "quiz", CARD)
    grading = _start(
        session, actor, enrollment, lesson, "log-grade", message="1. 45 and 45", block_ids=[anchor]
    )
    _answer(session, grading, reply="Checked.", created_at=DAY_ONE + timedelta(minutes=1))
    append_event(session, UUID(grading["id"]), "quiz_result", RESULT)

    shown, graded = lesson_thread(session, actor, enrollment, lesson)["turns"]
    assert shown["quiz"] == CARD
    assert "quiz_results" not in shown
    assert graded["quiz_results"] == [RESULT]
    assert "quiz" not in graded


def test_a_stored_card_wins_over_its_log_and_a_malformed_logged_card_is_left_out(planner_db):
    session, actor, _, enrollment, lesson = _thread_setup(planner_db)
    kept = _start(session, actor, enrollment, lesson, "log-kept")
    _answer(session, kept, reply="Quick check.", quiz=CARD)
    other = copy.deepcopy(CARD)
    other["title"] = "A card the log carries"
    append_event(session, UUID(kept["id"]), "quiz", other)
    broken = _start(session, actor, enrollment, lesson, "log-broken")
    _answer(session, broken, reply="Quick check again.", created_at=DAY_ONE + timedelta(minutes=1))
    append_event(session, UUID(broken["id"]), "quiz", {"type": "quiz"})

    first, second = lesson_thread(session, actor, enrollment, lesson)["turns"]
    assert first["quiz"] == CARD
    assert second["reply"] == "Quick check again."
    assert "quiz" not in second


TOOL_CALL = {
    "call_id": "c1",
    "name": "lesson.read",
    "label": "Reading lesson 'Angles'",
    "kind": "read",
    "args": "lesson_id=l1",
}
TOOL_RESULT = {"call_id": "c1", "ok": True, "summary": "6 blocks", "duration_ms": 300}


def _tool_turn(session, actor, enrollment, lesson, key, created_at):
    turn = _start(session, actor, enrollment, lesson, key)
    _answer(session, turn, reply="Angles add to 90.", created_at=created_at)
    append_event(session, UUID(turn["id"]), "tool_call", TOOL_CALL)
    append_event(session, UUID(turn["id"]), "tool_result", TOOL_RESULT)
    return turn


def test_a_stored_turn_carries_the_timeline_rows_of_its_own_log(planner_db):
    # The rows are reduced from the turn's log on the server, so a reload draws them from the thread.
    session, actor, _, enrollment, lesson = _thread_setup(planner_db)
    plain = _start(session, actor, enrollment, lesson, "rows-plain")
    _answer(session, plain, reply="Plain answer.", created_at=DAY_ONE)
    _tool_turn(session, actor, enrollment, lesson, "rows-tool", DAY_ONE + timedelta(minutes=1))

    first, second = lesson_thread(session, actor, enrollment, lesson)["turns"]
    assert "activity" not in first
    assert second["activity"] == [
        {
            "type": "tool",
            "key": "c1",
            "call_id": "c1",
            "name": "lesson.read",
            "label": "Reading lesson 'Angles'",
            "kind": "read",
            "args": "lesson_id=l1",
            "status": "ok",
            "summary": "6 blocks",
            "duration_ms": 300,
        }
    ]


@pytest.mark.parametrize("turns", [0, 1, 5, 10])
def test_the_thread_reads_the_event_log_in_one_query_however_many_turns_it_has(planner_db, turns):
    session, actor, _, enrollment, lesson = _thread_setup(planner_db)
    for index in range(turns):
        _tool_turn(
            session, actor, enrollment, lesson, f"reads-{index}", DAY_ONE + timedelta(minutes=index)
        )
    reads = []

    def record(conn, cursor, statement, parameters, context, executemany):
        if "platform_agent_events" in statement and statement.lstrip().upper().startswith("SELECT"):
            reads.append(statement)

    connection = session.connection()
    sa_event.listen(connection, "before_cursor_execute", record)
    try:
        view = lesson_thread(session, actor, enrollment, lesson)
    finally:
        sa_event.remove(connection, "before_cursor_execute", record)

    assert len(view["turns"]) == turns
    assert all("activity" in turn for turn in view["turns"])
    # One indexed read for the whole thread; a thread with no turns reads no log at all.
    assert len(reads) == (1 if turns else 0)
