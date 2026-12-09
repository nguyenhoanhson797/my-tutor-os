"""Liveness is dependency-free; readiness names every failed required seam.

Measured before the split: with Redis down, ``/api/v1/health`` still answered
``200 {"status":"ok"}`` while every Redis-dependent route answered 503, so the desktop
gate and any uptime monitor were both told the backend was fine. The fix keeps liveness
blind to dependencies by design and moves the dependency answer to ``/api/v1/ready``.
"""

import socket
import threading
import time
from types import SimpleNamespace

from fastapi.testclient import TestClient
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker

from mytutoros.platform import liveness
from mytutoros.platform.app import create_app
from mytutoros.platform.config import PlatformSettings


def _sqlite_factory():
    return sessionmaker(create_engine("sqlite://"))


class _Broken:
    """A session factory whose database refuses every connection."""

    kw = {}

    def configure(self, info):
        self.info = info

    def __call__(self):
        raise OSError("connection refused")


class _Hanging:
    """Accepts the call and never returns, like a database that stopped answering."""

    kw = {}

    def __init__(self):
        self.release = threading.Event()
        self.calls = 0

    def configure(self, info):
        self.info = info

    def __call__(self):
        self.calls += 1
        self.release.wait(10)
        raise OSError("connection refused")


class _Counting:
    """Fails, but counts how often it was asked."""

    kw = {}

    def __init__(self):
        self.calls = 0

    def configure(self, info):
        self.info = info

    def __call__(self):
        self.calls += 1
        raise OSError("connection refused")


class _FakeRedis:
    """A rate-limit client that answers, or raises text that must never reach the body."""

    def __init__(self, ok):
        self.ok = ok

    def ping(self):
        if not self.ok:
            raise ConnectionError("redis://cache:6379/0 is down for super-secret")
        return True

    def close(self):
        pass


class _FakeLimiter:
    def __init__(self, ok):
        self.redis = _FakeRedis(ok)


def _app_state(factory):
    return SimpleNamespace(state=SimpleNamespace(session_factory=factory))


def test_a_reachable_database_is_ok():
    assert liveness.database_ready(_app_state(_sqlite_factory())) == (True, "reachable")


def test_a_failing_database_is_not_ok_and_does_not_echo_its_error():
    ok, detail = liveness.database_ready(_app_state(_Broken()))
    assert ok is False
    assert detail == "unreachable"


def test_a_hanging_database_answers_within_the_deadline_and_starts_no_second_probe(monkeypatch):
    factory = _Hanging()
    app = _app_state(factory)
    monkeypatch.setattr(liveness, "CACHE_SECONDS", 0)  # every call probes; this is the deadline

    started = time.monotonic()
    ok, detail = liveness.database_ready(app)
    elapsed = time.monotonic() - started

    assert ok is False
    assert "no answer within" in detail
    assert elapsed < 1.9
    assert liveness.database_ready(app)[0] is False
    assert factory.calls == 1, "a second probe must not start while the first hangs"
    factory.release.set()


def test_one_answer_is_reused_for_the_whole_cache_window():
    factory = _Counting()
    app = _app_state(factory)

    assert liveness.database_ready(app)[0] is False
    assert liveness.database_ready(app)[0] is False

    assert factory.calls == 1


def _app(factory, tmp_path, *, rate_limiter=None, **settings_overrides):
    ledger = tmp_path / "deletion-ledger.jsonl"
    ledger.write_text("", encoding="utf-8")
    # CI exports PLATFORM_REDIS_URL for the whole backend suite. These tests describe a
    # deployment without Redis unless they name one, so the answer must not depend on the shell.
    settings_overrides.setdefault("redis_url", None)
    settings = PlatformSettings(
        insecure_loopback_cookies=True,
        deletion_ledger_path=str(ledger),
        **settings_overrides,
    )
    return create_app(
        settings,
        session_factory=factory,
        storage=object(),
        rate_limiter=rate_limiter,
    )


def test_health_is_liveness_only_and_never_touches_the_database(tmp_path):
    factory = _Counting()
    with TestClient(_app(factory, tmp_path)) as client:
        response = client.get("/api/v1/health")

    assert response.status_code == 200
    assert response.json() == {"status": "ok"}
    assert factory.calls == 0, "liveness must not depend on a database probe"


def test_ready_is_200_and_reports_only_the_required_seams_when_the_database_answers(tmp_path):
    with TestClient(_app(_sqlite_factory(), tmp_path)) as client:
        response = client.get("/api/v1/ready")

    assert response.status_code == 200
    assert response.json() == {"status": "ready", "checks": {"database": "ok"}}
    assert response.headers["cache-control"] == "no-store"


def test_ready_is_503_and_names_the_database_when_it_does_not_answer(tmp_path):
    with TestClient(_app(_Broken(), tmp_path)) as client:
        response = client.get("/api/v1/ready")

    assert response.status_code == 503
    assert response.json() == {"status": "not_ready", "checks": {"database": "failed"}}
    assert "connection refused" not in response.text
    assert response.headers["cache-control"] == "no-store"


def test_ready_is_not_ready_when_redis_is_required_and_unreachable(tmp_path):
    with TestClient(
        _app(
            _sqlite_factory(),
            tmp_path,
            rate_limiter=_FakeLimiter(ok=False),
            redis_url="redis://cache:6379/0",
        )
    ) as client:
        response = client.get("/api/v1/ready")

    assert response.status_code == 503
    assert response.json() == {
        "status": "not_ready",
        "checks": {"database": "ok", "redis": "failed"},
    }
    assert "super-secret" not in response.text


def test_ready_is_200_when_redis_is_required_and_answers(tmp_path):
    with TestClient(
        _app(
            _sqlite_factory(),
            tmp_path,
            rate_limiter=_FakeLimiter(ok=True),
            redis_url="redis://cache:6379/0",
        )
    ) as client:
        response = client.get("/api/v1/ready")

    assert response.status_code == 200
    assert response.json() == {
        "status": "ready",
        "checks": {"database": "ok", "redis": "ok"},
    }


def test_ready_answers_within_the_deadline_when_the_database_hangs(tmp_path, monkeypatch):
    factory = _Hanging()
    monkeypatch.setattr(liveness, "CACHE_SECONDS", 0)
    try:
        with TestClient(_app(factory, tmp_path)) as client:
            started = time.monotonic()
            response = client.get("/api/v1/ready")
            elapsed = time.monotonic() - started
    finally:
        factory.release.set()

    assert response.status_code == 503
    assert response.json()["checks"]["database"] == "failed"
    assert factory.calls == 1
    assert elapsed < 2.5, f"readiness took {elapsed:.1f}s with a hanging database"


def test_ready_bounds_the_redis_probe_when_the_socket_never_answers(tmp_path):
    server = socket.socket()
    server.bind(("127.0.0.1", 0))
    server.listen(1)
    held = []

    def accept():
        connection, _ = server.accept()
        held.append(connection)  # keep the connection open and silent

    threading.Thread(target=accept, daemon=True).start()
    port = server.getsockname()[1]
    try:
        with TestClient(
            _app(_sqlite_factory(), tmp_path, redis_url=f"redis://127.0.0.1:{port}/0")
        ) as client:
            started = time.monotonic()
            response = client.get("/api/v1/ready")
            elapsed = time.monotonic() - started
    finally:
        for connection in held:
            connection.close()
        server.close()

    assert response.status_code == 503
    assert response.json()["checks"]["redis"] == "failed"
    assert elapsed < 5.0, f"readiness took {elapsed:.1f}s with a silent Redis"


def test_integrations_health_keeps_its_shape_and_reports_the_database_failure(tmp_path):
    with TestClient(_app(_Broken(), tmp_path)) as client:
        response = client.get("/api/v1/health/integrations")

    assert response.status_code == 503
    checks = {item["name"]: item for item in response.json()["checks"]}
    assert checks["database"] == {
        "name": "database",
        "kind": "postgresql",
        "required": True,
        "status": "failed",
        "detail": "unreachable",
    }
