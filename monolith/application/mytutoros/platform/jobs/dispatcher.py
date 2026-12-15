import logging
import traceback

from sqlalchemy import select

from mytutoros.platform.database import session_scope
from mytutoros.platform.errors import PlatformError
from mytutoros.platform.jobs.models import Job
from mytutoros.platform.jobs.service import (
    JobFailed,
    claim_job,
    complete_job,
    fail_job,
    notify_job_terminal,
    recover_expired_jobs,
)

# Errors a phase raises when its fresh authorization check no longer holds.
REVOKED_CODES = frozenset({"unauthenticated", "forbidden", "not_found"})
AUTHORIZATION_REVOKED = "authorization_revoked"

logger = logging.getLogger(__name__)


def _log_worker_failure(lease, failure):
    """Log the exception class and the raising frames, never its message or cause.

    A handler's message or chained cause can hold draft course content, and logger.exception
    would print both. Frame file, line and function name carry no content.
    """
    frames = ", ".join(
        f"{frame.filename}:{frame.lineno} in {frame.name}"
        for frame in traceback.extract_tb(failure.__traceback__)
    )
    logger.error(
        "Job %s (%s) failed in its worker: %s, raised at %s",
        lease.job_id,
        lease.kind,
        type(failure).__qualname__,
        frames or "no frame",
    )


class AuthorizationRevoked(Exception):
    """Raised by a phase that found the lease holder's access withdrawn."""


class _DiscardResults(Exception):
    def __init__(self, error_code=None):
        super().__init__(error_code)
        self.error_code = error_code


class PhasedJobHandler:
    """A job whose slow middle step must run outside any database transaction.

    ``load`` reads inputs in one transaction and must return detached plain data.
    ``run`` gets no session; it may heartbeat the lease in its own short
    transactions, and it raises ``AuthorizationRevoked`` if a heartbeat finds
    access withdrawn. ``write`` stores the outcome in a new transaction and must
    re-authorize, because access can be withdrawn while ``run`` is in progress.
    """

    def load(self, session, lease):
        raise NotImplementedError

    def run(self, loaded, lease):
        raise NotImplementedError

    def write(self, session, lease, outcome):
        raise NotImplementedError


def _mark_cancelled(session, lease, error_code):
    job = session.scalar(
        select(Job)
        .where(Job.id == lease.job_id)
        .with_for_update()
        .execution_options(populate_existing=True)
    )
    if job is None or job.state != "running" or job.lease_token != lease.lease_token:
        raise PlatformError("conflict", "Stale job lease") from None
    job.state = "cancelled"
    job.error_code = error_code
    job.result_ref = None
    job.lease_token = None
    job.lease_expires_at = None
    notify_job_terminal(session, lease.job_id)


def _bind_session(session, registry, deletion_ledger, storage, scanner, staged_objects):
    session.info.update(
        platform_registry=registry, platform_storage=storage, platform_scanner=scanner
    )
    session.info["deletion_ledger"] = deletion_ledger
    session.info["platform_staged_objects"] = staged_objects


def _resolve_staged_objects(factory, staged_objects):
    return staged_objects or getattr(factory, "kw", {}).get("info", {}).get(
        "platform_staged_objects"
    )


def claim_one(
    factory,
    registry,
    worker_scope,
    *,
    deletion_ledger,
    storage=None,
    scanner=None,
    staged_objects=None,
    recover_expired=True,
):
    """Claim the next runnable job and return its lease, or ``None`` when idle.

    Split from ``run_one`` (item 479) so a concurrent worker loop can claim in its
    own thread and execute leases on a bounded pool: claiming stays on the short
    transaction above, execution never holds it. ``recover_expired`` lets the caller
    run the expired-lease scan periodically instead of before every claim.
    """
    if deletion_ledger is None:
        raise RuntimeError("Worker requires external deletion authority")
    deletion_ledger.require_ready()
    staged_objects = _resolve_staged_objects(factory, staged_objects)
    with session_scope(factory) as session:
        _bind_session(session, registry, deletion_ledger, storage, scanner, staged_objects)
        if recover_expired:
            recover_expired_jobs(session)
        return claim_job(session, worker_scope)


def execute_lease(
    factory,
    registry,
    lease,
    *,
    deletion_ledger,
    storage=None,
    scanner=None,
    staged_objects=None,
):
    """Run one claimed lease to its recorded outcome. Always returns ``True``."""
    staged_objects = _resolve_staged_objects(factory, staged_objects)

    def bind(session):
        _bind_session(session, registry, deletion_ledger, storage, scanner, staged_objects)

    def cancel_for_revocation(lease):
        with session_scope(factory) as session:
            bind(session)
            _mark_cancelled(session, lease, AUTHORIZATION_REVOKED)

    failure = None
    try:
        handler = registry.job_handlers[lease.kind].handler
        phased = isinstance(handler, PhasedJobHandler)
        if phased:
            try:
                with session_scope(factory) as session:
                    bind(session)
                    loaded = handler.load(session, lease)
            except PlatformError as error:
                if error.code not in REVOKED_CODES:
                    raise
                cancel_for_revocation(lease)
                return True
            try:
                outcome = handler.run(loaded, lease)
            except AuthorizationRevoked:
                cancel_for_revocation(lease)
                return True

            def write(session):
                return handler.write(session, lease, outcome)
        else:

            def write(session):
                return handler(session, lease)

        with session_scope(factory) as session:
            bind(session)
            try:
                with session.begin_nested():
                    try:
                        result = write(session)
                    except PlatformError as error:
                        if not phased or error.code not in REVOKED_CODES:
                            raise
                        raise _DiscardResults(AUTHORIZATION_REVOKED) from error
                    completed = complete_job(session, lease, result)
                    if completed.state != "succeeded":
                        # Only a failed authorization check sets this code; a plain
                        # cancel request ends the job without naming a revocation.
                        code = completed.error_code
                        raise _DiscardResults(
                            AUTHORIZATION_REVOKED if code == AUTHORIZATION_REVOKED else None
                        )
            except _DiscardResults as discard:
                # All handler writes roll back, while cancellation remains durable.
                _mark_cancelled(session, lease, discard.error_code)
    except Exception as exc:
        failure = exc
    # Recording runs after the except clause, so a recording error does not chain the
    # handler's exception, and it is caught here so no recording error escapes run_one.
    if failure is not None:
        if isinstance(failure, JobFailed):
            # The handler finished and decided the outcome. It is not retried: the same work
            # would run again and spend again, and the rows already carry the failure.
            logger.info("Job %s (%s) ended failed: %s", lease.job_id, lease.kind, failure.code)
        else:
            _log_worker_failure(lease, failure)
        try:
            with session_scope(factory) as session:
                bind(session)
                if isinstance(failure, JobFailed):
                    fail_job(session, lease, failure.code, retry=False)
                else:
                    fail_job(session, lease, "worker_failed")
        except Exception as recording:
            # A conflict means another worker holds the lease, which is expected.
            if not (isinstance(recording, PlatformError) and recording.code == "conflict"):
                logger.error(
                    "Job %s (%s) failure could not be recorded: %s",
                    lease.job_id,
                    lease.kind,
                    type(recording).__qualname__,
                )
    return True


def run_one(
    factory,
    registry,
    worker_scope,
    *,
    deletion_ledger,
    storage=None,
    scanner=None,
    staged_objects=None,
    recover_expired=True,
):
    """Claim one job and run it inline. ``False`` means the queue was idle."""
    lease = claim_one(
        factory,
        registry,
        worker_scope,
        deletion_ledger=deletion_ledger,
        storage=storage,
        scanner=scanner,
        staged_objects=staged_objects,
        recover_expired=recover_expired,
    )
    if lease is None:
        return False
    return execute_lease(
        factory,
        registry,
        lease,
        deletion_ledger=deletion_ledger,
        storage=storage,
        scanner=scanner,
        staged_objects=staged_objects,
    )
