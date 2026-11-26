"""The liveness probe is bounded, cached and honest.

Before this, ``/api/v1/health`` answered ``{"status": "ok"}`` with the database down, and
``/api/v1/health/integrations`` spent 157 s on the database probe alone because it had no
timeout at all.
"""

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


def _app(factory, tmp_path):
    ledger = tmp_path / "deletion-ledger.jsonl"
    ledger.write_text("", encoding="utf-8")
    settings = PlatformSettings(insecure_loopback_cookies=True, deletion_ledger_path=str(ledger))
    return create_app(settings, session_factory=factory, storage=object())


def test_health_is_200_and_one_key_when_the_database_answers(tmp_path):
    with TestClient(_app(_sqlite_factory(), tmp_path)) as client:
        response = client.get("/api/v1/health")

    assert response.status_code == 200
    assert response.json() == {"status": "ok"}


def test_health_is_503_and_uncached_when_the_database_does_not_answer(tmp_path):
    with TestClient(_app(_Broken(), tmp_path)) as client:
        response = client.get("/api/v1/health")

    assert response.status_code == 503
    assert response.json() == {"status": "unavailable"}
    assert response.headers["cache-control"] == "no-store"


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
