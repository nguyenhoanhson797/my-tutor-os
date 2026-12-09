"""PostgreSQL fixed-window rate limits, the default store when no Redis is configured.

The pilot runs one API and one PostgreSQL, so a rate-limit store that needs its own
container is a second thing to keep alive for a few hundred counters. This module keeps the
same counters in one small table and answers the same questions as ``RateLimiter`` in
``ratelimit.py``: ``hit``, ``count_failure``, ``lock_remaining``, ``start_lock`` and
``clear``, with the same windows, the same lock delays and the same failure mode. Setting
``PLATFORM_REDIS_URL`` brings the Redis limiter back with no code change.

Design, in the order a reviewer will ask:

* **One row per counter or lock**, keyed by an HMAC-SHA-256 of ``KEY_PREFIX + key``. The keys
  carry client IPs and e-mail addresses; the table never stores either. The HMAC key is
  derived (HKDF) from ``PLATFORM_SIGNING_KEY``, which the database never holds, so a dump or a
  read-only grant cannot be run against a list of known addresses to learn who tried to sign
  in. A plain hash would not give that: e-mail addresses and IPv4 addresses are guessable.
  Rotating the secret only resets the counters (rows live at most 900 s), so nothing needs
  migrating. Without the secret the limiter refuses to start; it never falls back to a plain
  hash or to no limit.
* **One atomic statement per decision.** ``hit`` and ``count_failure`` are a single
  ``INSERT .. ON CONFLICT DO UPDATE .. RETURNING``: the row lock taken by the upsert makes
  concurrent requests count one after another, so two simultaneous failures cannot both read
  "9" and write "10". An expired row is reset inside the same statement, which is the fixed
  window: the expiry is set by the first hit of a window and later hits do not move it, the
  behaviour ``INCR`` plus ``EXPIRE NX`` has in Redis.
* **Time comes from the database** (``now()``), never from the API process, so a clock step
  on the API host cannot shorten a lock or extend a window. Each call is its own short
  transaction, so ``now()`` is the time of that call.
* **A sign-in lock survives an API restart**, because it is a row, not process memory.
* **Expired rows are deleted** in small batches (``SKIP LOCKED``, so pruning never waits on
  or blocks a request), once every ``PRUNE_EVERY`` writes and once at startup. An expired row
  already behaves as absent, so the pruning is housekeeping and never changes a decision; a
  failed prune is ignored.
* **Fail closed, and bounded.** Any database error is the same refusal the Redis limiter
  gives: ``hit`` returns ``unavailable`` and every other call raises ``service_unavailable``.
  Each transaction sets ``statement_timeout`` (``STATEMENT_TIMEOUT_MS``), so a database that
  hangs instead of failing refuses after 2 s rather than holding a request thread; a timeout
  is the same error as any other. A route that fails open by design (the public integrations
  health route) says so itself.
"""

from __future__ import annotations

from datetime import datetime
import hashlib
import hmac
import logging
import threading
import time

from sqlalchemy import DateTime, Integer, String, bindparam, text
from sqlalchemy.exc import SQLAlchemyError
from sqlalchemy.orm import Mapped, mapped_column

from mytutoros.platform import ratelimit
from mytutoros.platform.config import ConfigError
from mytutoros.platform.database import Base
from mytutoros.platform.errors import PlatformError
from mytutoros.platform.ratelimit import RateDecision

TABLE = "platform_rate_limits"
PRUNE_EVERY = 64
PRUNE_BATCH = 200
STATEMENT_TIMEOUT_MS = 2000
HKDF_INFO = b"mt:ratelimit:v1"

logger = logging.getLogger(__name__)


class RateLimitWindow(Base):
    """One fixed window or lock. ``key_hash`` is an HMAC-SHA-256 hex digest, never the raw key."""

    __tablename__ = TABLE
    key_hash: Mapped[str] = mapped_column(String(64), primary_key=True)
    hits: Mapped[int] = mapped_column(Integer)
    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), index=True)


# Plain SQL on purpose: every statement is one the PostgreSQL step of the gate runs.
_BUMP = text(
    f"""
    INSERT INTO {TABLE} (key_hash, hits, expires_at)
    VALUES (:key_hash, 1, now() + make_interval(secs => CAST(:window AS double precision)))
    ON CONFLICT (key_hash) DO UPDATE SET
        hits = CASE WHEN {TABLE}.expires_at <= now() THEN 1 ELSE {TABLE}.hits + 1 END,
        expires_at = CASE WHEN {TABLE}.expires_at <= now()
                          THEN EXCLUDED.expires_at ELSE {TABLE}.expires_at END
    RETURNING hits, CEIL(EXTRACT(EPOCH FROM ({TABLE}.expires_at - now()))) AS retry_after
    """
)
_LOCK = text(
    f"""
    INSERT INTO {TABLE} (key_hash, hits, expires_at)
    VALUES (:key_hash, 1, now() + make_interval(secs => CAST(:seconds AS double precision)))
    ON CONFLICT (key_hash) DO UPDATE SET hits = 1, expires_at = EXCLUDED.expires_at
    """
)
_REMAINING = text(
    f"""
    SELECT CEIL(EXTRACT(EPOCH FROM (expires_at - now())))
    FROM {TABLE}
    WHERE key_hash = :key_hash AND expires_at > now()
    """
)
_CLEAR = text(f"DELETE FROM {TABLE} WHERE key_hash IN :hashes").bindparams(
    bindparam("hashes", expanding=True)
)
_PRUNE = text(
    f"""
    DELETE FROM {TABLE}
    WHERE key_hash IN (
        SELECT key_hash FROM {TABLE}
        WHERE expires_at <= now()
        ORDER BY expires_at
        LIMIT :batch
        FOR UPDATE SKIP LOCKED
    )
    """
)
_PROBE = text(f"SELECT 1 FROM {TABLE} LIMIT 1")
# SET LOCAL lasts for this transaction only, so it never leaks to the next user of a pooled
# connection. The value is a constant of this module, never input.
_TIMEOUT = text(f"SET LOCAL statement_timeout = {int(STATEMENT_TIMEOUT_MS)}")


class _Bounded:
    """Context manager: open a session and cap its first transaction's statement time."""

    def __init__(self, session):
        self._session = session

    def __enter__(self):
        session = self._session.__enter__()
        try:
            session.execute(_TIMEOUT)
        except BaseException:
            self._session.__exit__(None, None, None)
            raise
        return session

    def __exit__(self, *exc):
        return self._session.__exit__(*exc)


def derive_key(secret):
    """HKDF-SHA-256 (RFC 5869, one block) of the signing secret for rate-limit key hashes."""
    if not secret:
        raise ConfigError(
            "PLATFORM_SIGNING_KEY is required for the PostgreSQL rate limiter; refusing to start"
        )
    extracted = hmac.new(bytes(32), secret.encode("utf-8"), hashlib.sha256).digest()
    return hmac.new(extracted, HKDF_INFO + bytes([1]), hashlib.sha256).digest()


class PostgresRateLimiter:
    def __init__(self, session_factory, secret, *, fail_closed=True):
        self._factory = session_factory
        self._hmac_key = derive_key(secret)
        self.fail_closed = fail_closed
        self.prune_failures = 0
        self._writes = 0
        self._writes_lock = threading.Lock()

    def key_hash(self, key):
        message = (ratelimit.KEY_PREFIX + key).encode("utf-8")
        return hmac.new(self._hmac_key, message, hashlib.sha256).hexdigest()

    def _session(self):
        """A session whose transaction gives up after ``STATEMENT_TIMEOUT_MS``."""
        session = self._factory()
        return _Bounded(session)

    def check(self):
        """Raise a database error unless the table answers within the timeout.

        Used by startup and the health probe.
        """
        with self._session() as session:
            session.execute(_PROBE)

    def require_ready(self, *, attempts=3, delay_seconds=1.0):
        """Raise ConfigError unless the rate-limit table answers, then prune it once.

        Called at startup for the free profile. A missing table means the migrations were
        not applied; failing the boot says so once, instead of a container that reports
        healthy while every sign-in answers 503. The provider error is left out of the
        message because it can echo the connection string.
        """
        last_error = None
        for _ in range(max(1, attempts)):
            try:
                self.check()
                break
            except SQLAlchemyError as exc:
                last_error = exc
                if delay_seconds:
                    time.sleep(delay_seconds)
        else:
            raise ConfigError(
                f"the rate-limit table {TABLE} does not answer (apply the migrations); "
                "refusing to start"
            ) from last_error
        self.prune()

    def prune(self, batch=PRUNE_BATCH):
        """Delete up to ``batch`` expired rows. Best effort: a failure changes no decision."""
        try:
            with self._session() as session:
                deleted = session.execute(_PRUNE, {"batch": batch}).rowcount
                session.commit()
        except SQLAlchemyError:
            # Never a decision, but a table that cannot be pruned grows: say so, with no key.
            self.prune_failures += 1
            logger.warning(
                "rate-limit prune failed (%d so far); expired rows are not being deleted",
                self.prune_failures,
            )
            return 0
        return max(int(deleted or 0), 0)

    def hit(self, key, limit, window_seconds):
        try:
            count, retry_after = self._bump(key, window_seconds)
        except SQLAlchemyError:
            return RateDecision(
                allowed=not self.fail_closed,
                retry_after=window_seconds,
                unavailable=self.fail_closed,
            )
        if count <= limit:
            return RateDecision(allowed=True)
        return RateDecision(allowed=False, retry_after=max(retry_after, 1))

    def count_failure(self, name, window_seconds):
        try:
            failures, _ = self._bump(name, window_seconds)
        except SQLAlchemyError:
            self._store_error()
            return 0
        return failures

    def lock_remaining(self, name):
        try:
            with self._session() as session:
                remaining = session.execute(_REMAINING, {"key_hash": self.key_hash(name)}).scalar()
        except SQLAlchemyError:
            self._store_error()
            return 0
        return max(int(remaining or 0), 0)

    def start_lock(self, name, seconds):
        try:
            with self._session() as session:
                session.execute(_LOCK, {"key_hash": self.key_hash(name), "seconds": seconds})
                session.commit()
        except SQLAlchemyError:
            self._store_error()
            return
        self._after_write()

    def clear(self, *names):
        if not names:
            return
        try:
            with self._session() as session:
                session.execute(_CLEAR, {"hashes": [self.key_hash(name) for name in names]})
                session.commit()
        except SQLAlchemyError:
            self._store_error()

    def _bump(self, key, window_seconds):
        with self._session() as session:
            row = session.execute(
                _BUMP, {"key_hash": self.key_hash(key), "window": window_seconds}
            ).one()
            session.commit()
        self._after_write()
        return int(row.hits), int(row.retry_after)

    def _after_write(self):
        with self._writes_lock:
            self._writes += 1
            due = self._writes % PRUNE_EVERY == 0
        if due:
            self.prune()

    def _store_error(self):
        if self.fail_closed:
            raise PlatformError("service_unavailable", "Rate limit store unavailable")
