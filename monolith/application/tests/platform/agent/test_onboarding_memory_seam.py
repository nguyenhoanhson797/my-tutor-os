"""Onboarding to memory to the agent, over HTTP as the web sends it.

The route tests cover each call alone. These cover the seams between them: what onboarding
writes is what the memory page lists and what the home agent is given, and onboarding never
spends the learner's daily chat allowance.
"""

from uuid import uuid4

from fastapi.testclient import TestClient

from mytutoros.platform.agent import adapters
from mytutoros.platform.agent.policy import AgentPolicy
from tests.platform.agent.test_limits import (
    ORIGIN,
    _CountingLimiter,
    _gateway,
    _login,
    _route_app,
)

MON_WED_FRI = [0, 2, 4]
FACTS = [
    {"text": "I write TypeScript every day", "category": "profile"},
    {"text": "I want to learn how databases work", "category": "scope"},
]


def _headers(client):
    csrf = client.get("/api/v1/auth/session").json()["csrf_token"]
    return {**ORIGIN, "X-CSRF-Token": csrf}


def _home_context(session, actor, message="What next?"):
    session.expire_all()
    context, _ = adapters.AgentContextAdapter().build(
        session, actor, "home_chat", {"message": message, "conversation_id": str(uuid4())}
    )
    return context


def test_a_new_learner_onboards_and_the_agent_sees_it(planner_db, pg_factory, tmp_path):
    session, actor, *_ = planner_db
    app, email, *_ = _route_app(
        planner_db, pg_factory, tmp_path, verified=True, limiter=_CountingLimiter()
    )
    with TestClient(app) as learner:
        _login(learner, email)
        headers = _headers(learner)
        assert learner.get("/api/v1/onboarding").json() == {"state": None, "tutor_lead": None}

        for fact in FACTS:
            created = learner.post(
                "/api/v1/memory", json={**fact, "user_confirmed": True}, headers=headers
            )
            assert created.status_code == 201, created.text
        finished = learner.put(
            "/api/v1/onboarding",
            json={
                "state": "done",
                "pace": {"minutes": 30, "weekdays": MON_WED_FRI},
                "tutor_lead": "kick_off_each_lesson",
            },
            headers=headers,
        )
        assert finished.status_code == 200, finished.text
        assert learner.get("/api/v1/onboarding").json() == {
            "state": "done",
            "tutor_lead": "kick_off_each_lesson",
        }

        profile = learner.get("/api/v1/learning-profile").json()
        assert profile["preferences"]["tutor_lead"] == "kick_off_each_lesson"
        assert {item["minutes"] for item in profile["availability"]} == {30}
        assert profile["availability"]

        listed = learner.get("/api/v1/memory").json()["items"]
        assert {(item["text"], item["category"], item["source"]) for item in listed} == {
            (fact["text"], fact["category"], "user") for fact in FACTS
        }

        context = _home_context(session, actor, "write TypeScript and learn databases")
        assert {item["text"] for item in context["memory"]} == {fact["text"] for fact in FACTS}
        assert {item["source"] for item in context["memory"]} == {"user"}
        assert context["profile"]["tutor_lead"] == "kick_off_each_lesson"
        assert context["personalization"] is True

        switched = learner.put(
            "/api/v1/memory/preferences", json={"personalization": False}, headers=headers
        )
        assert switched.status_code == 200, switched.text
        context = _home_context(session, actor)
        assert context["memory"] == []
        assert context["personalization"] is False
        # The switch stops the agent from reading memory; it does not hide or delete it.
        assert len(learner.get("/api/v1/memory").json()["items"]) == len(FACTS)

        exported = learner.get("/api/v1/memory/export").json()
        assert {item["text"] for item in exported["items"]} == {fact["text"] for fact in FACTS}
        assert exported["preferences"]["personalization"] is False

        deleted = learner.delete("/api/v1/memory", headers=headers)
        assert deleted.status_code == 200, deleted.text
        assert learner.get("/api/v1/memory").json()["items"] == []
        assert learner.get("/api/v1/memory/export").json()["items"] == []


def test_onboarding_calls_do_not_count_against_the_daily_chat_cap(planner_db, pg_factory, tmp_path):
    app, email, *_ = _route_app(
        planner_db,
        pg_factory,
        tmp_path,
        verified=True,
        limiter=_CountingLimiter(),
        gateway=_gateway(policy=AgentPolicy(enabled=True)),
    )

    def start_home_chat(learner, headers, index):
        return learner.post(
            "/api/v1/agent/tasks",
            json={
                "task_type": "home_chat",
                "inputs": {"message": f"Question {index}", "conversation_id": str(uuid4())},
            },
            headers={**headers, "Idempotency-Key": f"home-{uuid4()}"},
        )

    with TestClient(app) as learner:
        _login(learner, email)
        headers = _headers(learner)
        assert (
            learner.put(
                "/api/v1/onboarding", json={"state": "skipped"}, headers=headers
            ).status_code
            == 200
        )
        for fact in FACTS:
            created = learner.post(
                "/api/v1/memory", json={**fact, "user_confirmed": True}, headers=headers
            )
            assert created.status_code == 201, created.text

        daily = AgentPolicy(enabled=True).daily_tasks
        assert daily == 20
        for index in range(daily):
            started = start_home_chat(learner, headers, index)
            assert started.status_code == 202, (index, started.text)
        refused = start_home_chat(learner, headers, daily)
    assert refused.status_code == 429
    assert refused.json()["code"] == "rate_limited"
