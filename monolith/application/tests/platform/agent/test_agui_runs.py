"""The AG-UI start path: allowlisted input, per-user key, thread to active task.

The pure tests pin what the browser may choose. The route tests pin the parts that spend money:
the user-key gate before any row, task and attach limits, and a second POST for a live thread
attaching instead of starting another run.
"""

from __future__ import annotations

from base64 import urlsafe_b64encode
from types import SimpleNamespace
from uuid import UUID, uuid4

from fastapi.testclient import TestClient
import pytest
from sqlalchemy import select

from mytutoros.platform.agent import agui as agui_module
from mytutoros.platform.agent import agui_runs
from mytutoros.platform.agent.agui_runs import last_user_text, start_spec
from mytutoros.platform.agent.events import AgentEvent
from mytutoros.platform.agent.models import AgentTask
from mytutoros.platform.agent.settings_service import save_key
from mytutoros.platform.app import create_app
from mytutoros.platform.config import PlatformSettings
from mytutoros.platform.errors import PlatformError
from mytutoros.platform.identity.models import User
from tests.platform.agent.test_agui import _auth, _frames, _NoMail
from tests.platform.agent.test_events import _enabled_gateway
from tests.platform.agent.test_limits import _CountingLimiter

KEK = {"PLATFORM_AGENT_KEY_ENCRYPTION_KEY": urlsafe_b64encode(bytes([7]) * 32).decode()}
KEY = "sk-agui-fixture-0123456789abcdef"


def _actor():
    return SimpleNamespace(tenant_id=uuid4(), user_id=uuid4())


# -- the allowlisted input -------------------------------------------------------------


def test_the_message_is_the_newest_user_text_and_a_string_or_parts_both_work():
    assert (
        last_user_text(
            [
                {"role": "assistant", "content": "Hi"},
                {"role": "user", "content": " first "},
                {"role": "user", "content": [{"type": "text", "text": " newest "}]},
            ]
        )
        == "newest"
    )


def test_a_message_with_no_text_is_refused():
    with pytest.raises(PlatformError) as refused:
        last_user_text([{"role": "user", "content": [{"type": "image", "url": "x"}]}])

    assert refused.value.code == "validation_error"
    assert refused.value.details == {"field": "messages"}


def test_only_the_three_chat_surfaces_can_be_started():
    for task_type in ("builder_chat", "learner_chat", "home_chat"):
        spec = start_spec(
            actor=_actor(),
            messages=[{"role": "user", "content": "Hi"}],
            forwarded_props={"taskType": task_type},
            thread_id=str(uuid4()),
            run_id="run-1",
        )
        assert spec.task_type == task_type

    with pytest.raises(PlatformError) as refused:
        start_spec(
            actor=_actor(),
            messages=[{"role": "user", "content": "Hi"}],
            forwarded_props={"taskType": "tutor"},
            run_id="run-1",
        )
    assert refused.value.details["field"] == "taskType"
    assert "tutor" not in refused.value.details["allowed"]


def test_the_browser_names_ids_but_not_the_model_or_the_key():
    actor = _actor()
    enrollment, lesson, block = uuid4(), uuid4(), uuid4()
    spec = start_spec(
        actor=actor,
        messages=[{"role": "user", "content": "Hi"}],
        forwarded_props={
            "taskType": "learner_chat",
            "enrollmentId": str(enrollment),
            "lessonId": str(lesson),
            "blockIds": [str(block)],
            "turn": "start",
            "model": "attacker/model",
            "apiKey": "sk-attacker",
        },
        run_id="run-1",
    )

    assert spec.inputs == {
        "message": "Hi",
        "enrollment_id": str(enrollment),
        "lesson_id": str(lesson),
        "block_ids": [str(block)],
        "turn": "start",
    }
    assert "model" not in spec.inputs and "apiKey" not in spec.inputs


def test_an_opaque_thread_maps_to_one_conversation_and_a_uuid_is_kept():
    actor = _actor()
    props = {"taskType": "home_chat"}
    messages = [{"role": "user", "content": "Hi"}]
    first = start_spec(
        actor=actor, messages=messages, forwarded_props=props, thread_id="client-thread", run_id="r"
    )
    again = start_spec(
        actor=actor, messages=messages, forwarded_props=props, thread_id="client-thread", run_id="r"
    )
    other = start_spec(
        actor=actor, messages=messages, forwarded_props=props, thread_id="another", run_id="r"
    )

    assert first.conversation_id == again.conversation_id
    assert first.conversation_id != other.conversation_id
    assert str(first.conversation_id) == first.inputs["conversation_id"]

    named = uuid4()
    kept = start_spec(
        actor=actor, messages=messages, forwarded_props=props, thread_id=str(named), run_id="r"
    )
    assert kept.conversation_id == named


def test_a_start_needs_a_run_id_as_its_idempotency_key():
    with pytest.raises(PlatformError) as refused:
        start_spec(
            actor=_actor(),
            messages=[{"role": "user", "content": "Hi"}],
            forwarded_props={"taskType": "home_chat"},
        )

    assert refused.value.details == {"field": "runId"}


def _spec(messages, run_id="run-1"):
    return start_spec(
        actor=_actor(),
        messages=messages,
        forwarded_props={"taskType": "home_chat"},
        thread_id=str(uuid4()),
        run_id=run_id,
    )


def test_a_retry_of_the_same_turn_keeps_the_idempotency_key():
    messages = [{"id": "m1", "role": "user", "content": "Hi"}]

    assert _spec(messages).idempotency_key == _spec(messages).idempotency_key


def test_a_resumed_turn_gets_its_own_key_so_it_starts_its_own_run():
    first = [{"id": "m1", "role": "user", "content": "Practice"}]
    resumed = [
        *first,
        {"id": "a1", "role": "assistant", "content": ""},
        {"id": "t1", "role": "tool", "toolCallId": "quiz-1", "content": '{"answer":"Practice"}'},
    ]

    first_spec = _spec(first)
    resumed_spec = _spec(resumed)

    # The interrupted run and the resumed turn are different platform runs, so the second has
    # its own run id and its assistant message ids cannot collide with the first.
    assert resumed_spec.idempotency_key != first_spec.idempotency_key
    assert len(resumed_spec.idempotency_key) <= agui_runs.MAX_RUN_ID_CHARS
    assert resumed_spec.idempotency_key.startswith("run-1:")


def test_a_lesson_thread_is_server_owned_and_not_taken_from_an_opaque_client_id():
    spec = start_spec(
        actor=_actor(),
        messages=[{"role": "user", "content": "Hi"}],
        forwarded_props={"taskType": "learner_chat", "enrollmentId": str(uuid4())},
        thread_id="client-thread",
        run_id="run-1",
    )

    assert "conversation_id" not in spec.inputs


# -- the route --------------------------------------------------------------------------


def _app(planner_db, pg_factory, tmp_path, *, seed_key=True):
    session, actor, *_ = planner_db
    AgentTask.__table__.create(session.connection(), checkfirst=True)
    AgentEvent.__table__.create(session.connection(), checkfirst=True)
    if seed_key:
        save_key(
            session,
            actor,
            {"scope": "user", "provider": "openai", "api_key": KEY},
            environ=KEK,
        )
    email = session.get(User, actor.user_id).email
    session.commit()
    ledger = tmp_path / "deletions.jsonl"
    ledger.write_text("", encoding="utf-8")
    app = create_app(
        PlatformSettings(
            insecure_loopback_cookies=True,
            deletion_ledger_path=str(ledger),
            agent_agui_enabled=True,
        ),
        session_factory=pg_factory,
        email_adapter=_NoMail(),
        rate_limiter=_CountingLimiter(),
        agent_gateway=_enabled_gateway(),
    )
    return app, email, actor


def _payload(*, thread_id=None, run_id="run-1", **props):
    body = {
        "threadId": thread_id or str(uuid4()),
        "runId": run_id,
        "messages": [{"id": "m1", "role": "user", "content": "Help me today"}],
        "forwardedProps": {"taskType": "home_chat", **props},
    }
    return body


def _short_stream(monkeypatch):
    """Make one attach end quickly: the task stays queued and the stream closes honestly."""
    real = agui_module.frames

    def short(*args, **kwargs):
        kwargs.setdefault("max_seconds", 0.05)
        kwargs.setdefault("poll_seconds", 0.01)
        return real(*args, **kwargs)

    monkeypatch.setattr(agui_module, "frames", short)


def _task_rows(pg_factory, conversation_id):
    with pg_factory() as check:
        return check.scalars(
            select(AgentTask).where(AgentTask.conversation_id == conversation_id)
        ).all()


def test_a_start_creates_one_task_in_the_thread_and_streams_it(
    planner_db, pg_factory, tmp_path, monkeypatch
):
    _short_stream(monkeypatch)
    app, email, _ = _app(planner_db, pg_factory, tmp_path)
    thread = uuid4()
    with TestClient(app) as owner:
        auth = _auth(owner, email)
        with owner.stream(
            "POST", "/api/v1/agent/agui", json=_payload(thread_id=str(thread)), headers=auth
        ) as response:
            body = "".join(response.iter_text())
            assert response.status_code == 200, body

    frames = _frames(body)
    assert frames[0]["type"] == "RUN_STARTED"
    assert frames[0]["threadId"] == str(thread)
    run_id = frames[0]["runId"]
    assert frames[-1]["type"] == "RUN_ERROR"
    assert frames[-1]["code"] == "stream_timeout"

    rows = _task_rows(pg_factory, thread)
    assert len(rows) == 1
    assert str(rows[0].id) == run_id
    assert rows[0].task_type == "home_chat"
    assert rows[0].inputs["message"] == "Help me today"


def test_a_second_post_for_a_live_thread_attaches_and_does_not_start_twice(
    planner_db, pg_factory, tmp_path, monkeypatch
):
    _short_stream(monkeypatch)
    app, email, _ = _app(planner_db, pg_factory, tmp_path)
    thread = uuid4()
    with TestClient(app) as owner:
        auth = _auth(owner, email)
        with owner.stream(
            "POST", "/api/v1/agent/agui", json=_payload(thread_id=str(thread)), headers=auth
        ) as first:
            first_run = _frames("".join(first.iter_text()))[0]["runId"]
        with owner.stream(
            "POST",
            "/api/v1/agent/agui",
            json=_payload(thread_id=str(thread), run_id="run-2"),
            headers=auth,
        ) as second:
            second_frames = _frames("".join(second.iter_text()))

    rows = _task_rows(pg_factory, thread)
    assert len(rows) == 1
    assert str(rows[0].id) == first_run
    assert second_frames[0]["runId"] == first_run


def _finish(pg_factory, task_id):
    """Move the queued task's job out of flight, as a worker would on success."""
    from mytutoros.platform.jobs.models import Job

    with pg_factory() as session:
        job = session.scalar(select(Job).where(Job.resource_id == task_id))
        job.state = "succeeded"
        session.commit()


def test_a_resumed_turn_starts_its_own_run_with_fresh_message_ids(
    planner_db, pg_factory, tmp_path, monkeypatch
):
    _short_stream(monkeypatch)
    app, email, _ = _app(planner_db, pg_factory, tmp_path)
    thread = uuid4()
    with TestClient(app) as owner:
        auth = _auth(owner, email)
        with owner.stream(
            "POST",
            "/api/v1/agent/agui",
            json=_payload(thread_id=str(thread), run_id="run-1"),
            headers=auth,
        ) as first:
            first_run = _frames("".join(first.iter_text()))[0]["runId"]

        # The run that asked the quiz question is over; the client answers the tool call and
        # posts the history again under the same runId.
        _finish(pg_factory, UUID(first_run))
        resumed = _payload(thread_id=str(thread), run_id="run-1")
        resumed["messages"] = [
            {"id": "m1", "role": "user", "content": "Help me today"},
            {"id": "a1", "role": "assistant", "content": ""},
            {
                "id": "t1",
                "role": "tool",
                "toolCallId": "quiz-1",
                "content": '{"answer":"Practice"}',
            },
        ]
        with owner.stream("POST", "/api/v1/agent/agui", json=resumed, headers=auth) as second:
            second_frames = _frames("".join(second.iter_text()))

    rows = _task_rows(pg_factory, thread)
    assert len(rows) == 2
    second_run = second_frames[0]["runId"]
    assert second_run != first_run

    # Message ids are scoped to the run, so the same log under the two runs cannot share one:
    # the client sees the resumed turn as a new message instead of merging it into the old one.
    log = [{"seq": 1, "type": "content", "payload": {"text": "same text"}}]
    first_ids = {
        event["messageId"]
        for event in agui_module.translate(first_run, log)
        if "messageId" in event
    }
    second_ids = {
        event["messageId"]
        for event in agui_module.translate(second_run, log)
        if "messageId" in event
    }
    assert first_ids and second_ids
    assert first_ids.isdisjoint(second_ids)


def test_a_start_without_a_user_key_is_refused_before_any_task(planner_db, pg_factory, tmp_path):
    app, email, _ = _app(planner_db, pg_factory, tmp_path, seed_key=False)
    thread = uuid4()
    with TestClient(app) as owner:
        auth = _auth(owner, email)
        response = owner.post(
            "/api/v1/agent/agui", json=_payload(thread_id=str(thread)), headers=auth
        )

    assert response.status_code == 403
    assert response.json()["details"] == {"reason": "user_key_required"}
    assert _task_rows(pg_factory, thread) == []


def test_a_workspace_key_is_not_a_personal_key(planner_db, pg_factory, tmp_path, monkeypatch):
    app, email, actor = _app(planner_db, pg_factory, tmp_path, seed_key=False)
    monkeypatch.setattr(agui_runs, "key_source", lambda _session, _actor: "workspace")
    thread = uuid4()
    with TestClient(app) as owner:
        auth = _auth(owner, email)
        response = owner.post(
            "/api/v1/agent/agui", json=_payload(thread_id=str(thread)), headers=auth
        )

    assert response.status_code == 403
    assert response.json()["details"] == {"reason": "user_key_required"}
    assert _task_rows(pg_factory, thread) == []


def test_a_legacy_task_type_is_not_startable_from_agui(planner_db, pg_factory, tmp_path):
    app, email, _ = _app(planner_db, pg_factory, tmp_path)
    with TestClient(app) as owner:
        auth = _auth(owner, email)
        response = owner.post(
            "/api/v1/agent/agui",
            json=_payload(thread_id=str(uuid4()), taskType="tutor"),
            headers=auth,
        )

    assert response.status_code == 422
    assert response.json()["details"]["field"] == "taskType"


def test_a_start_without_a_message_is_refused(planner_db, pg_factory, tmp_path):
    app, email, _ = _app(planner_db, pg_factory, tmp_path)
    body = _payload(thread_id=str(uuid4()))
    body["messages"] = []
    with TestClient(app) as owner:
        auth = _auth(owner, email)
        response = owner.post("/api/v1/agent/agui", json=body, headers=auth)

    assert response.status_code == 422
    assert response.json()["details"]["field"] == "messages"


def test_a_start_uses_the_task_rate_limit(planner_db, pg_factory, tmp_path, monkeypatch):
    from mytutoros.platform.agent import router as agent_router

    def _refuse(_limiter, key, limit, window):
        assert key.startswith("agent-task:")
        raise PlatformError("rate_limited")

    _short_stream(monkeypatch)
    app, email, _ = _app(planner_db, pg_factory, tmp_path)
    monkeypatch.setattr(agent_router, "enforce", _refuse)
    with TestClient(app) as owner:
        auth = _auth(owner, email)
        response = owner.post(
            "/api/v1/agent/agui", json=_payload(thread_id=str(uuid4())), headers=auth
        )

    assert response.status_code == 429
