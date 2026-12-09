"""PostgreSQL rate-limit store: the same decisions as the Redis limiter, in one small table.

The ``pg_*`` tests need a real PostgreSQL (``PLATFORM_TEST_DATABASE_URL``) and skip without
one: the upsert, ``now()`` arithmetic and ``SKIP LOCKED`` pruning are PostgreSQL behaviour that
no fake can prove. The ``offline_*`` tests prove the refusal paths and the startup rule
against a factory that fails on purpose, and run anywhere.
"""

from concurrent.futures import ThreadPoolExecutor
from types import SimpleNamespace

import pytest
from sqlalchemy import text
from sqlalchemy.exc import OperationalError

from mytutoros.platform import ratelimit, ratelimit_store
from mytutoros.platform.app import create_app
from mytutoros.platform.config import ConfigError, PlatformSettings
from mytutoros.platform.errors import PlatformError
from mytutoros.platform.ratelimit_store import PostgresRateLimiter, derive_key

SECRET = "test-signing-key-0123456789abcdef"

PUBLIC = "https://tutor.example.invalid"


class _Down:
    """A session factory whose every statement fails like a database that went away."""

    def __call__(self):
        return self

    def __enter__(self):
        return self

    def __exit__(self, *exc):
        return False

    def execute(self, *args, **kwargs):
        raise OperationalError("SELECT 1", {}, Exception("postgresql://u:super-secret@db/app"))

    def commit(self):
        raise AssertionError("nothing may commit after a failed statement")

    def configure(self, **kwargs):
        pass


class _Recording(_Down):
    def __init__(self):
        self.params = []

    def execute(self, statement, params=None):
        self.params.append(params)
        return SimpleNamespace(
            one=lambda: SimpleNamespace(hits=1, retry_after=30),
            scalar=lambda: 0,
            rowcount=0,
        )

    def commit(self):
        pass


@pytest.fixture(autouse=True)
def _no_sleep(monkeypatch):
    monkeypatch.setattr("mytutoros.platform.ratelimit_store.time.sleep", lambda *_: None)


# --- offline: refusal, privacy, startup -------------------------------------------------


def test_offline_hit_fails_closed_when_the_store_is_down():
    decision = PostgresRateLimiter(_Down(), SECRET).hit("login:1.2.3.4", 5, 60)
    assert (decision.allowed, decision.unavailable, decision.retry_after) == (False, True, 60)


def test_offline_every_other_call_refuses_when_the_store_is_down():
    limiter = PostgresRateLimiter(_Down(), SECRET)
    for call in (
        lambda: limiter.count_failure("fail:a", 60),
        lambda: limiter.lock_remaining("lock:a"),
        lambda: limiter.start_lock("lock:a", 4),
        lambda: limiter.clear("fail:a", "lock:a"),
    ):
        with pytest.raises(PlatformError) as refused:
            call()
        assert refused.value.code == "service_unavailable"


def test_offline_fail_open_is_still_an_explicit_choice():
    limiter = PostgresRateLimiter(_Down(), SECRET, fail_closed=False)
    assert limiter.hit("k", 1, 60).allowed is True
    assert limiter.count_failure("k", 60) == 0
    assert limiter.lock_remaining("k") == 0
    limiter.start_lock("k", 1)
    limiter.clear("k")


def test_offline_the_database_only_ever_sees_hashed_keys():
    factory = _Recording()
    limiter = PostgresRateLimiter(factory, SECRET)
    limiter.hit("login:alice@example.com", 5, 60)
    limiter.start_lock("lock:alice@example.com", 2)
    limiter.clear("fail:alice@example.com")
    sent = repr(factory.params)
    assert "alice@example.com" not in sent
    assert limiter.key_hash("login:alice@example.com") in sent


def test_offline_require_ready_fails_the_boot_without_leaking_the_error():
    with pytest.raises(ConfigError) as raised:
        PostgresRateLimiter(_Down(), SECRET).require_ready(attempts=2, delay_seconds=0)
    message = str(raised.value)
    assert "platform_rate_limits" in message and "migrations" in message
    assert "super-secret" not in message and "postgresql://" not in message


class _Recording_Timeout(_Recording):
    """Records the SQL text of each statement so the timeout can be seen before the real one."""

    def __init__(self):
        super().__init__()
        self.sql = []

    def execute(self, statement, params=None):
        self.sql.append(str(statement))
        return super().execute(statement, params)


class _Timeout(_Down):
    """The timeout itself: PostgreSQL cancels the statement with QueryCanceled (57014)."""

    def execute(self, statement, params=None):
        if "statement_timeout" in str(statement):
            return None
        raise OperationalError(
            "SELECT", {}, Exception("canceling statement due to statement timeout")
        )


def test_offline_the_key_hash_is_a_keyed_hmac_not_a_plain_hash():
    from hashlib import sha256

    limiter = PostgresRateLimiter(_Recording(), SECRET)
    other = PostgresRateLimiter(_Recording(), SECRET + "-rotated")
    plain = sha256((ratelimit.KEY_PREFIX + "login:alice@example.com").encode()).hexdigest()
    mine = limiter.key_hash("login:alice@example.com")
    assert len(mine) == 64 and mine != plain
    assert mine == PostgresRateLimiter(_Recording(), SECRET).key_hash("login:alice@example.com")
    # A rotated secret only starts new counters; it never reads the old ones as new keys.
    assert other.key_hash("login:alice@example.com") != mine


def test_offline_the_hmac_key_is_derived_not_the_secret_itself():
    assert derive_key(SECRET) != SECRET.encode()
    assert len(derive_key(SECRET)) == 32
    assert derive_key(SECRET) != derive_key(SECRET + "x")


@pytest.mark.parametrize("secret", [None, ""])
def test_offline_a_missing_secret_refuses_to_start_and_never_falls_back(secret):
    with pytest.raises(ConfigError) as raised:
        PostgresRateLimiter(_Recording(), secret)
    assert "PLATFORM_SIGNING_KEY" in str(raised.value)


def test_offline_the_free_profile_refuses_to_boot_without_a_signing_key(tmp_path):
    settings = _settings("free")
    settings.signing_key = None
    settings.deletion_ledger_path = str(tmp_path / "deletions.jsonl")
    settings.staged_objects_path = str(tmp_path / "staged.jsonl")
    for path in (settings.deletion_ledger_path, settings.staged_objects_path):
        open(path, "w").close()
    with pytest.raises(ConfigError) as raised:
        create_app(
            settings,
            session_factory=_Recording(),
            storage=SimpleNamespace(),
            email_adapter=SimpleNamespace(),
        )
    assert "PLATFORM_SIGNING_KEY" in str(raised.value)


def test_offline_every_transaction_sets_a_statement_timeout_first():
    factory = _Recording_Timeout()
    limiter = PostgresRateLimiter(factory, SECRET)
    limiter.check()
    limiter.hit("k", 5, 60)
    limiter.lock_remaining("lock:k")
    limiter.start_lock("lock:k", 2)
    limiter.clear("k")
    limiter.prune()
    firsts = [sql for sql in factory.sql if "statement_timeout" in sql]
    assert len(firsts) == 6
    assert all(f"= {ratelimit_store.STATEMENT_TIMEOUT_MS}" in sql for sql in firsts)
    # Each timeout statement is immediately followed by that call's own statement.
    for index, sql in enumerate(factory.sql):
        if "statement_timeout" in sql:
            assert index + 1 < len(factory.sql)
            assert "statement_timeout" not in factory.sql[index + 1]


def test_offline_a_statement_timeout_is_the_same_refusal_as_any_database_error():
    limiter = PostgresRateLimiter(_Timeout(), SECRET)
    decision = limiter.hit("k", 5, 60)
    assert (decision.allowed, decision.unavailable) == (False, True)
    with pytest.raises(PlatformError) as refused:
        limiter.lock_remaining("lock:k")
    assert refused.value.code == "service_unavailable"
    with pytest.raises(ConfigError):
        limiter.require_ready(attempts=1, delay_seconds=0)
    with pytest.raises(OperationalError):
        limiter.check()


def test_offline_a_failed_prune_is_counted_and_logged_without_a_key(caplog):
    limiter = PostgresRateLimiter(_Down(), SECRET)
    with caplog.at_level("WARNING", logger="mytutoros.platform.ratelimit_store"):
        assert limiter.prune() == 0
        assert limiter.prune() == 0
    assert limiter.prune_failures == 2
    text_logged = " ".join(record.getMessage() for record in caplog.records)
    assert "prune failed" in text_logged
    assert "super-secret" not in text_logged and "postgresql://" not in text_logged


def test_offline_the_public_health_route_keys_its_bucket_on_the_client_address(tmp_path):
    from fastapi.testclient import TestClient

    class _Spy:
        def __init__(self):
            self.keys = []

        def hit(self, key, limit, window):
            self.keys.append(key)
            return SimpleNamespace(allowed=True, unavailable=False, retry_after=0)

        def check(self):
            pass

    settings = _settings("free")
    settings.trusted_proxy = "testclient"
    settings.deletion_ledger_path = str(tmp_path / "deletions.jsonl")
    settings.staged_objects_path = str(tmp_path / "staged.jsonl")
    for path in (settings.deletion_ledger_path, settings.staged_objects_path):
        open(path, "w").close()
    spy = _Spy()
    app = create_app(
        settings,
        session_factory=_Recording(),
        storage=SimpleNamespace(),
        email_adapter=SimpleNamespace(),
        rate_limiter=spy,
    )
    with TestClient(app) as client:
        client.get("/api/v1/health/integrations", headers={"x-forwarded-for": "203.0.113.9"})
    assert spy.keys == ["integrations-health:203.0.113.9"]


def _settings(profile):
    return PlatformSettings(
        profile=profile,
        redis_url=None,
        signup_challenge="off",
        public_base_url=PUBLIC,
        frontend_origins=(PUBLIC,),
        insecure_loopback_cookies=False,
        google_client_id="client-id",
        google_client_secret="client-secret",
        signing_key=SECRET,
    )


def _build(tmp_path, profile, factory):
    settings = _settings(profile)
    settings.deletion_ledger_path = str(tmp_path / "deletions.jsonl")
    settings.staged_objects_path = str(tmp_path / "staged.jsonl")
    for path in (settings.deletion_ledger_path, settings.staged_objects_path):
        open(path, "w").close()
    return create_app(
        settings,
        session_factory=factory,
        storage=SimpleNamespace(),
        email_adapter=SimpleNamespace(),
    )


def test_offline_free_profile_without_redis_uses_the_postgres_limiter(tmp_path):
    app = _build(tmp_path, "free", _Recording())
    assert isinstance(app.state.rate_limiter, PostgresRateLimiter)


def test_offline_free_profile_refuses_to_start_when_the_table_does_not_answer(tmp_path):
    with pytest.raises(ConfigError) as raised:
        _build(tmp_path, "free", _Down())
    assert "platform_rate_limits" in str(raised.value)


def test_offline_local_profile_still_enforces_no_limits_without_redis(tmp_path):
    assert _build(tmp_path, "local", _Down()).state.rate_limiter is None


def test_offline_readiness_does_not_gate_on_redis_for_the_free_profile(monkeypatch):
    from mytutoros.platform import readiness as readiness_module
    from mytutoros.platform.integrations.profiles import evaluate_profile

    settings = _settings("free")
    report = evaluate_profile(settings)
    monkeypatch.setattr(readiness_module, "_database", lambda app: "ok")
    app = SimpleNamespace(
        state=SimpleNamespace(settings=settings, integration_report=report, rate_limiter=None)
    )
    payload, status = readiness_module.readiness(app)
    assert (status, payload["checks"]) == (200, {"database": "ok"})


# --- PostgreSQL: the behaviour the gate's PostgreSQL step proves ------------------------


def _scalar(factory, statement, **params):
    with factory() as session:
        return session.execute(text(statement), params).scalar()


def _run(factory, statement, **params):
    with factory() as session:
        session.execute(text(statement), params)
        session.commit()


def test_pg_window_allows_the_limit_then_refuses_with_a_retry_time(pg_factory):
    limiter = PostgresRateLimiter(pg_factory, SECRET)
    assert [limiter.hit("signup:1.2.3.4", 3, 60).allowed for _ in range(3)] == [True] * 3
    refused = limiter.hit("signup:1.2.3.4", 3, 60)
    assert refused.allowed is False and refused.unavailable is False
    assert 1 <= refused.retry_after <= 60
    assert limiter.hit("signup:5.6.7.8", 3, 60).allowed is True


def test_pg_window_is_fixed_and_a_later_hit_does_not_move_the_expiry(pg_factory):
    limiter = PostgresRateLimiter(pg_factory, SECRET)
    limiter.hit("k", 5, 60)
    first = _scalar(pg_factory, "SELECT expires_at FROM platform_rate_limits")
    limiter.hit("k", 5, 60)
    assert _scalar(pg_factory, "SELECT expires_at FROM platform_rate_limits") == first
    assert _scalar(pg_factory, "SELECT hits FROM platform_rate_limits") == 2


def test_pg_an_expired_window_starts_again_at_one(pg_factory):
    limiter = PostgresRateLimiter(pg_factory, SECRET)
    for _ in range(3):
        limiter.hit("k", 2, 60)
    assert limiter.hit("k", 2, 60).allowed is False
    _run(pg_factory, "UPDATE platform_rate_limits SET expires_at = now() - interval '1 second'")
    assert limiter.hit("k", 2, 60).allowed is True
    assert _scalar(pg_factory, "SELECT hits FROM platform_rate_limits") == 1
    assert _scalar(pg_factory, "SELECT expires_at > now() FROM platform_rate_limits") is True


def test_pg_concurrent_hits_are_counted_one_by_one(pg_factory):
    limiter = PostgresRateLimiter(pg_factory, SECRET)
    with ThreadPoolExecutor(max_workers=8) as pool:
        decisions = list(pool.map(lambda _: limiter.hit("burst", 10, 60), range(40)))
    assert sum(decision.allowed for decision in decisions) == 10
    assert _scalar(pg_factory, "SELECT hits FROM platform_rate_limits") == 40


def test_pg_sign_in_lockout_counts_locks_clears_and_survives_a_restart(pg_factory):
    limiter = PostgresRateLimiter(pg_factory, SECRET)
    assert [limiter.count_failure("fail:a@b.c", 900) for _ in range(3)] == [1, 2, 3]
    assert limiter.lock_remaining("lock:a@b.c") == 0
    limiter.start_lock("lock:a@b.c", 30)
    assert 1 <= limiter.lock_remaining("lock:a@b.c") <= 30
    # A new process: nothing lives in memory, so a fresh limiter sees the same lock.
    restarted = PostgresRateLimiter(pg_factory, SECRET)
    assert 1 <= restarted.lock_remaining("lock:a@b.c") <= 30
    assert restarted.count_failure("fail:a@b.c", 900) == 4
    restarted.clear("fail:a@b.c", "lock:a@b.c")
    assert restarted.lock_remaining("lock:a@b.c") == 0
    assert restarted.count_failure("fail:a@b.c", 900) == 1


def test_pg_a_lock_that_expired_reads_as_zero_and_can_start_again(pg_factory):
    limiter = PostgresRateLimiter(pg_factory, SECRET)
    limiter.start_lock("lock:x", 30)
    _run(pg_factory, "UPDATE platform_rate_limits SET expires_at = now() - interval '1 second'")
    assert limiter.lock_remaining("lock:x") == 0
    limiter.start_lock("lock:x", 2)
    assert 1 <= limiter.lock_remaining("lock:x") <= 2


def test_pg_rows_hold_a_hash_and_never_the_key(pg_factory):
    limiter = PostgresRateLimiter(pg_factory, SECRET)
    limiter.hit("login:alice@example.com", 5, 60)
    limiter.start_lock("lock:alice@example.com", 5)
    hashes = [
        row[0] for row in _rows(pg_factory, "SELECT key_hash FROM platform_rate_limits ORDER BY 1")
    ]
    assert len(hashes) == 2 and all(len(value) == 64 for value in hashes)
    assert not any("alice" in value for value in hashes)


def _rows(factory, statement):
    with factory() as session:
        return session.execute(text(statement)).all()


def test_pg_pruning_deletes_only_expired_rows_in_bounded_batches(pg_factory):
    limiter = PostgresRateLimiter(pg_factory, SECRET)
    for index in range(5):
        limiter.hit(f"old:{index}", 5, 60)
    limiter.hit("live", 5, 60)
    _run(
        pg_factory,
        "UPDATE platform_rate_limits SET expires_at = now() - interval '1 minute' "
        "WHERE key_hash <> :live",
        live=limiter.key_hash("live"),
    )
    assert limiter.prune(batch=2) == 2
    assert _scalar(pg_factory, "SELECT count(*) FROM platform_rate_limits") == 4
    assert limiter.prune(batch=100) == 3
    remaining = _rows(pg_factory, "SELECT key_hash FROM platform_rate_limits")
    assert [row[0] for row in remaining] == [limiter.key_hash("live")]


def test_pg_writes_prune_on_their_own(pg_factory, monkeypatch):
    monkeypatch.setattr(ratelimit_store, "PRUNE_EVERY", 4)
    limiter = PostgresRateLimiter(pg_factory, SECRET)
    for index in range(3):
        limiter.hit(f"old:{index}", 5, 60)
    _run(pg_factory, "UPDATE platform_rate_limits SET expires_at = now() - interval '1 minute'")
    limiter.hit("fourth", 5, 60)
    assert _scalar(pg_factory, "SELECT count(*) FROM platform_rate_limits") == 1


def test_pg_a_missing_table_fails_closed_and_fails_the_boot(pg_factory):
    limiter = PostgresRateLimiter(pg_factory, SECRET)
    limiter.hit("k", 5, 60)
    _run(pg_factory, "DROP TABLE platform_rate_limits")
    decision = limiter.hit("k", 5, 60)
    assert (decision.allowed, decision.unavailable) == (False, True)
    with pytest.raises(PlatformError) as refused:
        limiter.lock_remaining("lock:k")
    assert refused.value.code == "service_unavailable"
    with pytest.raises(ConfigError):
        limiter.require_ready(attempts=1, delay_seconds=0)


def test_pg_require_ready_accepts_a_migrated_database_and_prunes(pg_factory):
    limiter = PostgresRateLimiter(pg_factory, SECRET)
    limiter.hit("old", 5, 60)
    _run(pg_factory, "UPDATE platform_rate_limits SET expires_at = now() - interval '1 minute'")
    limiter.require_ready(attempts=1, delay_seconds=0)
    assert _scalar(pg_factory, "SELECT count(*) FROM platform_rate_limits") == 0
