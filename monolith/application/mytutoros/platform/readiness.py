"""Dependency-aware readiness for the API.

``/api/v1/health`` is liveness: it answers while the process can serve HTTP, touches no
dependency, and must stay that way so an orchestrator never restarts a container because
PostgreSQL or Redis blipped. ``/api/v1/ready`` is readiness: every seam this deployment
profile makes *required* answered a bounded probe, so a load balancer, deploy gate or
monitor can stop sending traffic without killing the process.

The required set comes from the same profile report that gates startup, so configuration
and readiness cannot drift apart. PostgreSQL is always required. Redis is required only when
a ``PLATFORM_REDIS_URL`` is configured (or the scale profile demands one): sign-in and every
limited route fail closed without their store, so the deployment cannot start a session. The
free profile's default store is PostgreSQL itself (``ratelimit_store.py``): the database probe
proves the server answers, not that the rate-limit table exists. A missing table fails the
boot (``require_ready``) and shows as a failed cache check on the integrations report, but
``/ready`` stays green; a pilot with no Redis container reports ready. Object
storage is deliberately *not* a readiness gate. Losing S3 breaks uploads and media reads,
but sign-in, courses, lessons, practice and progress keep serving; marking the whole API
unready would turn a partial outage into a total one. The integrations report still marks
a failed bucket as critical for the deploy gate and for alerts. Email, the scanner and the
agent are treated the same way: degraded features, not readiness.

Every probe is bounded: one second for the database (the shared liveness probe) and two
seconds per Redis socket operation, with no retry. Answers are reused for five seconds so a
public readiness URL cannot become a dependency-probe storm. Probe text is never returned:
provider errors can echo a DSN, a URL or a credential.
"""

from __future__ import annotations

from time import monotonic

POLL_DEADLINE_SECONDS = 2.0
CACHE_SECONDS = 5.0


def _required(report, name):
    return any(check.name == name and check.required for check in report.checks)


def _database(app):
    from mytutoros.platform.liveness import database_ready

    ok, _detail = database_ready(app)
    # An inconclusive probe (``None``) still fails readiness on purpose: this endpoint is
    # the operator's "should this instance take traffic" answer, and a database that did not
    # answer inside a second is not a good target. The 503 burst that mattered came from
    # /health/integrations marking the seam *failed*; readiness keeps its conservative rule.
    return "ok" if ok else "failed"


def _redis_client(app):
    """Return ``(client, created)`` for the limiter this app actually uses."""
    limiter = getattr(app.state, "rate_limiter", None)
    client = getattr(limiter, "redis", None) if limiter is not None else None
    if client is not None:
        return client, False
    url = getattr(app.state.settings, "redis_url", None)
    if not url:
        # An injected limiter with no probe target: configuration already proved the seam.
        return None, False
    import redis

    return (
        redis.Redis.from_url(
            url,
            socket_connect_timeout=POLL_DEADLINE_SECONDS,
            socket_timeout=POLL_DEADLINE_SECONDS,
        ),
        True,
    )


def _redis(app):
    client, created = _redis_client(app)
    if client is None:
        return "ok"
    try:
        client.ping()
    except Exception:  # noqa: BLE001 - the error class and text can hold the URL
        return "failed"
    finally:
        if created:
            try:
                client.close()
            except Exception:  # noqa: BLE001 - closing a failed probe is best effort
                pass
    return "ok"


def readiness(app):
    """Return ``(payload, status_code)`` for the readiness endpoint."""
    now = monotonic()
    cached = getattr(app.state, "readiness_cache", None)
    if cached is not None and now - cached[0] < CACHE_SECONDS:
        return cached[1], cached[2]

    report = app.state.integration_report
    checks = {"database": _database(app)}
    if _required(report, "cache"):
        checks["redis"] = _redis(app)

    ok = all(value == "ok" for value in checks.values())
    payload = {"status": "ready" if ok else "not_ready", "checks": checks}
    status_code = 200 if ok else 503
    app.state.readiness_cache = (now, payload, status_code)
    return payload, status_code
