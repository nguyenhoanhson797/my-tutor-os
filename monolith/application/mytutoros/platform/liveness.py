"""A cheap, bounded answer to "can this process reach its database?".

``/api/v1/health`` used to return ``{"status": "ok"}`` without touching anything, so every
compose healthcheck, ``deploy/local/home.py`` wait and ``mtos`` smoke check called a stack
with a dead database healthy. The check must stay cheap: one pooled ``SELECT 1``, a hard
deadline of about a second, and one answer reused for a few seconds, because three compose
probes every fifteen seconds must cost at most one query.

The probe runs in one daemon thread at a time. A database that accepts the connection and
never answers therefore cannot turn every poll into another blocked thread, and cannot hold
up interpreter shutdown the way a ThreadPoolExecutor worker would.
"""

import threading
from time import monotonic

from sqlalchemy import text

DEADLINE_SECONDS = 1.0
CACHE_SECONDS = 5.0


def _probe(session_factory):
    with session_factory() as session:
        session.execute(text("SELECT 1"))


def _start_probe(session_factory):
    outcome = {}

    def run():
        try:
            _probe(session_factory)
            outcome["ok"] = True
        except BaseException:  # noqa: BLE001 - the error class is not returned; it can hold a DSN
            outcome["ok"] = False

    thread = threading.Thread(target=run, name="liveness-probe", daemon=True)
    thread.start()
    return thread, outcome


def _probe_with_deadline(app):
    held = getattr(app.state, "liveness_probe", None)
    if held is None or not held[0].is_alive():
        held = _start_probe(app.state.session_factory)
        app.state.liveness_probe = held
    thread, outcome = held
    thread.join(timeout=DEADLINE_SECONDS)
    if thread.is_alive():
        # The same probe is still waiting: answer at once instead of starting another one.
        return False, f"no answer within {DEADLINE_SECONDS:.0f} s"
    return (True, "reachable") if outcome.get("ok") else (False, "unreachable")


def database_ready(app):
    """Return ``(ok, detail)`` for the database seam, reusing one answer for CACHE_SECONDS."""
    now = monotonic()
    cached = getattr(app.state, "liveness_cache", None)
    if cached is not None and now - cached[0] < CACHE_SECONDS:
        return cached[1], cached[2]
    ok, detail = _probe_with_deadline(app)
    app.state.liveness_cache = (now, ok, detail)
    return ok, detail
