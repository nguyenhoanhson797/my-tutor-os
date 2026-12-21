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
from sqlalchemy.exc import TimeoutError as PoolTimeoutError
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


class _PoolBusy:
    """A session factory whose pool checkout times out, like a probe connection still busy."""

    kw = {}

    def configure(self, info):
        self.info = info

    def __call__(self):
        raise PoolTimeoutError("QueuePool limit of size 1 overflow 0 reached")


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


class _OnceHanging:
    """Hangs on the first call, then answers, so a released stall can be observed."""

    kw = {}

    def __init__(self):
        self.release = threading.Event()
        self.calls = 0

    def configure(self, info):
        self.info = info

    def __call__(self):
        self.calls += 1
        if self.calls == 1:
            self.release.wait(10)
            raise OSError("connection refused")
        return _QuietSession()


class _QuietSession:
    """A session that accepts ``execute`` and closes, so a probe can succeed."""

    def __enter__(self):
        return self

    def __exit__(self, *exc_info):
        return False

    def execute(self, _statement):
        return None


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
    monkeypatch.setattr(liveness, "INCONCLUSIVE_SECONDS", 0)  # every call probes

    started = time.monotonic()
    ok, detail = liveness.database_ready(app)
    elapsed = time.monotonic() - started

    # Not answered is not the same fact as refused: the seam is inconclusive, not failed.
    assert ok is None
    assert "no answer within" in detail
    assert elapsed < 1.9
    assert liveness.database_ready(app)[0] is None
    assert factory.calls == 1, "a second probe must not start while the first hangs"
    factory.release.set()


def test_a_busy_probe_pool_is_inconclusive_and_not_a_failed_database():
    ok, detail = liveness.database_ready(_app_state(_PoolBusy()))

    # The probe's own checkout timed out, which is not an answer about the database.
    assert ok is None
    assert detail == "no answer in time"


def test_an_inconclusive_answer_is_not_cached_for_the_full_failure_window(monkeypatch):
    app = _app_state(_sqlite_factory())
    started = []
    monkeypatch.setattr(
        liveness, "_probe_with_deadline", lambda _app: started.append(1) or (None, "no")
    )
    assert liveness.database_ready(app)[0] is None

    # Inside the inconclusive window the late answer is reused, so a poller cannot stampede.
    monkeypatch.setattr(liveness, "INCONCLUSIVE_SECONDS", 60.0)
    assert liveness.database_ready(app)[0] is None
    assert len(started) == 1

    # But once that short window passes the probe runs again, inside CACHE_SECONDS.
    monkeypatch.setattr(liveness, "INCONCLUSIVE_SECONDS", 0)
    assert liveness.database_ready(app)[0] is None
    assert len(started) == 2, "an inconclusive answer must not be held as long as a failure"


def test_a_confirmed_failure_is_still_cached_for_the_whole_window(monkeypatch):
    factory = _Counting()
    app = _app_state(factory)

    assert liveness.database_ready(app)[0] is False
    assert liveness.database_ready(app)[0] is False

    assert factory.calls == 1


def test_a_confirmed_failure_survives_a_sparse_poll_and_clears_only_on_confirmed_recovery(
    monkeypatch,
):
    app = _app_state(_sqlite_factory())
    clock = [1000.0]
    monkeypatch.setattr(liveness, "monotonic", lambda: clock[0])
    answers = [
        (False, "unreachable"),
        (None, "no answer in time"),
        (None, "no answer in time"),
        (True, "reachable"),
    ]
    monkeypatch.setattr(liveness, "_probe_with_deadline", lambda _app: answers.pop(0))

    assert liveness.database_ready(app) == (False, "unreachable")

    # Each later poll is farther apart than the cache window. A poll that did not answer is
    # not evidence of recovery, so the confirmed failure must stand.
    for _ in range(2):
        clock[0] += liveness.CACHE_SECONDS + 1
        assert liveness.database_ready(app) == (False, "unreachable")

    # Only a probe that confirms the database answers clears it.
    clock[0] += liveness.CACHE_SECONDS + 1
    assert liveness.database_ready(app) == (True, "reachable")


def test_a_released_database_recovers_at_the_next_call(monkeypatch):
    factory = _OnceHanging()
    app = _app_state(factory)
    monkeypatch.setattr(liveness, "INCONCLUSIVE_SECONDS", 0)

    assert liveness.database_ready(app)[0] is None
    assert factory.calls == 1

    factory.release.set()
    deadline = time.monotonic() + 5
    while app.state.liveness_probe[0].is_alive() and time.monotonic() < deadline:
        time.sleep(0.01)

    assert liveness.database_ready(app) == (True, "reachable")


def test_the_probe_uses_its_own_bounded_pool_instead_of_the_application_pool(monkeypatch):
    application_engine = create_engine("postgresql+psycopg://user:secret@db:5432/app")
    app = _app_state(sessionmaker(application_engine))
    try:
        probe_factory = liveness._probe_factory(app)
        probe_engine = probe_factory.kw["bind"]

        assert probe_engine is not application_engine
        assert probe_engine.pool.size() == 1
        assert probe_engine.pool._max_overflow == 0
        # The checkout must give up inside one deadline, not the 30 s pool default.
        assert probe_engine.pool.timeout() < liveness.DEADLINE_SECONDS

        # An accepted connection that goes silent must be bounded too. The pool builds each
        # connection from a closure holding the effective connect args, so that is where the
        # statement timeout and the connect timeout can be read back.
        cells = [cell.cell_contents for cell in probe_engine.pool._creator.__closure__]
        connect_args = next(cell for cell in cells if hasattr(cell, "get") and "options" in cell)
        assert (
            connect_args["options"] == f"-cstatement_timeout={liveness.PROBE_STATEMENT_TIMEOUT_MS}"
        )
        assert connect_args["connect_timeout"] == liveness.PROBE_CONNECT_TIMEOUT_SECONDS
        # One probe target per app, so two polls cannot create two pools.
        assert liveness._probe_factory(app) is probe_factory
    finally:
        application_engine.dispose()
        target = getattr(app.state, "liveness_probe_target", None)
        if target is not None:
            target[0].dispose()


def test_create_app_sets_the_probe_factory_instead_of_falling_back_to_the_application_pool(
    tmp_path, monkeypatch
):
    application_engine = create_engine("sqlite://")
    probe_engine = create_engine("sqlite://")
    monkeypatch.setattr(
        "mytutoros.platform.app.make_engine", lambda _url, **_kwargs: application_engine
    )
    # The startup database probe runs in a worker thread; a SQLite connection made there
    # cannot be closed from this one. The probe engine is what this arm checks anyway.
    monkeypatch.setattr("mytutoros.platform.app.require_database_ready", lambda _factory: None)
    monkeypatch.setattr(liveness, "make_probe_engine", lambda _url: probe_engine)
    try:
        app = _app(None, tmp_path, database_url="postgresql+psycopg://user:secret@db:5432/app")

        probe = getattr(app.state, "database_probe", None)
        assert probe is not None, "create_app must set app.state.database_probe"
        assert probe is not app.state.session_factory
    finally:
        application_engine.dispose()
        probe_engine.dispose()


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
