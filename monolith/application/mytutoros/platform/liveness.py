"""A cheap, bounded answer to "can this process reach its database?".

``/api/v1/ready`` uses this for its database check, and ``/api/v1/health/integrations``
uses it for the detailed seam report. The probe must stay cheap: one ``SELECT 1``, a hard
deadline of about a second, and one answer reused for a few seconds, because three compose
probes every fifteen seconds must cost at most one query.

Three things stop a stalled database from turning this into a stuck probe:

* the probe runs on its own tiny engine (one connection, no overflow, a sub-second pool
  checkout, a two second connect timeout and a two second ``statement_timeout``), so it
  never queues behind application traffic and cannot inherit the application pool's thirty
  second checkout wait. The application pool keeps its own defaults: bounding it is a
  separate decision.
* the probe runs in one daemon thread at a time, so a database that accepts a connection
  and never answers cannot turn every poll into another blocked thread, and cannot hold up
  interpreter shutdown the way a ThreadPoolExecutor worker would.
* an answer that never arrived is *inconclusive*, not a failure. It is reused for
  ``INCONCLUSIVE_SECONDS`` instead of the full cache window, so one missed deadline cannot
  report a healthy database as down for as long as the cache lives.
"""

import threading
from time import monotonic

from sqlalchemy import text
from sqlalchemy.exc import TimeoutError as PoolTimeoutError

from mytutoros.platform.database import make_engine, make_session_factory

DEADLINE_SECONDS = 1.0
CACHE_SECONDS = 5.0
INCONCLUSIVE_SECONDS = 1.0

PROBE_POOL_SIZE = 1
PROBE_POOL_TIMEOUT_SECONDS = 0.75
PROBE_CONNECT_TIMEOUT_SECONDS = 2
PROBE_STATEMENT_TIMEOUT_MS = 2000


def _probe_connect_args():
    """Connection settings for the probe's own engine, never the application's."""
    return {
        "connect_timeout": PROBE_CONNECT_TIMEOUT_SECONDS,
        # An accepted connection that goes quiet is the one wait a client cannot bound on
        # its own, so the server is told to cancel the statement for us. Joining the flag and
        # the value avoids whitespace splitting in the libpq options string.
        "options": f"-cstatement_timeout={PROBE_STATEMENT_TIMEOUT_MS}",
    }


def make_probe_engine(database_url):
    """A dedicated one-connection engine for the probe only.

    ``pool_timeout`` stays below ``DEADLINE_SECONDS`` so a checkout that cannot be
    satisfied resolves inside the deadline instead of outliving it.
    """
    return make_engine(
        database_url,
        pool_size=PROBE_POOL_SIZE,
        max_overflow=0,
        pool_timeout=PROBE_POOL_TIMEOUT_SECONDS,
        connect_args=_probe_connect_args(),
    )


def _postgres_url(session_factory):
    """The engine URL when this factory is bound to PostgreSQL, else ``None``.

    An injected factory (SQLite in tests, a fake object, a caller's own) has no URL worth a
    second pool, so that factory is probed directly instead.
    """
    bind = getattr(session_factory, "kw", {}).get("bind")
    url = getattr(bind, "url", None)
    if url is None or url.get_backend_name() != "postgresql":
        return None
    return url


def _probe_factory(app):
    """The factory the probe asks. It is never the application's pool when that is possible."""
    provided = getattr(app.state, "database_probe", None)
    if provided is not None:
        return provided

    target = getattr(app.state, "liveness_probe_target", None)
    if target is not None:
        return target[1]

    factory = getattr(app.state, "session_factory", None)
    url = _postgres_url(factory) if factory is not None else None
    if url is None:
        return factory

    engine = make_probe_engine(url)
    resolved = make_session_factory(engine)
    # One target per app, so two polls cannot build two pools; the engine is kept next to
    # the factory so it can be disposed with the app.
    app.state.liveness_probe_target = (engine, resolved)
    return resolved


def _probe(session_factory):
    with session_factory() as session:
        session.execute(text("SELECT 1"))


def _start_probe(session_factory):
    outcome = {}

    def run():
        try:
            _probe(session_factory)
            outcome["ok"] = True
        except PoolTimeoutError:
            # Our own probe connection was still busy. That is not an answer about the
            # database, so it must not be reported as one.
            outcome["ok"] = None
        except BaseException:  # noqa: BLE001 - the error class is not returned; it can hold a DSN
            outcome["ok"] = False

    thread = threading.Thread(target=run, name="liveness-probe", daemon=True)
    thread.start()
    return thread, outcome


def _probe_with_deadline(app):
    """Return ``(ok, detail)``; ``ok is None`` means no answer arrived inside the deadline."""
    held = getattr(app.state, "liveness_probe", None)
    if held is None or not held[0].is_alive():
        held = _start_probe(_probe_factory(app))
        app.state.liveness_probe = held
    thread, outcome = held
    thread.join(timeout=DEADLINE_SECONDS)
    if thread.is_alive():
        # The same probe is still waiting: answer at once instead of starting another one.
        return None, f"no answer within {DEADLINE_SECONDS:.0f} s"
    ok = outcome.get("ok")
    if ok is True:
        return True, "reachable"
    if ok is False:
        return False, "unreachable"
    return None, "no answer in time"


def database_ready(app):
    """Return ``(ok, detail)``; ``ok is None`` means the probe did not answer in time.

    A confirmed answer is reused for ``CACHE_SECONDS``. An inconclusive one is reused for
    ``INCONCLUSIVE_SECONDS`` only: a timeout is not the same fact as an unreachable
    database, and caching it as one is what makes a missed deadline outlive the stall.

    A confirmed failure is never replaced by an inconclusive answer: it stands until a
    later probe confirms recovery, so a sparse poll cannot turn "unreachable" back into
    "unknown" without evidence.
    """
    now = monotonic()
    cached = getattr(app.state, "liveness_cache", None)
    if cached is not None:
        ttl = CACHE_SECONDS if cached[1] is not None else INCONCLUSIVE_SECONDS
        if now - cached[0] < ttl:
            return cached[1], cached[2]
    ok, detail = _probe_with_deadline(app)
    if ok is None and cached is not None and cached[1] is False:
        # Nothing has confirmed recovery, so the last confirmed answer still stands.
        return cached[1], cached[2]
    app.state.liveness_cache = (now, ok, detail)
    return ok, detail
