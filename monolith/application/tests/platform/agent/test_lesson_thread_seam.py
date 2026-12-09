"""Lesson settings, the lesson thread and the daily cap, over HTTP as the web sends them.

The unit tests cover each piece alone. These cover the seams: what onboarding chose is what the
settings call returns and what the tutor is given, the thread read is what the turns stored, no
answer key or attempt feedback reaches either, and only a model turn spends the daily allowance.
"""

import json
from uuid import UUID, uuid4

from fastapi.testclient import TestClient
from sqlalchemy import func, select

from mytutoros.platform.agent import adapters
from mytutoros.platform.agent.events import AgentEvent
from mytutoros.platform.agent.models import AgentConversation, AgentTask
from mytutoros.platform.agent.policy import AgentPolicy
from mytutoros.platform.learning.models import Attempt
from mytutoros.platform.operations.service import LifecycleCoordinator
from mytutoros.platform.operations.workspace import DisposableCaches, WorkspaceLifecycle
from mytutoros.platform.planner.models import LearningProfile
from tests.platform.agent.test_lesson_chat_context import FEEDBACK_SECRET, _attempt
from tests.platform.agent.test_limits import (
    ORIGIN,
    _CountingLimiter,
    _gateway,
    _login,
    _route_app,
)
from tests.platform.agent.test_write_deletion_concurrency import _NoObjects

PACE = {"minutes": 30, "weekdays": [0, 2, 4]}


def _headers(client):
    csrf = client.get("/api/v1/auth/session").json()["csrf_token"]
    return {**ORIGIN, "X-CSRF-Token": csrf}


def _start(client, headers, enrollment, lesson, message, key, **inputs):
    return client.post(
        "/api/v1/agent/tasks",
        json={
            "task_type": "learner_chat",
            "inputs": {
                "message": message,
                "enrollment_id": str(enrollment),
                "lesson_id": str(lesson),
                **inputs,
            },
        },
        headers={**headers, "Idempotency-Key": key},
    )


def _reply(session, task_id, text, **output):
    session.expire_all()
    row = session.get(AgentTask, UUID(task_id))
    row.output = {"text": text, **output}
    session.commit()


def _app(planner_db, pg_factory, tmp_path):
    return _route_app(
        planner_db,
        pg_factory,
        tmp_path,
        verified=True,
        limiter=_CountingLimiter(),
        gateway=_gateway(policy=AgentPolicy(enabled=True)),
    )


def test_a_lesson_thread_carries_the_learner_and_never_a_key(planner_db, pg_factory, tmp_path):
    session, actor, _, enrollment, lesson, block, _ = planner_db
    app, email, *_ = _app(planner_db, pg_factory, tmp_path)
    # The thread read queries each turn's event log, which the planner schema leaves out. It is made
    # and committed before the app's own sessions read it.
    AgentEvent.__table__.create(session.connection(), checkfirst=True)
    session.commit()
    with TestClient(app) as learner:
        _login(learner, email)
        headers = _headers(learner)
        assert learner.get("/api/v1/lesson-settings").json() == {
            "view": "lesson",
            "lead": "kick_off_each_lesson",
        }
        finished = learner.put(
            "/api/v1/onboarding",
            json={"state": "done", "pace": PACE, "tutor_lead": "only_when_asked"},
            headers=headers,
        )
        assert finished.status_code == 200, finished.text
        switched = learner.put("/api/v1/lesson-settings", json={"view": "tutor"}, headers=headers)
        assert switched.status_code == 200, switched.text
        assert switched.json() == {"view": "tutor", "lead": "only_when_asked"}

        first = _start(
            learner, headers, enrollment, lesson, "Why true?", "t-1", block_ids=[str(block)]
        )
        assert first.status_code == 202, first.text
        _reply(session, first.json()["id"], "Because of X.")
        second = _start(learner, headers, enrollment, lesson, "And then?", "t-2")
        assert second.status_code == 202, second.text

        # What the worker would build for the second turn: the first turn and the lead level.
        context, _resource = adapters.AgentContextAdapter().build(
            session,
            actor,
            "learner_chat",
            {"message": "And then?", "enrollment_id": str(enrollment), "lesson_id": str(lesson)},
        )
        assert context["history"] == [
            {"role": "user", "content": "Why true?"},
            {"role": "assistant", "content": "Because of X."},
        ]
        assert context["settings"] == {"lead": "only_when_asked"}

        _reply(session, second.json()["id"], "Then Y.")
        _attempt(session, enrollment, lesson, block)
        session.commit()
        adapt, _resource = adapters.AgentContextAdapter().build(
            session,
            actor,
            "learner_chat",
            {
                "message": "Help me",
                "enrollment_id": str(enrollment),
                "lesson_id": str(lesson),
                "turn": "adapt",
                "block_ids": [str(block)],
            },
        )
        assert adapt["focus"]["passed"] is False

        thread = learner.get(f"/api/v1/agent/lesson-threads/{enrollment}/{lesson}")
        assert thread.status_code == 200, thread.text
        turns = thread.json()["turns"]
        assert [(turn["message"], turn["reply"]) for turn in turns] == [
            ("Why true?", "Because of X."),
            ("And then?", "Then Y."),
        ]
        assert [turn["anchor_block_id"] for turn in turns] == [str(block), None]
        assert FEEDBACK_SECRET not in thread.text
        assert FEEDBACK_SECRET not in json.dumps([context, adapt])
        assert session.scalar(select(func.count()).select_from(Attempt)) == 1


def test_lesson_turns_count_against_the_daily_cap_and_settings_calls_do_not(
    planner_db, pg_factory, tmp_path
):
    _, _, _, enrollment, lesson, *_ = planner_db
    app, email, *_ = _app(planner_db, pg_factory, tmp_path)
    daily = AgentPolicy(enabled=True).daily_tasks
    assert daily == 20
    with TestClient(app) as learner:
        _login(learner, email)
        headers = _headers(learner)
        for index in range(daily):
            changed = learner.put(
                "/api/v1/lesson-settings",
                json={"view": "tutor" if index % 2 else "lesson"},
                headers=headers,
            )
            assert changed.status_code == 200, changed.text
            assert (
                learner.get(f"/api/v1/agent/lesson-threads/{enrollment}/{lesson}").status_code
                == 200
            )
            started = _start(learner, headers, enrollment, lesson, f"Q{index}", f"cap-{index}")
            assert started.status_code == 202, (index, started.text)
        refused = _start(learner, headers, enrollment, lesson, "One more", "cap-over")
        assert refused.status_code == 429
        assert refused.json()["code"] == "rate_limited"
        assert (
            learner.put(
                "/api/v1/lesson-settings", json={"lead": "only_when_asked"}, headers=headers
            ).status_code
            == 200
        )


def test_a_client_cannot_start_a_lesson_turn_in_another_thread(planner_db, pg_factory, tmp_path):
    _, _, _, enrollment, lesson, *_ = planner_db
    app, email, *_ = _app(planner_db, pg_factory, tmp_path)
    with TestClient(app) as learner:
        _login(learner, email)
        refused = _start(
            learner,
            _headers(learner),
            enrollment,
            lesson,
            "Hello",
            "own-thread",
            conversation_id=str(uuid4()),
        )
    assert refused.status_code == 422, refused.text
    assert refused.json()["code"] == "validation_error"


def test_deleting_the_account_removes_the_lesson_turns_and_settings(
    planner_db, pg_factory, tmp_path
):
    session, actor, _, enrollment, lesson, *_ = planner_db
    app, email, *_ = _app(planner_db, pg_factory, tmp_path)
    with TestClient(app) as learner:
        _login(learner, email)
        headers = _headers(learner)
        assert (
            learner.put(
                "/api/v1/lesson-settings",
                json={"view": "tutor", "lead": "only_when_asked"},
                headers=headers,
            ).status_code
            == 200
        )
        started = _start(learner, headers, enrollment, lesson, "Why true?", "to-delete")
        assert started.status_code == 202, started.text
        _reply(session, started.json()["id"], "Because.")

    with pg_factory() as before:
        assert before.scalar(select(func.count()).select_from(AgentTask)) == 1
        assert before.scalar(select(func.count()).select_from(AgentConversation)) == 1
        assert before.scalar(select(func.count()).select_from(LearningProfile)) == 1
    deletion_root = tmp_path / "sdk"
    deletion_root.mkdir()
    coordinator = LifecycleCoordinator(
        session.info["deletion_ledger"],
        WorkspaceLifecycle(deletion_root),
        _NoObjects(),
        DisposableCaches(),
    )
    with pg_factory() as doomed:
        coordinator.delete(doomed, actor)
        doomed.commit()
    with pg_factory() as after:
        for model in (AgentTask, AgentConversation, LearningProfile):
            assert after.scalar(select(func.count()).select_from(model)) == 0, model
