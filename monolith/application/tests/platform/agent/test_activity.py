"""The activity history reads (item 79): sessions, one session's events, and the flag.

DB tests build real tasks through ``start_task`` so the stored provenance (conversation,
``last_mode``, ``scope``) is the production shape. The grouping rule under test is the
contract's: one conversation is one session however many turns it holds, the latest
task's mode is the session's mode, and another owner's ids answer ``not_found``.
"""

from datetime import timedelta
from uuid import UUID, uuid4

from fastapi.testclient import TestClient
import pytest

from mytutoros.platform.agent import activity, tasks
from mytutoros.platform.agent.events import AgentEvent, append_event, run_summary
from mytutoros.platform.agent.gateway import SDKGateway
from mytutoros.platform.agent.models import AgentTask
from mytutoros.platform.agent.policy import AgentPolicy
from mytutoros.platform.app import create_app
from mytutoros.platform.config import PlatformSettings
from mytutoros.platform.courses.models import CourseDraft
from mytutoros.platform.errors import PlatformError
from mytutoros.platform.identity.models import User

PASSWORD = "Strong-password-482!"


async def _healthy_probe():
    return True


def _gateway():
    return SDKGateway(
        AgentPolicy(enabled=True),
        complete=lambda: None,
        model_selection={"profile_id": "offline-test", "model_id": "offline-test"},
        turn_host_factory=lambda registry, store: pytest.fail("No turn host in activity tests"),
        probe=_healthy_probe,
        spawn=lambda refresh: refresh(),
    )


def _tables(session):
    AgentTask.__table__.create(session.connection(), checkfirst=True)
    AgentEvent.__table__.create(session.connection(), checkfirst=True)


def _start(session, actor, task_type, inputs, key):
    _tables(session)
    if not session.info.get("activity_registered"):
        from mytutoros.platform.agent.router import register

        register(session.info["platform_registry"])
        session.info["activity_registered"] = True
    view = tasks.start_task(session, actor, task_type, inputs, key, _gateway())
    return UUID(view["id"])


def _home(session, actor, conversation_id, message, key, **extra):
    inputs = {
        "message": message,
        "conversation_id": str(conversation_id),
        **{name: str(value) for name, value in extra.items()},
    }
    return _start(session, actor, "home_chat", inputs, key)


def _by_id(sessions):
    return {session["id"]: session for session in sessions}


def test_two_turns_one_conversation_is_one_session_with_counts(planner_db):
    session, actor, outsider, enrollment, lesson, *_ = planner_db
    conversation = uuid4()
    first = _home(session, actor, conversation, "First question about fractions", "act-1")
    second = _home(session, actor, conversation, "Second question", "act-2")
    other_conversation = uuid4()
    _home(session, actor, other_conversation, "Unrelated chat", "act-3")

    append_event(session, first, "tool_call", {"tool": "lesson.read"})
    child = uuid4()
    append_event(
        session,
        first,
        "agent.started",
        {"agent_key": "researcher"},
        span_id=child,
        parent_span_id=first,
    )
    append_event(session, first, "error", {"code": "provider_unavailable"})
    append_event(session, second, "content", {"text": "answer"})

    page = activity.list_sessions(session, actor)
    sessions = _by_id(page["sessions"])
    assert set(sessions) == {str(conversation), str(other_conversation)}
    mine = sessions[str(conversation)]
    assert mine["counts"]["turns"] == 2
    assert mine["counts"]["events"] == 4
    assert mine["counts"]["tools"] == 1
    assert mine["counts"]["errors"] == 1
    assert mine["counts"]["subagents"] == 1
    assert mine["title"] == "First question about fractions"
    assert mine["mode"] == "chat"
    assert mine["surface"] == "home_chat"
    assert mine["active_task_id"] == str(second), "the latest turn is the streaming one"
    assert mine["started_at"] <= mine["last_at"]

    assert activity.list_sessions(session, outsider)["sessions"] == []
    searched = activity.list_sessions(session, actor, q="fractions")
    assert [s["id"] for s in searched["sessions"]] == [str(conversation)]
    assert activity.list_sessions(session, actor, q="no-such-words")["sessions"] == []


def test_mode_filter_uses_the_stored_last_mode_and_rejects_background(planner_db):
    session, actor, *_ = planner_db
    conversation = uuid4()
    task_id = _home(session, actor, conversation, "Teach me this", "act-mode-1")
    row = session.get(AgentTask, task_id)
    assert row.last_mode == "chat"
    row.last_mode = "teach"
    session.flush()

    taught = activity.list_sessions(session, actor, mode=["teach"])
    assert [s["id"] for s in taught["sessions"]] == [str(conversation)]
    assert activity.list_sessions(session, actor, mode=["chat"])["sessions"] == []
    with pytest.raises(PlatformError) as refused:
        activity.list_sessions(session, actor, mode=["background"])
    assert refused.value.code == "validation_error"
    with pytest.raises(PlatformError) as refused:
        activity.list_sessions(session, actor, status=["pending"])
    assert refused.value.code == "validation_error"


def test_sessions_cursor_walks_newest_first_without_overlap(planner_db):
    session, actor, *_ = planner_db
    ids = []
    for index in range(3):
        conversation = uuid4()
        ids.append(str(conversation))
        _home(session, actor, conversation, f"Chat {index}", f"act-page-{index}")

    first_page = activity.list_sessions(session, actor, limit=2)
    assert len(first_page["sessions"]) == 2
    assert first_page["next_cursor"]
    second_page = activity.list_sessions(session, actor, limit=2, cursor=first_page["next_cursor"])
    seen = [s["id"] for s in first_page["sessions"]] + [s["id"] for s in second_page["sessions"]]
    assert sorted(seen) == sorted(ids)
    assert len(set(seen)) == 3
    assert second_page["next_cursor"] is None


def test_course_filter_reads_the_stored_scope(planner_db):
    session, actor, *_ = planner_db
    course_id = session.query(CourseDraft.id).first()[0]
    conversation = uuid4()
    _start(
        session,
        actor,
        "builder_chat",
        {
            "message": "About this course",
            "conversation_id": str(conversation),
            "course_id": str(course_id),
        },
        "act-course-1",
    )
    row = session.query(AgentTask).one()
    assert row.scope == {"course_id": str(course_id)}
    assert row.last_mode == "build"

    matched = activity.list_sessions(session, actor, course_id=str(course_id))
    assert [s["id"] for s in matched["sessions"]] == [str(conversation)]
    assert matched["sessions"][0]["course_id"] == str(course_id)
    assert matched["sessions"][0]["title"] == "About this course"
    assert activity.list_sessions(session, actor, course_id=str(uuid4()))["sessions"] == []
    with pytest.raises(PlatformError):
        activity.list_sessions(session, actor, cursor="not-a-cursor")


def test_session_events_order_across_tasks_with_filters_and_cursor(planner_db):
    session, actor, outsider, *_ = planner_db
    conversation = uuid4()
    first = _home(session, actor, conversation, "Events one", "act-ev-1")
    second = _home(session, actor, conversation, "Events two", "act-ev-2")
    first_row = session.get(AgentTask, first)
    second_row = session.get(AgentTask, second)
    second_row.created_at = first_row.created_at + timedelta(minutes=5)
    session.flush()

    append_event(session, first, "status", {"code": "working"})
    append_event(session, first, "tool_call", {"tool": "needle-tool"})
    append_event(session, second, "content", {"text": "second turn"})
    append_event(session, second, "tool_call", {"tool": "other-tool"})

    page = activity.session_events(session, actor, str(conversation))
    assert [(e["task_id"], e["seq"]) for e in page["events"]] == [
        (str(first), 1),
        (str(first), 2),
        (str(second), 1),
        (str(second), 2),
    ]
    assert page["total"] == 4
    assert page["events"][0]["span_id"] == str(first), "default span is the master (task id)"
    assert page["events"][0]["parent_span_id"] is None

    tools = activity.session_events(session, actor, str(conversation), kinds=["tool_call"])
    assert tools["total"] == 2
    assert [e["payload"]["tool"] for e in tools["events"]] == ["needle-tool", "other-tool"]

    searched = activity.session_events(session, actor, str(conversation), q="needle")
    assert searched["total"] == 1
    assert searched["events"][0]["payload"]["tool"] == "needle-tool"

    walked = []
    cursor = None
    for _ in range(3):
        chunk = activity.session_events(session, actor, str(conversation), limit=2, cursor=cursor)
        walked += [(e["task_id"], e["seq"]) for e in chunk["events"]]
        cursor = chunk["next_cursor"]
        if cursor is None:
            break
    assert walked == [(str(first), 1), (str(first), 2), (str(second), 1), (str(second), 2)]

    tail = activity.session_events(session, actor, str(conversation), task_id=second, after_seq=1)
    assert [(e["task_id"], e["seq"]) for e in tail["events"]] == [(str(second), 2)]

    with pytest.raises(PlatformError) as refused:
        activity.session_events(session, actor, str(conversation), after_seq=1)
    assert refused.value.code == "validation_error"
    with pytest.raises(PlatformError) as refused:
        activity.session_events(session, actor, str(conversation), kinds=["agent.nope"])
    assert refused.value.code == "validation_error"
    with pytest.raises(PlatformError) as refused:
        activity.session_events(session, outsider, str(conversation))
    assert refused.value.code == "not_found"
    with pytest.raises(PlatformError) as refused:
        activity.session_events(session, actor, str(uuid4()))
    assert refused.value.code == "not_found"


def test_run_summary_keeps_the_six_field_contract(planner_db):
    # e1257: getRunSummary carries exactly status/total/done/failed/tokens/cost_usd;
    # provenance lives on the sessions API and the run.started payload.
    session, actor, *_ = planner_db
    course_id = session.query(CourseDraft.id).first()[0]
    conversation = uuid4()
    task_id = _start(
        session,
        actor,
        "builder_chat",
        {
            "message": "Summarise me",
            "conversation_id": str(conversation),
            "course_id": str(course_id),
        },
        "act-sum-1",
    )
    append_event(session, task_id, "run.finished", {"status": "ok", "tokens": 42, "cost_usd": 0.1})

    summary = run_summary(session, actor, task_id)
    assert set(summary) == {"status", "total", "done", "failed", "tokens", "cost_usd"}
    assert summary["status"] == "running", "the job is still queued in this test"
    assert summary["tokens"] == 42
    assert summary["cost_usd"] == 0.1


class _NoMail:
    def send(self, address, purpose, token):
        pass


def _login(client, email):
    session_response = client.get("/api/v1/auth/session")
    assert session_response.status_code == 200, session_response.text
    csrf = session_response.json()["csrf_token"]
    response = client.post(
        "/api/v1/auth/login",
        json={"email": email, "password": PASSWORD},
        headers={"Origin": "http://localhost:3000", "X-CSRF-Token": csrf},
    )
    assert response.status_code == 200, response.text


def _activity_app(planner_db, pg_factory, tmp_path, *, enabled):
    session, actor, outsider, *_ = planner_db
    conversation = uuid4()
    _home(session, actor, conversation, "Route chat", "act-route-1")
    owner_email = session.get(User, actor.user_id).email
    outsider_email = session.get(User, outsider.user_id).email
    session.commit()
    ledger = tmp_path / "deletions.jsonl"
    ledger.write_text("")
    app = create_app(
        PlatformSettings(
            insecure_loopback_cookies=True,
            deletion_ledger_path=str(ledger),
            agent_activity_enabled=enabled,
        ),
        session_factory=pg_factory,
        email_adapter=_NoMail(),
        agent_gateway=_gateway(),
    )
    return app, conversation, owner_email, outsider_email


def test_activity_routes_are_dark_until_the_flag_is_on(planner_db, pg_factory, tmp_path):
    app, conversation, owner_email, outsider_email = _activity_app(
        planner_db, pg_factory, tmp_path, enabled=False
    )
    with TestClient(app) as client:
        _login(client, owner_email)
        listed = client.get("/api/v1/agent/activity/sessions")
        events = client.get(f"/api/v1/agent/activity/sessions/{conversation}/events")
    assert listed.status_code == 404
    assert events.status_code == 404


def test_activity_routes_serve_the_owner_and_hide_other_sessions(
    planner_db, pg_factory, tmp_path
):
    app, conversation, owner_email, outsider_email = _activity_app(
        planner_db, pg_factory, tmp_path, enabled=True
    )
    with TestClient(app) as owner, TestClient(app) as other:
        _login(owner, owner_email)
        _login(other, outsider_email)
        listed = owner.get("/api/v1/agent/activity/sessions")
        assert listed.status_code == 200, listed.text
        body = listed.json()
        assert [s["id"] for s in body["sessions"]] == [str(conversation)]
        hidden = other.get(f"/api/v1/agent/activity/sessions/{conversation}/events")
        unknown = other.get(f"/api/v1/agent/activity/sessions/{uuid4()}/events")
    assert hidden.status_code == 404
    assert unknown.status_code == 404
    assert hidden.json()["code"] == unknown.json()["code"] == "not_found"
