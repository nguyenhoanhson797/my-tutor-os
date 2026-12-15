"""Failed-login throttling in the /login endpoint itself (audit #103, K23).

Before this fix, POST /login called authenticate() on every attempt: bcrypt
cost was the only friction, and the opt-in security_guard rate limiter is
disabled by default. The endpoint now counts failures in-process, keyed by
(source IP, username) pair with a separate per-IP spray budget, and refuses
with 429 + Retry-After before authenticate() is called once over threshold.
There is no per-account global lock, so an attacker cannot lock a victim out
from other sources; unknown usernames are counted identically (no oracle).

Venue: ``tests/api`` is collected by the Backend api PR job. The app under
test is a plain FastAPI app with NO security_guard middleware installed, so
every arm also proves the throttle works with the guard disabled.
"""

from __future__ import annotations

from fastapi import FastAPI
import pytest
from starlette.testclient import TestClient

from mytutoros.api.routers import auth as auth_router

GOOD_PASSWORD = "correct-horse-battery"


@pytest.fixture()
def login_app(monkeypatch):
    calls: list[tuple[str, str]] = []

    def fake_authenticate(username: str, password: str):
        calls.append((username, password))
        if password == GOOD_PASSWORD:
            from mytutoros.services import auth as auth_service

            return auth_service.TokenPayload(
                username=username, role="user", user_id=f"u-{username}"
            )
        return None

    monkeypatch.setattr(auth_router, "AUTH_ENABLED", True)
    monkeypatch.setattr(auth_router, "POCKETBASE_ENABLED", False)
    monkeypatch.setattr(auth_router, "PRIVATE_LOGIN_HOSTS", frozenset())
    monkeypatch.setattr(auth_router, "authenticate", fake_authenticate)
    monkeypatch.setattr(auth_router, "create_token", lambda *_a, **_k: "token-stub")

    app = FastAPI()
    app.include_router(auth_router.router, prefix="/api/auth")
    return app, calls


def _client(app, ip: str) -> TestClient:
    return TestClient(app, client=(ip, 40000))


def _post(client: TestClient, username: str, password: str):
    return client.post("/api/auth/login", json={"username": username, "password": password})


def test_pair_failures_refuse_before_authenticate(login_app) -> None:
    app, calls = login_app
    client = _client(app, "203.0.113.10")

    for _ in range(5):
        assert _post(client, "alice", "wrong").status_code == 401
    assert len(calls) == 5

    refused = _post(client, "alice", GOOD_PASSWORD)
    assert refused.status_code == 429
    assert refused.headers.get("retry-after")
    assert len(calls) == 5, "authenticate must not be called once over threshold"


def test_other_source_is_not_locked_by_attacker_pair(login_app) -> None:
    app, _calls = login_app
    attacker = _client(app, "203.0.113.11")
    victim = _client(app, "198.51.100.9")

    for _ in range(5):
        assert _post(attacker, "alice", "wrong").status_code == 401
    assert _post(attacker, "alice", GOOD_PASSWORD).status_code == 429

    assert _post(victim, "alice", GOOD_PASSWORD).status_code == 200


def test_ip_spray_across_usernames_trips_ip_budget(login_app) -> None:
    app, calls = login_app
    client = _client(app, "203.0.113.12")

    for i in range(30):
        assert _post(client, f"user-{i}", "wrong").status_code == 401
    assert len(calls) == 30

    refused = _post(client, "someone-else", GOOD_PASSWORD)
    assert refused.status_code == 429
    assert refused.headers.get("retry-after")
    assert len(calls) == 30


def test_success_clears_pair_but_not_ip_budget(login_app) -> None:
    app, calls = login_app
    client = _client(app, "203.0.113.13")

    for _ in range(4):
        assert _post(client, "alice", "wrong").status_code == 401
    assert _post(client, "alice", GOOD_PASSWORD).status_code == 200
    # Pair reset: four more failures still reach authenticate().
    for _ in range(4):
        assert _post(client, "alice", "wrong").status_code == 401
    calls_before = len(calls)
    assert _post(client, "alice", "wrong").status_code == 401
    assert len(calls) == calls_before + 1

    # A success does not refund the per-IP spray budget: 9 failures so far on
    # this source; 21 more distinct-user failures reach the IP limit of 30.
    for i in range(21):
        assert _post(client, f"spray-{i}", "wrong").status_code == 401
    assert _post(client, "alice", GOOD_PASSWORD).status_code == 429


def test_unknown_username_is_counted_identically(login_app) -> None:
    app, calls = login_app
    client = _client(app, "203.0.113.14")

    first = _post(client, "no-such-user", "wrong")
    assert first.status_code == 401
    assert first.json()["detail"] == "Incorrect username or password"
    for _ in range(4):
        assert _post(client, "no-such-user", "wrong").status_code == 401

    refused = _post(client, "no-such-user", "wrong")
    assert refused.status_code == 429
    assert len(calls) == 5


def test_window_expiry_restores_attempts(login_app, monkeypatch) -> None:
    from mytutoros.services import login_throttle as throttle_module

    app, calls = login_app
    client = _client(app, "203.0.113.15")

    now = [1000.0]
    monkeypatch.setattr(throttle_module.login_throttle, "_clock", lambda: now[0], raising=False)
    throttle_module.login_throttle.reset()

    for _ in range(5):
        assert _post(client, "alice", "wrong").status_code == 401
    assert _post(client, "alice", GOOD_PASSWORD).status_code == 429

    now[0] += throttle_module.WINDOW_SECONDS + 1
    assert _post(client, "alice", GOOD_PASSWORD).status_code == 200
    assert calls[-1] == ("alice", GOOD_PASSWORD)


def test_throttles_without_security_guard(login_app) -> None:
    """The plain test app installs no security_guard middleware; throttling
    must live in the endpoint regardless (guard is opt-in, off by default)."""
    app, calls = login_app
    client = _client(app, "203.0.113.16")

    for _ in range(5):
        assert _post(client, "bob", "wrong").status_code == 401
    assert _post(client, "bob", "wrong").status_code == 429
    assert len(calls) == 5
