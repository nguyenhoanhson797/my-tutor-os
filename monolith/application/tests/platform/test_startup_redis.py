"""Startup strictness for the rate-limit store.

The free and scale profiles already refuse to start when PLATFORM_REDIS_URL is
missing (the profile report checks that). These tests cover the other half: a Redis
URL that is set but does not answer PING must fail the boot, otherwise the container
comes up looking healthy while every rate-limited route answers 503.
"""

import pytest
import redis

from mytutoros.platform.app import create_app
from mytutoros.platform.config import ConfigError, PlatformSettings
from mytutoros.platform.ratelimit import RateLimiter

PUBLIC = "https://tutor.example.invalid"


class _Answering:
    def __init__(self):
        self.calls = 0

    def ping(self):
        self.calls += 1
        return True


class _Unreachable:
    def ping(self):
        raise redis.ConnectionError("connection refused")


class _Session:
    def __call__(self, *args, **kwargs):
        raise AssertionError("no database access expected in this test")

    def configure(self, **kwargs):
        pass

    def close(self):
        pass


class _Storage:
    pass


class _Mail:
    pass


def _settings(tmp_path, profile):
    ledger = tmp_path / "deletions.jsonl"
    ledger.write_text("")
    staged = tmp_path / "staged.jsonl"
    staged.write_text("")
    return PlatformSettings(
        profile=profile,
        # Deployed profiles refuse the public CI literal in the job env; the
        # assertions here stay about the Redis PING gate.
        signing_key="test-signing-key",
        redis_url="redis://127.0.0.1:6379/0",
        deletion_ledger_path=str(ledger),
        staged_objects_path=str(staged),
        signup_challenge="off",
        public_base_url=PUBLIC,
        frontend_origins=(PUBLIC,),
        # CI exports PLATFORM_INSECURE_LOOPBACK_COOKIES=true for the loopback suites;
        # this settings object is public-HTTPS, so it must not inherit that.
        insecure_loopback_cookies=False,
        google_client_id="client-id",
        google_client_secret="client-secret",
    )


def _build(tmp_path, profile, monkeypatch, client):
    """Build the app with every other integration injected, so only Redis is live."""
    monkeypatch.setattr(
        redis.Redis,
        "from_url",
        classmethod(lambda cls, *args, **kwargs: client),
    )
    # A failed PING retries with a one-second pause; keep the test fast.
    monkeypatch.setattr("mytutoros.platform.ratelimit.time.sleep", lambda *_: None)
    return create_app(
        _settings(tmp_path, profile),
        session_factory=_Session(),
        storage=_Storage(),
        email_adapter=_Mail(),
    )


def test_require_ready_accepts_a_redis_that_answers():
    client = _Answering()
    RateLimiter(client).require_ready(attempts=1, delay_seconds=0)
    assert client.calls == 1


def test_require_ready_fails_the_boot_without_leaking_the_url():
    limiter = RateLimiter(_Unreachable())
    with pytest.raises(ConfigError) as raised:
        limiter.require_ready(attempts=2, delay_seconds=0)
    assert "PING" in str(raised.value)
    assert "redis://" not in str(raised.value)


def test_free_profile_pings_redis_at_startup(tmp_path, monkeypatch):
    client = _Answering()
    _build(tmp_path, "free", monkeypatch, client)
    assert client.calls == 1


def test_local_profile_does_not_require_redis_at_startup(tmp_path, monkeypatch):
    client = _Answering()
    _build(tmp_path, "local", monkeypatch, client)
    assert client.calls == 0


def test_free_profile_refuses_to_start_when_redis_is_unreachable(tmp_path, monkeypatch):
    with pytest.raises(ConfigError) as raised:
        _build(tmp_path, "free", monkeypatch, _Unreachable())
    assert "PING" in str(raised.value)


def test_missing_ledger_path_still_fails_the_boot_with_the_same_message(tmp_path, monkeypatch):
    # Item 475 moved the ledger check into the concurrent probe batch; the refusal and its
    # exact message are unchanged.
    client = _Answering()
    monkeypatch.setattr(redis.Redis, "from_url", classmethod(lambda cls, *args, **kwargs: client))
    monkeypatch.setattr("mytutoros.platform.ratelimit.time.sleep", lambda *_: None)
    settings = _settings(tmp_path, "free")
    settings.deletion_ledger_path = ""
    with pytest.raises(RuntimeError, match="Explicit external deletion ledger path required"):
        create_app(settings, session_factory=_Session(), storage=_Storage(), email_adapter=_Mail())


def test_a_failing_database_probe_still_runs_the_other_probes_and_reports_first(
    tmp_path, monkeypatch
):
    # Probes run concurrently now: a dead database must not stop the limiter probe from
    # running, and the database failure is still the one reported (probe order is preserved).
    client = _Answering()
    monkeypatch.setattr(redis.Redis, "from_url", classmethod(lambda cls, *args, **kwargs: client))
    monkeypatch.setattr("mytutoros.platform.ratelimit.time.sleep", lambda *_: None)

    def boom(factory):
        raise RuntimeError("database probe failed")

    monkeypatch.setattr("mytutoros.platform.app.require_database_ready", boom)
    settings = _settings(tmp_path, "free")
    # A configured (never contacted) database URL satisfies the profile report without an
    # injected factory, so the boot reaches the database probe this test replaces.
    settings.database_url = "postgresql+psycopg://mtos:test@127.0.0.1:1/mytutoros_desktop"
    settings.deletion_ledger_path = (
        ""  # the ledger probe would fail too; database still reports first
    )
    with pytest.raises(RuntimeError, match="database probe failed"):
        create_app(settings, storage=_Storage(), email_adapter=_Mail())
    assert client.calls == 1, "the limiter probe ran even though the database probe failed"
