from fastapi.testclient import TestClient

from mytutoros.platform.app import create_app
from mytutoros.platform.config import PlatformSettings


def _app(pg_factory, tmp_path, limit):
    ledger = tmp_path / "deletions.jsonl"
    ledger.write_text("")
    settings = PlatformSettings(
        insecure_loopback_cookies=True,
        deletion_ledger_path=str(ledger),
        anonymous_sessions_per_hour=limit,
    )
    return create_app(settings, session_factory=pg_factory, email_adapter=None)


def test_anonymous_session_creation_is_limited_per_ip(pg_factory, tmp_path):
    app = _app(pg_factory, tmp_path, limit=2)
    statuses = []
    for _ in range(3):
        # A fresh client has no cookie, so each request asks the server for a new session.
        with TestClient(app) as client:
            statuses.append(client.get("/api/v1/auth/session").status_code)
    assert statuses == [200, 200, 429]


def test_requests_that_reuse_a_session_are_not_counted(pg_factory, tmp_path):
    app = _app(pg_factory, tmp_path, limit=1)
    with TestClient(app) as client:
        statuses = [client.get("/api/v1/auth/session").status_code for _ in range(5)]
    assert statuses == [200, 200, 200, 200, 200]
