"""Task 3.4: cost and rate limits. Brief: briefs/task-3.4-brief.md.

Daily caps are a rolling 24-hour window per user over AgentTask.usage.
"""

import asyncio
from datetime import timedelta
import json
import re
import threading
from types import SimpleNamespace
from uuid import uuid4

from fastapi.testclient import TestClient
import pytest
from sqlalchemy import delete, func, select, update

from mytutoros.platform.agent import tasks
from mytutoros.platform.agent.gateway import SDKGateway, restricted_capability
from mytutoros.platform.agent.models import AgentModelSettings, AgentPolicySettings, AgentTask
from mytutoros.platform.agent.policy import AgentPolicy
from mytutoros.platform.agent.router import register
from mytutoros.platform.app import create_app
from mytutoros.platform.config import PlatformSettings
from mytutoros.platform.errors import PlatformError
from mytutoros.platform.identity.models import User, utcnow
from mytutoros.platform.jobs.models import Job
from mytutoros.platform.ratelimit import RateDecision

DAY_SECONDS = 86400
HOUR_SECONDS = 3600
PRICES = {"PLATFORM_LLM_PRICE_IN_PER_MTOK": "2.0", "PLATFORM_LLM_PRICE_OUT_PER_MTOK": "8.0"}
ORIGIN = {"Origin": "http://localhost:3000"}
LEARNER_PASSWORD = "Strong-password-482!"


async def _healthy_probe():
    return True


READY_SELECTION = {"profile_id": "offline-test", "model_id": "offline-test"}


def _gateway(model_selection=READY_SELECTION, policy=None):
    return SDKGateway(
        policy or AgentPolicy(enabled=True),
        complete=lambda: None,
        model_selection=model_selection,
        turn_host_factory=lambda registry, store: pytest.fail("No turn host in limit tests"),
        probe=_healthy_probe,
        spawn=lambda refresh: refresh(),
    )


def _setup_tutor(db):
    session, actor, _, enrollment, lesson, *_ = db
    AgentTask.__table__.create(session.connection())
    register(session.info["platform_registry"])
    return session, actor, enrollment, lesson


def _start(session, actor, enrollment, lesson, key, gateway=None):
    return tasks.start_task(
        session,
        actor,
        "tutor",
        {"prompt": "Help", "enrollment_id": str(enrollment), "lesson_id": str(lesson)},
        key,
        gateway or _gateway(),
    )


def _task_count(session):
    return session.scalar(select(func.count()).select_from(AgentTask))


def test_usage_cost_uses_model_price(monkeypatch):
    for name, value in PRICES.items():
        monkeypatch.setenv(name, value)

    async def fixture(prompt, system):
        return json.dumps({"text": "A grounded explanation"})

    events = []

    async def emit(event):
        events.append(event)

    context = SimpleNamespace(
        enabled_tools=[],
        knowledge_bases=[],
        attachments=[],
        runtime=SimpleNamespace(answer_by=None),
        user_message=json.dumps(
            {
                "task_type": "tutor",
                "context": {"lesson": {"title": "Authorized"}},
                "prompt": "Explain",
            }
        ),
    )
    capability = restricted_capability(fixture, AgentPolicy(enabled=True))
    asyncio.run(capability.run(context, SimpleNamespace(emit=emit)))
    summary = events[0].metadata["cost_summary"]
    expected = (summary["prompt_tokens"] * 2.0 + summary["completion_tokens"] * 8.0) / 1_000_000
    assert expected > 0
    assert summary["total_cost_usd"] == pytest.approx(expected)


def test_daily_cost_cap_returns_429(planner_db, monkeypatch):
    for name, value in PRICES.items():
        monkeypatch.setenv(name, value)
    monkeypatch.setenv("PLATFORM_AGENT_DAILY_USD", "0.50")
    session, actor, enrollment, lesson = _setup_tutor(planner_db)
    _start(session, actor, enrollment, lesson, "first")
    session.execute(update(AgentTask).values(usage={"total_cost_usd": 0.60, "total_tokens": 1000}))
    with pytest.raises(PlatformError) as refused:
        _start(session, actor, enrollment, lesson, "second")
    assert refused.value.code == "rate_limited"
    assert 0 < refused.value.details["retry_after_seconds"] <= DAY_SECONDS
    assert _task_count(session) == 1


def test_a_usd_cap_refuses_a_start_when_no_price_is_configured(planner_db, monkeypatch):
    # QA's rule, now the team's decision: a fallback price can undercount a real bill, so a USD cap
    # is not allowed to run on one. The start is refused before a task row or job exists.
    for name in PRICES:
        monkeypatch.delenv(name, raising=False)
    monkeypatch.setenv("PLATFORM_AGENT_DAILY_USD", "0.50")
    session, actor, enrollment, lesson = _setup_tutor(planner_db)
    with pytest.raises(PlatformError) as refused:
        _start(session, actor, enrollment, lesson, "first")
    assert refused.value.code == "provider_unavailable"
    assert refused.value.details["reason"] == "unknown_price"
    assert refused.value.details["action"] == "set_model_price"
    assert _task_count(session) == 0


def test_daily_token_cap_returns_429(planner_db, monkeypatch):
    for name, value in PRICES.items():
        monkeypatch.setenv(name, value)
    monkeypatch.setenv("PLATFORM_AGENT_DAILY_TOKENS", "400000")
    session, actor, enrollment, lesson = _setup_tutor(planner_db)
    _start(session, actor, enrollment, lesson, "first")
    session.execute(update(AgentTask).values(usage={"total_cost_usd": 0.0, "total_tokens": 400000}))
    with pytest.raises(PlatformError) as refused:
        _start(session, actor, enrollment, lesson, "second")
    assert refused.value.code == "rate_limited"
    assert 0 < refused.value.details["retry_after_seconds"] <= DAY_SECONDS
    assert _task_count(session) == 1


def test_verified_user_available_without_grant():
    gateway = _gateway(model_selection=None)
    assert gateway.status()["available"] is True


class _NoMail:
    def send(self, address, purpose, token):
        pass


class _CountingLimiter:
    """In-memory stand-in for the Redis RateLimiter, with the same methods the app calls."""

    def __init__(self):
        self.hits = {}
        self.failures = {}
        self.locks = {}

    def hit(self, key, limit, window_seconds):
        self.hits[key] = self.hits.get(key, 0) + 1
        if self.hits[key] <= limit:
            return RateDecision(allowed=True)
        return RateDecision(allowed=False, retry_after=window_seconds)

    def count_failure(self, name, window_seconds):
        self.failures[name] = self.failures.get(name, 0) + 1
        return self.failures[name]

    def lock_remaining(self, name):
        return self.locks.get(name, 0)

    def start_lock(self, name, seconds):
        self.locks[name] = seconds

    def clear(self, *names):
        for name in names:
            self.failures.pop(name, None)
            self.locks.pop(name, None)


def _route_app(planner_db, pg_factory, tmp_path, *, verified, limiter, gateway=None):
    session, actor, _, enrollment, lesson, *_ = planner_db
    AgentTask.__table__.create(session.connection())
    if verified:
        session.execute(update(User).where(User.id == actor.user_id).values(email_verified=True))
    email = session.get(User, actor.user_id).email
    # The app runs in its own sessions, so the fixture's rows must be committed first.
    session.commit()
    ledger = tmp_path / "deletions.jsonl"
    ledger.write_text("")
    app = create_app(
        PlatformSettings(
            insecure_loopback_cookies=True, deletion_ledger_path=str(ledger), redis_url=None
        ),
        session_factory=pg_factory,
        email_adapter=_NoMail(),
        rate_limiter=limiter,
        # The existing 20-a-day task count would refuse before the 31st request, so raise it
        # here; the 30-an-hour limit is then the rule under test.
        agent_gateway=gateway or _gateway(policy=AgentPolicy(enabled=True, daily_tasks=100)),
    )
    return app, email, enrollment, lesson


def _login(client, email):
    csrf = client.get("/api/v1/auth/session").json()["csrf_token"]
    response = client.post(
        "/api/v1/auth/login",
        json={"email": email, "password": LEARNER_PASSWORD},
        headers={**ORIGIN, "X-CSRF-Token": csrf},
    )
    assert response.status_code == 200, response.text


def _post_start(client, enrollment, lesson, key):
    csrf = client.get("/api/v1/auth/session").json()["csrf_token"]
    return client.post(
        "/api/v1/agent/tasks",
        json={
            "task_type": "tutor",
            "inputs": {
                "prompt": "Help",
                "enrollment_id": str(enrollment),
                "lesson_id": str(lesson),
            },
        },
        headers={**ORIGIN, "X-CSRF-Token": csrf, "Idempotency-Key": key},
    )


def test_task_rate_limit(planner_db, pg_factory, tmp_path):
    app, email, enrollment, lesson = _route_app(
        planner_db, pg_factory, tmp_path, verified=True, limiter=_CountingLimiter()
    )
    with TestClient(app) as learner:
        _login(learner, email)
        for index in range(30):
            response = _post_start(learner, enrollment, lesson, f"task-{uuid4()}-{index}")
            assert response.status_code == 202, response.text
        refused = _post_start(learner, enrollment, lesson, f"task-{uuid4()}-30")
    assert refused.status_code == 429
    assert refused.json()["code"] == "rate_limited"
    assert 0 < refused.json()["details"]["retry_after_seconds"] <= HOUR_SECONDS


def test_task_rate_limit_fails_closed_when_store_is_down(planner_db, pg_factory, tmp_path):
    limiter = _CountingLimiter()
    app, email, enrollment, lesson = _route_app(
        planner_db, pg_factory, tmp_path, verified=True, limiter=limiter
    )
    with TestClient(app) as learner:
        _login(learner, email)
        # Only the task route's limiter call fails here; sign-in has already completed.
        limiter.hit = lambda key, limit, window_seconds: RateDecision(
            allowed=False, retry_after=window_seconds, unavailable=True
        )
        response = _post_start(learner, enrollment, lesson, f"down-{uuid4()}")
    assert response.status_code == 503
    assert response.json()["code"] == "service_unavailable"


def test_unverified_user_refused(planner_db, pg_factory, tmp_path):
    app, email, enrollment, lesson = _route_app(
        planner_db, pg_factory, tmp_path, verified=False, limiter=_CountingLimiter()
    )
    with TestClient(app) as learner:
        _login(learner, email)
        start = _post_start(learner, enrollment, lesson, f"unverified-{uuid4()}")
        status = learner.get("/api/v1/agent/status")
    assert start.status_code == 403
    assert start.json()["code"] == "email_not_verified"
    assert status.status_code == 403
    assert status.json()["code"] == "email_not_verified"


def test_task_start_without_a_rate_limit_store_is_refused_503(planner_db, pg_factory, tmp_path):
    app, email, enrollment, lesson = _route_app(
        planner_db, pg_factory, tmp_path, verified=True, limiter=_CountingLimiter()
    )
    with TestClient(app) as learner:
        _login(learner, email)
        # Sign-in needs the limiter, so the store goes away only after it.
        app.state.rate_limiter = None
        response = _post_start(learner, enrollment, lesson, f"no-store-{uuid4()}")
    assert response.status_code == 503
    assert response.json()["code"] == "service_unavailable"
    assert response.json()["details"]["reason"] == "rate_limit_store_missing"


def test_task_start_refused_when_agent_is_disabled_even_without_a_rate_store(
    planner_db, pg_factory, tmp_path, monkeypatch
):
    # Production wiring: the gateway reads PLATFORM_AGENT_ENABLED. Disabled must refuse first,
    # before the rate limit and before any task row is created.
    monkeypatch.delenv("PLATFORM_AGENT_ENABLED", raising=False)
    monkeypatch.setenv("PLATFORM_LLM_BASE_URL", "https://provider.example.test/v1")
    monkeypatch.setenv("PLATFORM_LLM_MODEL", "offline-test")
    monkeypatch.setenv("PLATFORM_LLM_API_KEY", "offline-fixture-not-a-real-key")
    gateway = SDKGateway.from_environment()
    app, email, enrollment, lesson = _route_app(
        planner_db, pg_factory, tmp_path, verified=True, limiter=_CountingLimiter(), gateway=gateway
    )
    with TestClient(app) as learner:
        _login(learner, email)
        app.state.rate_limiter = None
        response = _post_start(learner, enrollment, lesson, f"disabled-{uuid4()}")
    session = planner_db[0]
    # The disabled refusal is the existing provider_unavailable contract (policy.require_available).
    assert response.status_code == 503, response.text
    assert response.json()["code"] == "provider_unavailable"
    assert _task_count(session) == 0


def test_request_fields_cannot_choose_a_model(planner_db, pg_factory, tmp_path):
    app, email, enrollment, lesson = _route_app(
        planner_db, pg_factory, tmp_path, verified=True, limiter=_CountingLimiter()
    )
    base_inputs = {"prompt": "Help", "enrollment_id": str(enrollment), "lesson_id": str(lesson)}
    with TestClient(app) as learner:
        _login(learner, email)
        csrf = learner.get("/api/v1/auth/session").json()["csrf_token"]
        headers = {**ORIGIN, "X-CSRF-Token": csrf}
        in_inputs = learner.post(
            "/api/v1/agent/tasks",
            json={"task_type": "tutor", "inputs": {**base_inputs, "model": "other-model"}},
            headers={**headers, "Idempotency-Key": f"model-{uuid4()}"},
        )
        top_level = learner.post(
            "/api/v1/agent/tasks",
            json={
                "task_type": "tutor",
                "inputs": base_inputs,
                "llm_selection": {"profile_id": "other", "model_id": "other-model"},
            },
            headers={**headers, "Idempotency-Key": f"selection-{uuid4()}"},
        )
    assert in_inputs.status_code == 422
    assert top_level.status_code == 422


def _start_in_own_session(factory, registry, actor, enrollment, lesson, key, barrier, outcomes):
    session = factory()
    session.info["platform_registry"] = registry
    try:
        barrier.wait()
        _start(session, actor, enrollment, lesson, key)
        session.commit()
        outcomes.append(("ok", None))
    except PlatformError as error:
        session.rollback()
        outcomes.append(("refused", error.code))
    finally:
        session.close()


def test_two_concurrent_starts_for_the_last_slot_only_one_passes(
    planner_db, pg_factory, monkeypatch
):
    monkeypatch.setenv("PLATFORM_AGENT_DAILY_TOKENS", "400000")
    for name, value in PRICES.items():
        monkeypatch.setenv(name, value)
    session, actor, enrollment, lesson = _setup_tutor(planner_db)
    _start(session, actor, enrollment, lesson, "first")
    # One slot left: 390000 of the 400000 daily tokens are used. A start reserves the
    # per-task token cap (10000) while it is queued or running.
    session.execute(update(AgentTask).values(usage={"total_cost_usd": 0.0, "total_tokens": 390000}))
    session.commit()
    registry = session.info["platform_registry"]
    barrier = threading.Barrier(2)
    outcomes = []
    threads = [
        threading.Thread(
            target=_start_in_own_session,
            args=(pg_factory, registry, actor, enrollment, lesson, key, barrier, outcomes),
        )
        for key in ("race-a", "race-b")
    ]
    for thread in threads:
        thread.start()
    for thread in threads:
        thread.join(timeout=60)
    assert sorted(outcomes) == [("ok", None), ("refused", "rate_limited")]
    assert _task_count(session) == 2


def test_usage_is_priced_at_the_fallback_rate_when_prices_are_unset(monkeypatch):
    # The fallback is an estimate for an uncapped deployment; it is flagged so no report mistakes
    # it for a priced turn, and a capped deployment refuses instead (test above).
    from mytutoros.platform.agent.gateway import platform_priced
    from mytutoros.platform.config import (
        DEFAULT_LLM_PRICE_IN_PER_MTOK,
        DEFAULT_LLM_PRICE_OUT_PER_MTOK,
    )

    for name in PRICES:
        monkeypatch.delenv(name, raising=False)
    priced = platform_priced({"prompt_tokens": 1_000_000, "completion_tokens": 1_000_000})
    expected = DEFAULT_LLM_PRICE_IN_PER_MTOK + DEFAULT_LLM_PRICE_OUT_PER_MTOK
    assert priced["total_cost_usd"] == pytest.approx(expected)
    assert priced["total_cost_usd"] > 0
    assert priced["price_source"] == "fallback"


def test_usage_is_priced_from_the_configured_rate(monkeypatch):
    from mytutoros.platform.agent.gateway import platform_priced

    for name, value in PRICES.items():
        monkeypatch.setenv(name, value)
    priced = platform_priced({"prompt_tokens": 1_000_000, "completion_tokens": 0})
    assert priced["total_cost_usd"] == pytest.approx(2.0)
    assert priced["price_source"] == "configured"


def test_global_daily_ceiling_refuses_a_start(planner_db, monkeypatch):
    # The product-wide ceiling is summed over every tenant, so a start is refused even though
    # this user is far below their own caps.
    for name, value in PRICES.items():
        monkeypatch.setenv(name, value)
    monkeypatch.setenv("PLATFORM_AGENT_DAILY_USD", "100.00")
    monkeypatch.setenv("PLATFORM_AGENT_GLOBAL_DAILY_USD", "0.05")
    monkeypatch.setenv("PLATFORM_AGENT_GLOBAL_MONTHLY_USD", "100.00")
    session, actor, enrollment, lesson = _setup_tutor(planner_db)
    _start(session, actor, enrollment, lesson, "first")
    session.execute(update(AgentTask).values(usage={"total_cost_usd": 0.06, "total_tokens": 1000}))
    with pytest.raises(PlatformError) as refused:
        _start(session, actor, enrollment, lesson, "second")
    assert refused.value.code == "rate_limited"
    assert refused.value.details["scope"] == "global_daily"
    assert _task_count(session) == 1


def test_global_monthly_ceiling_counts_spend_from_earlier_days(planner_db, monkeypatch):
    # The monthly window is the UTC calendar month, so spend from earlier days counts even
    # though it has left the rolling 24-hour window and the per-user daily caps.
    for name, value in PRICES.items():
        monkeypatch.setenv(name, value)
    monkeypatch.setenv("PLATFORM_AGENT_DAILY_USD", "100.00")
    monkeypatch.setenv("PLATFORM_AGENT_GLOBAL_DAILY_USD", "100.00")
    # Above one run's reservation ($0.10) so the first start passes, below the spend the test
    # then attributes to three days ago.
    monkeypatch.setenv("PLATFORM_AGENT_GLOBAL_MONTHLY_USD", "0.50")
    session, actor, enrollment, lesson = _setup_tutor(planner_db)
    _start(session, actor, enrollment, lesson, "first")
    session.execute(
        update(AgentTask).values(
            usage={"total_cost_usd": 0.60, "total_tokens": 1000},
            created_at=utcnow() - timedelta(days=3),
        )
    )
    session.commit()
    with pytest.raises(PlatformError) as refused:
        _start(session, actor, enrollment, lesson, "second")
    assert refused.value.code == "rate_limited"
    assert refused.value.details["scope"] == "global_monthly"
    assert _task_count(session) == 1


def _is_agent_path(path):
    """True for the agent surface: the agent routes, the proposal routes and the course list."""
    parts = [part for part in path.split("/") if part]
    if len(parts) < 3:
        return False
    if parts[2] in {"agent", "proposals"}:
        return True
    return parts[2] == "courses" and parts[-1] == "proposals"


def test_agent_disabled_closes_every_agent_route(planner_db, pg_factory, tmp_path, monkeypatch):
    # The launch guarantee: with PLATFORM_AGENT_ENABLED false, no agent route serves a request
    # and none reaches the provider. This sweeps the app's own route table, so a route added
    # later without the guard fails here. Only `status` stays open, and it says the agent is off.
    monkeypatch.delenv("PLATFORM_AGENT_ENABLED", raising=False)
    monkeypatch.setenv("PLATFORM_LLM_BASE_URL", "https://provider.example.test/v1")
    monkeypatch.setenv("PLATFORM_LLM_MODEL", "offline-test")
    monkeypatch.setenv("PLATFORM_LLM_API_KEY", "offline-fixture-not-a-real-key")

    provider_calls = []

    def _refuse(*args, **kwargs):
        provider_calls.append(1)
        raise AssertionError("the provider was reached while the agent is disabled")

    monkeypatch.setattr(
        "mytutoros.platform.agent.gateway.make_completion",
        lambda settings, transport=None: _refuse,
    )
    app, email, enrollment, lesson = _route_app(
        planner_db,
        pg_factory,
        tmp_path,
        verified=True,
        limiter=_CountingLimiter(),
        gateway=SDKGateway.from_environment(),
    )
    params = {
        "task_id": uuid4(),
        "course_id": uuid4(),
        "proposal_id": uuid4(),
        "conversation_id": uuid4(),
        "goal_id": uuid4(),
        "enrollment_id": enrollment,
        "lesson_id": lesson,
    }

    def _concrete(path):
        return re.sub(r"{([^}]+)}", lambda match: str(params.get(match.group(1), uuid4())), path)

    # The app's own route table, so a route added later that starts work without the guard is
    # at least exercised here, and nothing may reach the provider while the agent is off.
    agent_routes = {
        path: [method.upper() for method in operations]
        for path, operations in app.openapi()["paths"].items()
        if _is_agent_path(path)
    }
    assert {"/api/v1/agent/status", "/api/v1/agent/tasks"} <= set(agent_routes)
    statuses = {}
    with TestClient(app) as learner:
        _login(learner, email)
        csrf = learner.get("/api/v1/auth/session").json()["csrf_token"]
        for path, methods in agent_routes.items():
            for method in methods:
                response = learner.request(
                    method,
                    _concrete(path),
                    headers={**ORIGIN, "X-CSRF-Token": csrf, "Idempotency-Key": f"off-{uuid4()}"},
                    # A valid body, so the refusal is judged after validation rather than by the
                    # validator: the off check deliberately sits inside the handler so auth answers
                    # first, and an empty body would 422 before it ran.
                    json={
                        "task_type": "tutor",
                        "inputs": {"prompt": "hello"},
                    }
                    if (method, path) == ("POST", "/api/v1/agent/tasks")
                    else ({} if method in {"POST", "PUT", "PATCH"} else None),
                )
                # 204 carries no body (the settings key DELETE), so parse only when there is one.
                body = response.json() if response.content else {}
                statuses[(method, path)] = (response.status_code, body.get("code"))
    assert provider_calls == []
    assert _task_count(planner_db[0]) == 0
    # Starting work is refused, and the status route still explains the absence.
    assert statuses[("POST", "/api/v1/agent/tasks")] == (503, "provider_unavailable")
    assert statuses[("GET", "/api/v1/agent/status")][0] == 200
    # Reads serve stored rows and never a provider: a 2xx there is allowed, but no other route
    # may answer 202 (a task was created) and none may reach the provider.
    for (method, path), (status, _) in statuses.items():
        assert status != 202, (method, path, status)


def _own_key(session, actor):
    """A stored member key. Starting a run reads which layer pays; it never opens the secret."""
    from mytutoros.platform.agent.models import ProviderProfile

    ProviderProfile.__table__.create(session.connection(), checkfirst=True)
    AgentModelSettings.__table__.create(session.connection(), checkfirst=True)
    session.add(
        AgentModelSettings(
            tenant_id=actor.tenant_id,
            user_id=actor.user_id,
            scope="user",
            provider="openai",
            model="gpt-4o-mini",
            key_ciphertext="v1.sealed",
            key_last4="abcd",
        )
    )
    session.flush()


def _usage(session, **fields):
    session.execute(update(AgentTask).values(usage={"total_tokens": 1000, **fields}))
    session.flush()


def test_byok_spend_is_exempt_from_the_usd_ceilings(planner_db, monkeypatch):
    # Contract 04: BYOK usage is metered but never counts against the platform USD ceilings.
    for name, value in PRICES.items():
        monkeypatch.setenv(name, value)
    monkeypatch.setenv("PLATFORM_AGENT_DAILY_USD", "0.50")
    monkeypatch.setenv("PLATFORM_AGENT_GLOBAL_DAILY_USD", "0.50")
    monkeypatch.setenv("PLATFORM_AGENT_GLOBAL_MONTHLY_USD", "0.50")
    session, actor, enrollment, lesson = _setup_tutor(planner_db)
    _own_key(session, actor)
    _start(session, actor, enrollment, lesson, "first")
    _usage(session, total_cost_usd=5.00, billing="byok")
    _start(session, actor, enrollment, lesson, "second")
    assert _task_count(session) == 2


def test_platform_spend_still_counts_against_the_usd_ceilings(planner_db, monkeypatch):
    for name, value in PRICES.items():
        monkeypatch.setenv(name, value)
    monkeypatch.setenv("PLATFORM_AGENT_DAILY_USD", "0.50")
    session, actor, enrollment, lesson = _setup_tutor(planner_db)
    _start(session, actor, enrollment, lesson, "first")
    _usage(session, total_cost_usd=5.00, billing="platform")
    with pytest.raises(PlatformError) as refused:
        _start(session, actor, enrollment, lesson, "second")
    assert refused.value.code == "rate_limited"


def test_byok_tokens_count_against_the_token_cap_but_not_usd(planner_db, monkeypatch):
    # Contract 04: a BYOK turn is metered in tokens against the token caps, never in platform USD.
    for name, value in PRICES.items():
        monkeypatch.setenv(name, value)
    monkeypatch.setenv("PLATFORM_AGENT_DAILY_TOKENS", "500")
    session, actor, enrollment, lesson = _setup_tutor(planner_db)
    _own_key(session, actor)
    _start(session, actor, enrollment, lesson, "first")
    _usage(session, total_cost_usd=0.0, billing="byok")
    with pytest.raises(PlatformError) as refused:
        _start(session, actor, enrollment, lesson, "second")
    assert refused.value.code == "rate_limited"
    assert refused.value.details["field"] == "daily_tokens"
    assert _task_count(session) == 1


def test_a_members_own_daily_allowance_does_not_raise_a_platform_key_run(planner_db):
    """The rail: the user layer is BYOK-only, so a saved 200 cannot lift a platform quota."""
    session, actor, enrollment, lesson = _setup_tutor(planner_db)
    AgentPolicySettings.__table__.create(session.connection(), checkfirst=True)
    session.add(
        AgentPolicySettings(
            tenant_id=actor.tenant_id,
            user_id=actor.user_id,
            scope="user",
            limits={"daily_tasks": 200},
        )
    )
    session.flush()
    gateway = _gateway(policy=AgentPolicy(enabled=True, daily_tasks=3))
    for index in range(3):
        _start(session, actor, enrollment, lesson, f"run-{index}", gateway)
    with pytest.raises(PlatformError) as refused:
        _start(session, actor, enrollment, lesson, "one-too-many", gateway)
    assert refused.value.code == "rate_limited"
    assert refused.value.details["scope"] == "daily_tasks"
    # The deployment's 3 applied, not the member's saved 200.
    assert refused.value.details["limit"] == 3
    assert _task_count(session) == 3


def test_a_byok_task_over_the_per_task_token_cap_completes_but_a_platform_task_fails():
    policy = AgentPolicy(enabled=True)
    usage = {"total_tokens": 50_000, "total_cost_usd": 9.0}
    policy.check_usage(usage, own_key=True)
    with pytest.raises(PlatformError) as refused:
        policy.check_usage(usage)
    assert refused.value.code == "rate_limited"
    # A BYOK record must still be well formed.
    with pytest.raises(PlatformError) as malformed:
        policy.check_usage({"total_tokens": -1, "total_cost_usd": 0}, own_key=True)
    assert malformed.value.code == "validation_error"


def _start_capped(session, actor, enrollment, lesson, key, daily_tasks):
    return tasks.start_task(
        session,
        actor,
        "tutor",
        {"prompt": "Help", "enrollment_id": str(enrollment), "lesson_id": str(lesson)},
        key,
        _gateway(policy=AgentPolicy(enabled=True, daily_tasks=daily_tasks)),
    )


def test_twenty_five_byok_tasks_in_a_day_all_start(planner_db, monkeypatch):
    # The default platform cap is 20 tasks a day; a BYOK member passes it, with the USD ceilings low.
    # The token cap is left unset: contract 04 counts BYOK tokens against it, so it is not used here.
    monkeypatch.setenv("PLATFORM_AGENT_DAILY_USD", "0.01")
    monkeypatch.setenv("PLATFORM_AGENT_GLOBAL_DAILY_USD", "0.01")
    monkeypatch.setenv("PLATFORM_AGENT_GLOBAL_MONTHLY_USD", "0.01")
    session, actor, enrollment, lesson = _setup_tutor(planner_db)
    _own_key(session, actor)
    for index in range(25):
        _start(session, actor, enrollment, lesson, f"byok-{index}")
        _usage(session, total_cost_usd=1.0, total_tokens=0, billing="byok")
    assert _task_count(session) == 25


def test_a_platform_key_user_is_still_refused_at_the_daily_task_cap(planner_db):
    session, actor, enrollment, lesson = _setup_tutor(planner_db)
    _start_capped(session, actor, enrollment, lesson, "first", 2)
    _start_capped(session, actor, enrollment, lesson, "second", 2)
    with pytest.raises(PlatformError) as refused:
        _start_capped(session, actor, enrollment, lesson, "third", 2)
    assert refused.value.code == "rate_limited"
    assert _task_count(session) == 2


def test_byok_tasks_are_not_counted_into_the_platform_sums(planner_db, monkeypatch):
    # The member ran on their own key all day, then removed it. Those turns were not the
    # platform's: not a task slot and not platform dollars (contract 04 keeps their tokens metered).
    monkeypatch.setenv("PLATFORM_AGENT_DAILY_USD", "0.50")
    session, actor, enrollment, lesson = _setup_tutor(planner_db)
    _own_key(session, actor)
    _start_capped(session, actor, enrollment, lesson, "first", 1)
    _start_capped(session, actor, enrollment, lesson, "second", 1)
    _usage(session, total_cost_usd=5.0, total_tokens=0, billing="byok")
    session.execute(delete(AgentModelSettings))
    session.flush()
    _start_capped(session, actor, enrollment, lesson, "on-platform", 1)
    assert _task_count(session) == 3


def _fail_jobs(session, code):
    session.execute(update(Job).values(state="failed", error_code=code))
    session.flush()


@pytest.mark.parametrize("code", ["provider_unavailable", "provider_rejected_request"])
def test_a_task_that_failed_on_the_provider_does_not_use_a_daily_slot(planner_db, code):
    session, actor, enrollment, lesson = _setup_tutor(planner_db)
    _start_capped(session, actor, enrollment, lesson, "first", 1)
    _fail_jobs(session, code)
    _start_capped(session, actor, enrollment, lesson, "second", 1)
    assert _task_count(session) == 2


def test_other_failures_still_use_a_daily_slot(planner_db):
    session, actor, enrollment, lesson = _setup_tutor(planner_db)
    _start_capped(session, actor, enrollment, lesson, "first", 1)
    _fail_jobs(session, "worker_failed")
    with pytest.raises(PlatformError) as refused:
        _start_capped(session, actor, enrollment, lesson, "second", 1)
    assert refused.value.code == "rate_limited"


def test_a_byok_start_does_not_need_the_platform_price(planner_db, monkeypatch):
    # A BYOK-only workspace sets no PLATFORM_LLM_PRICE_*; a USD cap must not strand it.
    for name in PRICES:
        monkeypatch.delenv(name, raising=False)
    monkeypatch.setenv("PLATFORM_AGENT_DAILY_USD", "0.50")
    session, actor, enrollment, lesson = _setup_tutor(planner_db)
    _own_key(session, actor)
    _start(session, actor, enrollment, lesson, "first")
    assert _task_count(session) == 1
