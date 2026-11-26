"""PostgreSQL-authoritative product worker, with optional private AI host."""

import argparse
import logging
import time
from uuid import uuid4

from mytutoros.platform.database import session_scope
from mytutoros.platform.events.consumers.invites import process_pending_invite_emails
from mytutoros.platform.events.consumers.search import process_pending_release_indexes
from mytutoros.platform.identity.email import SmtpMailSender
from mytutoros.platform.jobs.dispatcher import run_one
from mytutoros.platform.jobs.service import WorkerScope
from mytutoros.platform.search.course import index_missing_releases

logger = logging.getLogger(__name__)

# The consolidation scan reads every learner's recent evidence, so it runs at most this often.
CONSOLIDATION_QUEUE_SECONDS = 60
# A failed cycle is retried with a capped backoff: long enough that a database coming back is
# noticed, short enough that a local stack recovers without a restart.
RETRY_MAX_SECONDS = 30.0


def retry_delay(failures):
    """Seconds to wait before the next cycle after ``failures`` consecutive failures."""
    return min(RETRY_MAX_SECONDS, float(2 ** (failures - 1)))


def _queue_consolidations(app, ledger):
    """Queue memory consolidation jobs in their own transaction, so a failure here never
    rolls back the planner or invite work of the same cycle."""
    from mytutoros.platform.memory.consolidation import queue_consolidations

    now = time.monotonic()
    last = getattr(app.state, "consolidations_queued_at", None)
    if last is not None and now - last < CONSOLIDATION_QUEUE_SECONDS:
        return
    app.state.consolidations_queued_at = now
    try:
        with session_scope(app.state.session_factory) as session:
            session.info.update(
                platform_registry=app.state.registry,
                platform_storage=app.state.storage,
                platform_scanner=app.state.scanner,
            )
            session.info["deletion_ledger"] = ledger
            queue_consolidations(session)
    except Exception as error:
        # The class name only: a database error message can echo learner data.
        logger.error("Memory consolidations were not queued: %s", type(error).__name__)


def run_cycle(app, scope):
    from mytutoros.platform.events.consumers.planner import queue_pending_events

    ledger = app.state.operations.ledger
    ledger.require_ready()
    with session_scope(app.state.session_factory) as session:
        session.info.update(
            platform_registry=app.state.registry,
            platform_storage=app.state.storage,
            platform_scanner=app.state.scanner,
        )
        session.info["deletion_ledger"] = ledger
        queue_pending_events(session)
        process_pending_invite_emails(
            session, app.state.settings, SmtpMailSender(app.state.settings)
        )
        process_pending_release_indexes(session)
        index_missing_releases(session)
    _queue_consolidations(app, ledger)
    return run_one(
        app.state.session_factory,
        app.state.registry,
        scope,
        deletion_ledger=ledger,
        storage=app.state.storage,
        scanner=app.state.scanner,
    )


def serve_forever(app, scope, *, once=False, cycle=None, sleep=time.sleep):
    """Run job cycles until interrupted, surviving a cycle that raises.

    Nothing supervises a local worker: when a cycle raised, the process ended and every
    queued job waited for a human to run `mtos restart`. A database that is restarting,
    a full disk or a consumer bug is transient, so the loop logs the exception class and
    retries with a capped backoff instead of exiting. Only the class name is logged: a
    database error message can echo a DSN or learner rows.
    """
    cycle = cycle or run_cycle
    failures = 0
    while True:
        try:
            worked = cycle(app, scope)
            failures = 0
        except Exception as error:
            failures += 1
            if once:
                raise
            delay = retry_delay(failures)
            logger.error("Worker cycle failed (%s); retrying in %.0fs", type(error).__name__, delay)
            sleep(delay)
            continue
        if once:
            return
        if not worked:
            sleep(1)


def main(agent_gateway=None):
    parser = argparse.ArgumentParser(description="Run authorized platform jobs")
    parser.add_argument("--once", action="store_true")
    args = parser.parse_args()
    from mytutoros.platform.agent.router import register as agent
    from mytutoros.platform.app import create_app
    from mytutoros.platform.planner.router import register as planner

    app = create_app(agent_gateway=agent_gateway)
    if "planner" not in app.state.registry.domains:
        planner(app.state.registry)
    if "agent" not in app.state.registry.domains:
        agent(
            app.state.registry,
            factory=app.state.session_factory,
            storage=app.state.storage,
            scanner=app.state.scanner,
            deletion_ledger=app.state.operations.ledger,
        )
    scope = WorkerScope("platform-" + uuid4().hex, frozenset(app.state.registry.job_handlers))
    try:
        serve_forever(app, scope, once=args.once)
    except KeyboardInterrupt:
        pass
    finally:
        bind = app.state.session_factory.kw.get("bind")
        if bind is not None:
            bind.dispose()


if __name__ == "__main__":
    main()
