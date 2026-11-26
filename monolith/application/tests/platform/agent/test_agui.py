"""AG-UI transport: one recorded log, translated once, served twice.

The pure tests pin the mapping and the ids; the route tests pin the parts that do not belong in
a translator: the flag, the ownership check, the CSRF rule a POST inherits from ``require_actor``,
the shared stream slots and the per-user attach limit.
"""

from __future__ import annotations

import json
from uuid import uuid4

from fastapi.testclient import TestClient

from mytutoros.platform.agent import router as agent_router
from mytutoros.platform.agent.agui import encode, frames, heartbeat, translate
from mytutoros.platform.agent.events import append_event
from mytutoros.platform.app import create_app
from mytutoros.platform.config import PlatformSettings
from mytutoros.platform.errors import PlatformError
from mytutoros.platform.identity.models import User
from tests.platform.agent.test_events import (
    LEARNER_PASSWORD,
    _enabled_gateway,
    _finish,
    _task,
)
from tests.platform.agent.test_limits import _CountingLimiter

ORIGIN = {"Origin": "http://localhost:3000"}
TASK = "task-1"


def _rows(*events):
    return [
        {"seq": index, "type": kind, "payload": payload}
        for index, (kind, payload) in enumerate(events, start=1)
    ]


class _NoMail:
    def send(self, address, purpose, token):
        pass


def _types(events):
    return [event["type"] for event in events]


# -- the mapping -------------------------------------------------------------------------------


def test_a_streamed_answer_becomes_one_message_and_run_finished():
    rows = _rows(
        ("status", {"code": "queued", "text": "Starting"}),
        ("content_delta", {"text": "Hello "}),
        ("content_delta", {"text": "world"}),
        ("content", {"text": "Hello world"}),
        ("done", {}),
    )

    assert translate(TASK, rows) == [
        {"type": "RUN_STARTED", "threadId": TASK, "runId": TASK},
        {"type": "CUSTOM", "name": "status", "value": {"code": "queued", "text": "Starting"}},
        {"type": "TEXT_MESSAGE_START", "messageId": f"{TASK}:m2", "role": "assistant"},
        {"type": "TEXT_MESSAGE_CONTENT", "messageId": f"{TASK}:m2", "delta": "Hello "},
        {"type": "TEXT_MESSAGE_CONTENT", "messageId": f"{TASK}:m2", "delta": "world"},
        {"type": "TEXT_MESSAGE_END", "messageId": f"{TASK}:m2"},
        {"type": "RUN_FINISHED", "threadId": TASK, "runId": TASK},
    ]


def test_a_final_text_that_is_not_an_extension_gets_its_own_message():
    """Redaction or a capped delta can make the final text differ; it must still be shown."""
    rows = _rows(
        ("content_delta", {"text": "abc"}),
        ("content", {"text": "xyz"}),
        ("done", {}),
    )

    events = translate(TASK, rows)

    assert _types(events) == [
        "RUN_STARTED",
        "TEXT_MESSAGE_START",
        "TEXT_MESSAGE_CONTENT",
        "TEXT_MESSAGE_END",
        "TEXT_MESSAGE_START",
        "TEXT_MESSAGE_CONTENT",
        "TEXT_MESSAGE_END",
        "RUN_FINISHED",
    ]
    assert events[1]["messageId"] == f"{TASK}:m1"
    assert events[4]["messageId"] == f"{TASK}:m2"
    assert events[5]["delta"] == "xyz"


def test_a_final_text_extends_the_deltas_without_a_second_bubble():
    rows = _rows(
        ("content_delta", {"text": "Hello "}),
        ("content", {"text": "Hello there."}),
        ("done", {}),
    )

    content = [event for event in translate(TASK, rows) if event["type"] == "TEXT_MESSAGE_CONTENT"]

    assert [event["delta"] for event in content] == ["Hello ", "there."]
    assert len({event["messageId"] for event in content}) == 1


def test_thinking_is_reasoning_and_closes_before_the_answer():
    rows = _rows(
        ("thinking", {"text": "hmm"}),
        ("content", {"text": "Answer"}),
        ("done", {}),
    )

    events = translate(TASK, rows)

    assert _types(events) == [
        "RUN_STARTED",
        "REASONING_START",
        "REASONING_MESSAGE_START",
        "REASONING_MESSAGE_CONTENT",
        "REASONING_MESSAGE_END",
        "REASONING_END",
        "TEXT_MESSAGE_START",
        "TEXT_MESSAGE_CONTENT",
        "TEXT_MESSAGE_END",
        "RUN_FINISHED",
    ]
    assert events[2]["role"] == "reasoning"
    assert events[3]["delta"] == "hmm"


def test_a_tool_call_and_its_result_are_one_pair_with_the_display_label():
    rows = _rows(
        (
            "tool_call",
            {
                "call_id": "c1",
                "name": "lesson.read",
                "label": "Reading a lesson",
                "kind": "read",
                "args": "Lesson 1",
            },
        ),
        (
            "tool_result",
            {
                "call_id": "c1",
                "name": "lesson.read",
                "ok": True,
                "summary": "Lesson read",
                "duration_ms": 12,
            },
        ),
        ("done", {}),
    )

    events = translate(TASK, rows)

    assert _types(events) == [
        "RUN_STARTED",
        "TOOL_CALL_START",
        "TOOL_CALL_ARGS",
        "TOOL_CALL_RESULT",
        "TOOL_CALL_END",
        "RUN_FINISHED",
    ]
    started = events[1]
    assert started["toolCallId"] == f"{TASK}:tc1"
    assert started["toolCallName"] == "lesson.read"
    assert "parentMessageId" not in started
    assert json.loads(events[2]["delta"]) == {
        "args": "Lesson 1",
        "kind": "read",
        "label": "Reading a lesson",
    }
    assert events[3] == {
        "type": "TOOL_CALL_RESULT",
        "messageId": f"{TASK}:tm2",
        "toolCallId": f"{TASK}:tc1",
        "content": "Lesson read",
        "role": "tool",
        "metadata": {"ok": True, "duration_ms": 12},
    }


def test_navigation_quiz_and_unknown_types_are_custom_and_keep_their_payload():
    rows = _rows(
        ("navigate", {"route": "/learn", "label": "Open"}),
        ("quiz", {"quiz_id": "q1"}),
        ("quiz_result", {"quiz_id": "q1"}),
        ("something_new", {"n": 1}),
        ("done", {}),
    )

    events = translate(TASK, rows)

    assert [event["name"] for event in events if event["type"] == "CUSTOM"] == [
        "navigate",
        "quiz",
        "quiz_result",
        "something_new",
    ]
    assert events[1]["value"] == {"route": "/learn", "label": "Open"}


def test_an_error_is_custom_and_terminal_only_when_no_done_follows():
    failed = translate(TASK, _rows(("error", {"code": "rate_limited", "reason": "budget"})))
    recovered = translate(TASK, _rows(("error", {"code": "provider_unavailable"}), ("done", {})))

    assert _types(failed) == ["RUN_STARTED", "CUSTOM", "RUN_ERROR"]
    assert failed[2] == {"type": "RUN_ERROR", "message": "budget", "code": "rate_limited"}
    assert _types(recovered) == ["RUN_STARTED", "CUSTOM", "RUN_FINISHED"]


def test_a_timeout_ends_with_run_error_not_a_false_finish():
    events = translate(TASK, _rows(("content_delta", {"text": "partial"})), timed_out=True)

    assert _types(events) == [
        "RUN_STARTED",
        "TEXT_MESSAGE_START",
        "TEXT_MESSAGE_CONTENT",
        "TEXT_MESSAGE_END",
        "RUN_ERROR",
    ]
    assert events[-1]["code"] == "stream_timeout"


def test_a_refusal_mid_stream_closes_open_messages_and_ends_with_run_error():
    """Access can change under a live attach; a run that opened never just stops."""

    def read_page(cursor):
        if cursor:
            raise PlatformError("not_found")
        return {
            "events": [
                {"seq": 1, "type": "content_delta", "payload": {"text": "Hi"}},
            ],
            "next_seq": 1,
            "done": False,
        }

    wire = list(
        frames(
            read_page,
            TASK,
            max_seconds=10,
            poll_seconds=10,
            sleep=lambda _seconds: None,
        )
    )
    events = [json.loads(frame[6:]) for frame in wire if frame.startswith("data: ")]

    assert _types(events) == [
        "RUN_STARTED",
        "TEXT_MESSAGE_START",
        "TEXT_MESSAGE_CONTENT",
        "TEXT_MESSAGE_END",
        "RUN_ERROR",
    ]
    assert events[-1]["code"] == "not_found"


def test_translation_is_deterministic_so_a_replay_keeps_every_id():
    rows = _rows(
        ("content_delta", {"text": "one "}),
        ("tool_call", {"call_id": "c1", "name": "lesson.read"}),
        ("tool_result", {"call_id": "c1", "name": "lesson.read", "summary": "ok"}),
        ("content", {"text": "one two"}),
        ("done", {}),
    )

    assert translate(TASK, rows) == translate(TASK, rows)


def test_frames_are_data_only_sse():
    assert encode({"type": "RUN_STARTED"}) == 'data: {"type": "RUN_STARTED"}\n\n'
    assert heartbeat() == ": keep-alive\n\n"


# -- the route ---------------------------------------------------------------------------------


def _app(planner_db, pg_factory, tmp_path, *, enabled=True):
    session, actor, outsider, *_ = planner_db
    _, _, _, task_id, job_id = _task(planner_db)
    for kind, payload in (
        ("status", {"code": "queued", "text": "Starting"}),
        ("content_delta", {"text": "Hello "}),
        ("content", {"text": "Hello there."}),
        ("done", {}),
    ):
        append_event(session, task_id, kind, payload)
    _finish(session, job_id)
    owner_email = session.get(User, actor.user_id).email
    outsider_email = session.get(User, outsider.user_id).email
    session.commit()
    ledger = tmp_path / "deletions.jsonl"
    ledger.write_text("", encoding="utf-8")
    app = create_app(
        PlatformSettings(
            insecure_loopback_cookies=True,
            deletion_ledger_path=str(ledger),
            agent_agui_enabled=enabled,
        ),
        session_factory=pg_factory,
        email_adapter=_NoMail(),
        rate_limiter=_CountingLimiter(),
        agent_gateway=_enabled_gateway(),
    )
    return app, task_id, owner_email, outsider_email


def _auth(client, email):
    csrf = client.get("/api/v1/auth/session").json()["csrf_token"]
    response = client.post(
        "/api/v1/auth/login",
        json={"email": email, "password": LEARNER_PASSWORD},
        headers={**ORIGIN, "X-CSRF-Token": csrf},
    )
    assert response.status_code == 200, response.text
    return {**ORIGIN, "X-CSRF-Token": response.json()["csrf_token"]}


def _payload(task_id):
    return {
        "threadId": "client-thread",
        "runId": "run-1",
        "messages": [{"id": "m1", "role": "user", "content": "Hi"}],
        "forwardedProps": {"taskId": str(task_id)},
    }


def _frames(body):
    return [json.loads(line[6:]) for line in body.split("\n\n") if line.startswith("data: ")]


def test_route_serves_the_recorded_task_as_agui(planner_db, pg_factory, tmp_path):
    app, task_id, owner_email, _ = _app(planner_db, pg_factory, tmp_path)
    with TestClient(app) as owner:
        auth = _auth(owner, owner_email)
        with owner.stream(
            "POST", "/api/v1/agent/agui", json=_payload(task_id), headers=auth
        ) as response:
            body = "".join(response.iter_text())
            assert response.status_code == 200, body
            assert response.headers["content-type"].startswith("text/event-stream")
            frames = _frames(body)

    assert frames[0] == {
        "type": "RUN_STARTED",
        "threadId": str(task_id),
        "runId": str(task_id),
    }
    assert frames[-1]["type"] == "RUN_FINISHED"
    text = "".join(frame["delta"] for frame in frames if frame["type"] == "TEXT_MESSAGE_CONTENT")
    assert text == "Hello there."
    assert [frame["name"] for frame in frames if frame["type"] == "CUSTOM"] == ["status"]


def test_route_is_hidden_while_the_flag_is_off(planner_db, pg_factory, tmp_path):
    app, task_id, _, _ = _app(planner_db, pg_factory, tmp_path, enabled=False)
    with TestClient(app) as client:
        response = client.post("/api/v1/agent/agui", json=_payload(task_id))

    assert response.status_code == 404
    assert response.json()["code"] == "not_found"


def test_route_requires_a_signed_in_actor(planner_db, pg_factory, tmp_path):
    app, task_id, _, _ = _app(planner_db, pg_factory, tmp_path)
    with TestClient(app) as anonymous:
        response = anonymous.post("/api/v1/agent/agui", json=_payload(task_id))

    assert response.status_code == 401


def test_route_does_not_reveal_another_persons_task(planner_db, pg_factory, tmp_path):
    app, task_id, _, outsider_email = _app(planner_db, pg_factory, tmp_path)
    with TestClient(app) as outsider:
        auth = _auth(outsider, outsider_email)
        response = outsider.post("/api/v1/agent/agui", json=_payload(task_id), headers=auth)

    assert response.status_code == 404
    assert response.json()["code"] == "not_found"


def test_route_refuses_a_post_with_neither_a_task_nor_a_surface(planner_db, pg_factory, tmp_path):
    app, task_id, owner_email, _ = _app(planner_db, pg_factory, tmp_path)
    with TestClient(app) as owner:
        auth = _auth(owner, owner_email)
        response = owner.post(
            "/api/v1/agent/agui",
            json={"threadId": "t", "runId": "r", "messages": [], "forwardedProps": {}},
            headers=auth,
        )

    assert response.status_code == 422
    assert response.json()["code"] == "validation_error"
    assert response.json()["details"]["field"] == "taskType"


def test_route_uses_the_same_stream_slots_as_the_sse_route(
    planner_db, pg_factory, tmp_path, monkeypatch
):
    app, task_id, owner_email, _ = _app(planner_db, pg_factory, tmp_path)
    monkeypatch.setattr(agent_router, "_open_stream_slot", lambda _user_id: False)
    with TestClient(app) as owner:
        auth = _auth(owner, owner_email)
        response = owner.post("/api/v1/agent/agui", json=_payload(task_id), headers=auth)

    assert response.status_code == 429
    assert response.json()["code"] == "rate_limited"


def test_route_applies_a_per_user_attach_limit(planner_db, pg_factory, tmp_path, monkeypatch):
    def _refuse(_limiter, key, limit, window):
        assert key.startswith("agent-agui:")
        raise PlatformError("rate_limited")

    app, task_id, owner_email, _ = _app(planner_db, pg_factory, tmp_path)
    monkeypatch.setattr(agent_router, "enforce", _refuse)
    with TestClient(app) as owner:
        auth = _auth(owner, owner_email)
        response = owner.post("/api/v1/agent/agui", json=_payload(task_id), headers=auth)

    assert response.status_code == 429


def test_route_rejects_a_post_without_the_csrf_token(planner_db, pg_factory, tmp_path):
    app, task_id, owner_email, _ = _app(planner_db, pg_factory, tmp_path)
    with TestClient(app) as owner:
        auth = _auth(owner, owner_email)
        response = owner.post(
            "/api/v1/agent/agui",
            json=_payload(task_id),
            headers={"Origin": ORIGIN["Origin"], "X-CSRF-Token": "wrong"},
        )

    assert response.status_code == 403
    assert response.json()["code"] == "forbidden"
