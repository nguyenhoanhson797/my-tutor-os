"""Rate limits key on the real client, read from X-Forwarded-For only behind the trusted proxy."""

from uuid import uuid4

from fastapi.testclient import TestClient

from mytutoros.platform.app import create_app
from mytutoros.platform.config import PlatformSettings

# TestClient connects from the address "testclient".
TEST_PEER = "testclient"


def _app(pg_factory, tmp_path, trusted_proxy):
    ledger = tmp_path / "deletions.jsonl"
    ledger.write_text("")
    settings = PlatformSettings(
        insecure_loopback_cookies=True,
        deletion_ledger_path=str(ledger),
        anonymous_sessions_per_hour=2,
        trusted_proxy=trusted_proxy,
    )
    return create_app(settings, session_factory=pg_factory, email_adapter=None)


def _anonymous_status(client, forwarded_for):
    headers = {"X-Forwarded-For": forwarded_for} if forwarded_for else {}
    with TestClient(client.app) as fresh:
        return fresh.get("/api/v1/auth/session", headers=headers).status_code


def test_trusted_proxy_forwarded_clients_are_limited_individually(pg_factory, tmp_path):
    app = _app(pg_factory, tmp_path, trusted_proxy=TEST_PEER)
    client = TestClient(app)
    # Each forwarded client has its own bucket, so none of them reaches the limit of two.
    distinct = [f"203.0.113.{uuid4().int % 250 + 1}-{n}" for n in range(3)]
    assert [_anonymous_status(client, ip) for ip in distinct] == [200, 200, 200]
    # The same forwarded client is limited, even though the proxy address is the same.
    same = "198.51.100." + uuid4().hex[:8]
    assert [_anonymous_status(client, same) for _ in range(3)] == [200, 200, 429]


def test_forwarded_header_from_an_untrusted_peer_is_ignored(pg_factory, tmp_path):
    app = _app(pg_factory, tmp_path, trusted_proxy="10.0.0.2")
    client = TestClient(app)
    # The peer is "testclient", not the trusted proxy, so every request counts as one client.
    spoofed = [f"192.0.2.{n}-{uuid4().hex[:6]}" for n in range(3)]
    assert [_anonymous_status(client, ip) for ip in spoofed] == [200, 200, 429]
