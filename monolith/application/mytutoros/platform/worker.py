"""PostgreSQL-authoritative product worker, with optional private AI host."""

import argparse
from concurrent.futures import FIRST_COMPLETED, ThreadPoolExecutor
from concurrent.futures import wait as futures_wait
import logging
import os
import threading
import time
from uuid import uuid4

from mytutoros.platform.database import session_scope
from mytutoros.platform.events.consumers.invites import process_pending_invite_emails
from mytutoros.platform.events.consumers.search import process_pending_release_indexes
from mytutoros.platform.identity.email import SmtpMailSender
from mytutoros.platform.jobs.dispatcher import claim_one, execute_lease, run_one
from mytutoros.platform.jobs.service import WorkerScope
from mytutoros.platform.search.course import index_missing_releases

logger = logging.getLogger(__name__)

# The consolidation scan reads every learner's recent evidence, so it runs at most this often.
CONSOLIDATION_QUEUE_SECONDS = 60
# A failed cycle is retried with a capped backoff: long enough that a database coming back is
# noticed, short enough that a local stack recovers without a restart.
RETRY_MAX_SECONDS = 30.0
# Idle claim cadence (item 479): an idle worker notices a queued job within this long,
# instead of up to a second later. The claim is one indexed SKIP LOCKED select, so the
# poll is cheap; the expired-lease scan that used to ride along with every claim is
# throttled to RECOVERY_INTERVAL_SECONDS instead.
IDLE_POLL_SECONDS = 0.1
RECOVERY_INTERVAL_SECONDS = 60.0
# Background maintenance (planner queueing, invite mail, release indexing) has its own
# loop and cadence, so a slow SMTP batch can never sit between a queued job and its claim.
MAINTENANCE_POLL_SECONDS = 5.0
# Bounded concurrent execution (item 479): claims are leased on short transactions and
# run on this many pool threads, each with its own sessions. SKIP LOCKED makes rival
# claims safe across threads and processes alike.
DEFAULT_WORKER_CONCURRENCY = 4
MAX_WORKER_CONCURRENCY = 16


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


def _recovery_due(app):
    """True once per RECOVERY_INTERVAL_SECONDS: the expired-lease scan is periodic.

    It used to run before every claim, authorizing every expired running job each
    time, so an idle worker paid it ten times a second once the idle poll dropped.
    """
    now = time.monotonic()
    last = getattr(app.state, "jobs_recovered_at", None)
    if last is None or now - last >= RECOVERY_INTERVAL_SECONDS:
        app.state.jobs_recovered_at = now
        return True
    return False


def _run_one(app, scope, ledger, recover):
    return run_one(
        app.state.session_factory,
        app.state.registry,
        scope,
        deletion_ledger=ledger,
        storage=app.state.storage,
        scanner=app.state.scanner,
        recover_expired=recover,
    )


def run_maintenance(app, ledger):
    """Planner/invite/index upkeep in its own transaction. Never claims a job."""
    from mytutoros.platform.events.consumers.planner import queue_pending_events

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


def run_cycle(app, scope):
    """One claim-first cycle: a queued job runs before any maintenance is considered.

    Maintenance used to precede the claim in the same cycle, so invite SMTP or a
    release-index batch could sit between a queued turn and its pickup for seconds.
    A job therefore always wins the cycle it is found in; maintenance fills only
    cycles that claimed nothing, then the claim is retried immediately, because the
    planner step may just have queued work.
    """
    ledger = app.state.operations.ledger
    ledger.require_ready()
    if _run_one(app, scope, ledger, _recovery_due(app)):
        return True
    run_maintenance(app, ledger)
    return _run_one(app, scope, ledger, _recovery_due(app))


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
            sleep(IDLE_POLL_SECONDS)


def _maintenance_loop(app, ledger):
    """Background upkeep on its own cadence, so it can never block a claim."""
    failures = 0
    while True:
        try:
            run_maintenance(app, ledger)
            failures = 0
            time.sleep(MAINTENANCE_POLL_SECONDS)
        except Exception as error:
            failures += 1
            delay = retry_delay(failures)
            logger.error(
                "Worker maintenance failed (%s); retrying in %.0fs", type(error).__name__, delay
            )
            time.sleep(delay)


def serve_concurrent(app, scope, *, concurrency=DEFAULT_WORKER_CONCURRENCY, sleep=time.sleep):
    """Claim on this thread, execute leases on a bounded pool (item 479).

    Claiming stays on short transactions; a long turn no longer occupies the claim
    path, so one user's generation cannot hold up every other queued job. Claim
    failures back off exactly like the sequential loop. On interrupt the pool is
    drained, so a claimed lease is never abandoned mid-run by an orderly stop.
    """
    ledger = app.state.operations.ledger
    executor = ThreadPoolExecutor(max_workers=concurrency, thread_name_prefix="platform-worker")
    in_flight = set()
    failures = 0
    try:
        while True:
            for future in {item for item in in_flight if item.done()}:
                in_flight.discard(future)
                try:
                    future.result()
                except Exception as error:
                    logger.error("Worker job execution record failed (%s)", type(error).__name__)
            if len(in_flight) >= concurrency:
                futures_wait(in_flight, timeout=0.5, return_when=FIRST_COMPLETED)
                continue
            try:
                lease = claim_one(
                    app.state.session_factory,
                    app.state.registry,
                    scope,
                    deletion_ledger=ledger,
                    storage=app.state.storage,
                    scanner=app.state.scanner,
                    recover_expired=_recovery_due(app),
                )
                failures = 0
            except Exception as error:
                failures += 1
                delay = retry_delay(failures)
                logger.error(
                    "Worker claim failed (%s); retrying in %.0fs", type(error).__name__, delay
                )
                sleep(delay)
                continue
            if lease is None:
                if in_flight:
                    futures_wait(in_flight, timeout=IDLE_POLL_SECONDS, return_when=FIRST_COMPLETED)
                else:
                    sleep(IDLE_POLL_SECONDS)
                continue
            in_flight.add(
                executor.submit(
                    execute_lease,
                    app.state.session_factory,
                    app.state.registry,
                    lease,
                    deletion_ledger=ledger,
                    storage=app.state.storage,
                    scanner=app.state.scanner,
                )
            )
    finally:
        executor.shutdown(wait=True)


def _concurrency_from_env():
    raw = os.environ.get("PLATFORM_WORKER_CONCURRENCY", "").strip()
    try:
        value = int(raw) if raw else DEFAULT_WORKER_CONCURRENCY
    except ValueError:
        value = DEFAULT_WORKER_CONCURRENCY
    return max(1, min(MAX_WORKER_CONCURRENCY, value))


def _warm_engine():
    """Pay the engine's cold imports at worker start, off the first turn's path.

    The first agent run in a fresh process used to import the deepagents stack (and,
    with tracing on, build the export client) inside that turn. Importing the same
    modules here, on a daemon thread, moves that one-time cost while the worker is
    still coming up. A failure only warns: the first real turn retries the import.
    """
    try:
        from mytutoros.platform.agent import (  # noqa: F401  # noqa: F401
            deepagents_runner,  # noqa: F401
            langgraph_runner,
            loop,
            navigation,
            proposals,
            surfaces,
            tools,
        )
        from mytutoros.platform.agent.tools import a2ui_tools  # noqa: F401
        from mytutoros.platform.agent.tracing import build_tracer
        from mytutoros.runtime.agentic.usage import UsageTracker  # noqa: F401

        build_tracer()
        logger.info("Worker engine warm-up complete")
    except Exception as error:
        logger.warning("Worker engine warm-up failed (%s)", type(error).__name__)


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
        if args.once:
            serve_forever(app, scope, once=True)
        else:
            threading.Thread(target=_warm_engine, daemon=True, name="engine-warm-up").start()
            ledger = app.state.operations.ledger
            threading.Thread(
                target=_maintenance_loop,
                args=(app, ledger),
                daemon=True,
                name="platform-maintenance",
            ).start()
            serve_concurrent(app, scope, concurrency=_concurrency_from_env())
    except KeyboardInterrupt:
        pass
    finally:
        from mytutoros.platform.agent.tracing import wait_for_tracer_flush

        wait_for_tracer_flush(timeout=10)
        bind = app.state.session_factory.kw.get("bind")
        if bind is not None:
            bind.dispose()


if __name__ == "__main__":
    main()
