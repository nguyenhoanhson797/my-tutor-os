"""Content-free logging and PostgreSQL-backed shared rate limiting."""

from hashlib import sha256
import logging
import time

from sqlalchemy import text

from mytutoros.platform.errors import PlatformError


class ContentFreeFilter(logging.Filter):
    """Never interpolate request paths, queries, payloads or exception messages."""

    def filter(self, record):
        record.msg = "platform_event"
        record.args = ()
        record.exc_info = None
        record.exc_text = None
        record.stack_info = None
        return True


def enforce_rate_limit(session, subject, operation, *, limit=10, window_seconds=60):
    if operation not in {"login", "signup", "account_export", "account_delete", "agent_run"}:
        raise ValueError("Unknown rate-limit operation")
    # Transaction-scoped lock prevents multi-process races. Counts are shared in PG.
    bucket = int(time.time()) // window_seconds
    key = sha256(f"{subject}:{operation}:{bucket}".encode()).hexdigest()
    session.execute(text("SELECT pg_advisory_xact_lock(hashtextextended(:key, 0))"), {"key": key})
    count = session.execute(
        text(
            "INSERT INTO platform_rate_buckets (key, bucket, count) VALUES (:key, :bucket, 1) ON CONFLICT (key) DO UPDATE SET count = platform_rate_buckets.count + 1 RETURNING count"
        ),
        {"key": key, "bucket": bucket},
    ).scalar_one()
    if count > limit:
        # Caller must commit the rate transaction even when denying the request.
        raise PlatformError("rate_limited")


def rate_limit(factory, subject, operation, **kwargs):
    failure = None
    with factory() as session, session.begin():
        try:
            enforce_rate_limit(session, subject, operation, **kwargs)
        except PlatformError as exc:
            failure = exc
    if failure:
        raise failure
