"""A database that is down answers 503 in seconds, not a 130 s hang and a bare 500.

Measured before this change, with PostgreSQL unreachable on the configured port and an
API started on :58200: ``GET /api/v1/courses`` answered ``500 Internal Server Error``
after 130.8 s, and 45 requests in flight made ``GET /api/v1/health`` time out after 15 s.
"""

import time

from fastapi.testclient import TestClient
import pytest
from sqlalchemy import text
from sqlalchemy.exc import OperationalError

from mytutoros.platform.app import create_app
from mytutoros.platform.config import PlatformSettings
from mytutoros.platform.database import DEFAULT_CONNECT_TIMEOUT_SECONDS, make_engine

ORIGIN = {"Origin": "http://localhost:3000"}
CLOSED_PORT_URL = "postgresql+psycopg://audit:audit@127.0.0.1:55441/audit_stability"


class _Unreachable:
    """A session factory whose database refuses every connection."""

    kw = {}

    def configure(self, info):
        self.info = info

    def __call__(self):
        raise OperationalError("SELECT 1", {}, ConnectionRefusedError("connection refused"))


def _app(factory, tmp_path):
    ledger = tmp_path / "deletion-ledger.jsonl"
    ledger.write_text("", encoding="utf-8")
    settings = PlatformSettings(insecure_loopback_cookies=True, deletion_ledger_path=str(ledger))
    return create_app(settings, session_factory=factory, storage=object())


def test_outage_is_a_retryable_503_with_a_request_id(tmp_path):
    with TestClient(_app(_Unreachable(), tmp_path)) as client:
        response = client.get("/api/v1/courses", headers=ORIGIN)

    assert response.status_code == 503
    body = response.json()
    assert body["code"] == "service_unavailable"
    assert body["message"] == "Database unavailable"
    assert response.headers["X-Request-ID"]


def test_engine_keeps_explicit_connect_args_and_adds_the_timeout(monkeypatch):
    seen = {}

    def fake_create_engine(url, **kwargs):
        seen.update(kwargs)
        return object()

    monkeypatch.setattr("mytutoros.platform.database.create_engine", fake_create_engine)
    make_engine(CLOSED_PORT_URL)
    assert seen["connect_args"] == {"connect_timeout": DEFAULT_CONNECT_TIMEOUT_SECONDS}

    # The test fixture passes its own options; they must survive the default.
    make_engine(CLOSED_PORT_URL, connect_args={"options": "-csearch_path=test_platform"})
    assert seen["connect_args"] == {
        "connect_timeout": DEFAULT_CONNECT_TIMEOUT_SECONDS,
        "options": "-csearch_path=test_platform",
    }


def test_a_connect_attempt_is_bounded():
    engine = make_engine(CLOSED_PORT_URL)
    started = time.perf_counter()
    try:
        with pytest.raises(OperationalError):
            with engine.connect() as connection:
                connection.execute(text("SELECT 1"))
    finally:
        engine.dispose()
    elapsed = time.perf_counter() - started
    assert elapsed < 20, f"one connect attempt took {elapsed:.1f}s"
