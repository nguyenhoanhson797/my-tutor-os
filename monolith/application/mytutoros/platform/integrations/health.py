"""Live readiness for the integration seams selected by the profile.

The config report answers "is every required adapter configured?". This module
answers the next question: "is each configured adapter reachable right now?".
It is deliberately bounded: every probe has a short timeout and no probe text
is returned to the caller, because provider errors can echo connection strings
or credentials.
"""

from __future__ import annotations

import socket
from time import monotonic

from mytutoros.platform.integrations.profiles import (
    ProfileReport,
    evaluate_profile,
)

# A failure here means the product cannot read or write durable state.
CRITICAL = frozenset({"database", "cache", "object_storage"})

_TIMEOUT_SECONDS = 2.0
# The endpoint is public, so one anonymous loop must not become a probe storm: every
# answer is reused for this long, which bounds the work at one round of probes per
# window per process. Ten seconds still shows a seam that just went down.
_CACHE_TTL_SECONDS = 10.0


def _database(app):
    factory = getattr(app.state, "session_factory", None)
    if factory is None:
        return "ok", "configured"
    # The same bounded, cached probe /api/v1/health uses. This module promises a short
    # timeout for every probe and used to have none here: a dead database took 157 s.
    from mytutoros.platform.liveness import database_ready

    ok, detail = database_ready(app)
    if ok is None:
        # The probe had not answered by its deadline. That is not evidence the database
        # refused, so it must not mark a CRITICAL seam failed: a one-second stall used to
        # become ten seconds of HTTP 503 here. It is still not a healthy answer, so the
        # response is degraded rather than ok.
        return "degraded", detail
    return ("ok", "reachable") if ok else ("failed", detail)


def _cache(settings, app=None):
    if not getattr(settings, "redis_url", None):
        # The PostgreSQL limiter can prove its table answers. An injected limiter of another
        # kind has nothing safe to probe: configuration already satisfied the seam.
        check = getattr(getattr(app.state, "rate_limiter", None), "check", None) if app else None
        if callable(check):
            check()
            return "ok", "reachable"
        return "ok", "configured"
    import redis

    client = redis.Redis.from_url(
        settings.redis_url,
        socket_connect_timeout=_TIMEOUT_SECONDS,
        socket_timeout=_TIMEOUT_SECONDS,
    )
    try:
        client.ping()
    finally:
        client.close()
    return "ok", "reachable"


def _storage(app):
    storage = getattr(app.state, "storage", None)
    client = getattr(storage, "client", None)
    bucket = getattr(storage, "bucket", None)
    if client is None or not bucket:
        return "ok", "configured"
    client.head_bucket(Bucket=bucket)
    return "ok", "reachable"


def _tcp(host, port):
    with socket.create_connection((host, int(port)), timeout=_TIMEOUT_SECONDS):
        return "ok", "reachable"


def _email(settings):
    if not settings.smtp_host or not settings.smtp_port:
        return "ok", "configured"
    return _tcp(settings.smtp_host, settings.smtp_port)


def _scanner(settings):
    if not settings.clamav_host or not settings.clamav_port:
        return "ok", "configured"
    return _tcp(settings.clamav_host, settings.clamav_port)


def _agent(app):
    gateway = getattr(app.state, "agent_gateway", None)
    if gateway is None:
        return "degraded", "not wired"
    status = gateway.status()
    if status.get("available"):
        return "ok", "available"
    reason = status.get("reason")
    if reason == "probe_pending":
        # A periodic probe is in flight. The previous answer may still be
        # healthy, and the deterministic product is unaffected, so this is not
        # a degradation.
        return "ok", "checking"
    return "degraded", "unavailable"


def _probes(app):
    settings = app.state.settings
    return {
        "database": lambda: _database(app),
        "cache": lambda: _cache(settings, app),
        "object_storage": lambda: _storage(app),
        "email": lambda: _email(settings),
        "scanner": lambda: _scanner(settings),
        "agent": lambda: _agent(app),
    }


def _entry(check, status, detail):
    return {
        "name": check.name,
        "kind": check.kind,
        "required": check.required,
        "status": status,
        "detail": detail,
    }


def _probe_all(app):
    report: ProfileReport | None = getattr(app.state, "integration_report", None)
    if report is None:
        report = evaluate_profile(app.state.settings)

    probes = _probes(app)
    entries = []
    for check in report.checks:
        if not check.enabled:
            entries.append(_entry(check, "disabled", "not enabled for this profile"))
            continue
        if not check.configured:
            entries.append(
                _entry(
                    check,
                    "failed" if check.required else "skipped",
                    check.detail or "not configured",
                )
            )
            continue
        probe = probes.get(check.name)
        if probe is None:
            entries.append(_entry(check, "ok", "configured"))
            continue
        try:
            status, detail = probe()
        except Exception:
            # Never surface the exception: it can contain a DSN, key or hostname.
            status = "failed" if check.name in CRITICAL else "degraded"
            detail = "unreachable"
        entries.append(_entry(check, status, detail))

    if any(entry["status"] == "failed" for entry in entries):
        overall, http_status = "unavailable", 503
    elif any(entry["status"] == "degraded" for entry in entries):
        overall, http_status = "degraded", 200
    else:
        overall, http_status = "ok", 200

    return (
        {
            "status": overall,
            "profile": report.profile,
            "environment": report.environment,
            "checks": entries,
            "warnings": list(report.warnings),
        },
        http_status,
    )


def integration_health(app):
    """Return ``(payload, http_status)`` for the integrations health endpoint."""

    cached = getattr(app.state, "integration_health_cache", None)
    if cached is not None and monotonic() - cached[0] < _CACHE_TTL_SECONDS:
        return cached[1], cached[2]

    payload, http_status = _probe_all(app)
    app.state.integration_health_cache = (monotonic(), payload, http_status)
    return payload, http_status
