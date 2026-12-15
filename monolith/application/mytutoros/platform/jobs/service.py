from dataclasses import dataclass
from datetime import timedelta
from uuid import UUID, uuid4

from sqlalchemy import select, text
from sqlalchemy.dialects.postgresql import insert

from mytutoros.platform.context import ResourceRef
from mytutoros.platform.errors import PlatformError
from mytutoros.platform.events.outbox import request_digest
from mytutoros.platform.identity.models import utcnow
from mytutoros.platform.identity.service import actor_for_user
from mytutoros.platform.jobs.models import Job
from mytutoros.platform.permissions import authorize


@dataclass(frozen=True)
class JobHandler:
    action: str
    handler: object


@dataclass(frozen=True)
class WorkerScope:
    worker_id: str
    kinds: frozenset[str]
    tenant_ids: frozenset[UUID] | None = None


@dataclass(frozen=True)
class JobLease:
    job_id: UUID
    lease_token: UUID
    actor: object
    resource: ResourceRef
    payload: dict
    kind: str


@dataclass(frozen=True)
class RecoveryReport:
    requeued: int
    failed: int
    cancelled: int


class JobFailed(Exception):
    """A handler finished its work but the job must be recorded failed with this code.

    Unlike an unexpected exception, the handler has already decided the outcome and the job is
    not retried: retrying would repeat the same work and spend again. The dispatcher records it
    with ``fail_job(..., retry=False)``.
    """

    def __init__(self, code: str):
        super().__init__(code)
        self.code = code


# A job reaching a terminal state notifies its id here, queued inside the same
# transaction so delivery happens exactly at commit (item 479). The agent task
# stream listens on this channel alongside ``mtos_task_events`` so ``stream_done``
# is pushed promptly instead of waiting out the reader's fallback poll.
JOB_DONE_NOTIFY_CHANNEL = "mtos_job_done"


def notify_job_terminal(session, job_id):
    """Queue a wake-up for streams waiting on this job's terminal state.

    Queued with ``pg_notify`` inside the caller's transaction: a rollback delivers
    nothing, a commit delivers within milliseconds. Non-PostgreSQL dialects (local
    test doubles) skip quietly and their readers keep the poll fallback.
    """
    bind = session.get_bind() if hasattr(session, "get_bind") else None
    if bind is None or bind.dialect.name != "postgresql":
        return
    session.execute(
        text("SELECT pg_notify(:channel, :payload)"),
        {"channel": JOB_DONE_NOTIFY_CHANNEL, "payload": str(job_id)},
    )


def _resource(job):
    return ResourceRef(
        job.resource_kind, job.resource_id, job.resource_tenant_id, job.resource_owner_id
    )


def _authorize_job(session, job):
    actor = actor_for_user(session, job.actor_id, job.tenant_id, job.session_id)
    definition = session.info["platform_registry"].job_handlers.get(job.kind)
    if definition is None:
        raise PlatformError("forbidden")
    authorize(session, actor, definition.action, _resource(job))
    return actor


def enqueue_job(transaction, actor, kind, resource_ref, idempotency_key, payload=None):
    definition = transaction.info["platform_registry"].job_handlers.get(kind)
    if definition is None or not idempotency_key or len(idempotency_key) > 128:
        raise PlatformError("validation_error")
    authorize(transaction, actor, definition.action, resource_ref)
    payload = payload or {}
    digest = request_digest([kind, resource_ref, payload])
    transaction.execute(
        insert(Job)
        .values(
            tenant_id=actor.tenant_id,
            actor_id=actor.user_id,
            session_id=actor.session_id,
            kind=kind,
            resource_kind=resource_ref.kind,
            resource_id=resource_ref.id,
            resource_tenant_id=resource_ref.tenant_id,
            resource_owner_id=resource_ref.owner_id,
            idempotency_key=idempotency_key,
            request_digest=digest,
            payload=payload,
        )
        .on_conflict_do_nothing(index_elements=["tenant_id", "actor_id", "kind", "idempotency_key"])
    )
    job = transaction.scalar(
        select(Job).where(
            Job.tenant_id == actor.tenant_id,
            Job.actor_id == actor.user_id,
            Job.kind == kind,
            Job.idempotency_key == idempotency_key,
        )
    )
    if job.request_digest != digest:
        raise PlatformError("idempotency_conflict")
    return job


def get_job(transaction, actor, job_id):
    job = transaction.get(Job, job_id)
    if not job or job.actor_id != actor.user_id or job.tenant_id != actor.tenant_id:
        raise PlatformError("not_found")
    _authorize_job(transaction, job)
    return job


def claim_job(transaction, worker_scope, job_id=None, lease_seconds=60):
    if not 1 <= lease_seconds <= 900:
        raise PlatformError("validation_error")
    query = select(Job).where(
        Job.state == "queued", Job.available_at <= utcnow(), Job.kind.in_(worker_scope.kinds)
    )
    if job_id:
        query = query.where(Job.id == job_id)
    if worker_scope.tenant_ids is not None:
        query = query.where(Job.tenant_id.in_(worker_scope.tenant_ids))
    # A head job that can never run (access revoked, cancel requested, retries
    # exhausted) is put terminal and the next candidate is tried in the same call,
    # instead of making the caller sleep and re-run every pre-claim step first.
    # Each rejected head leaves ``queued``, so the loop always makes progress.
    while True:
        job = transaction.scalar(
            query.order_by(Job.created_at).limit(1).with_for_update(skip_locked=True)
        )
        if job is None:
            return None
        try:
            actor = _authorize_job(transaction, job)
        except PlatformError:
            job.state = "cancelled"
            job.error_code = "authorization_revoked"
            notify_job_terminal(transaction, job.id)
            continue
        if job.cancel_requested_at:
            job.state = "cancelled"
            notify_job_terminal(transaction, job.id)
            continue
        if job.attempt_count >= job.max_attempts:
            job.state = "failed"
            job.error_code = "retry_exhausted"
            notify_job_terminal(transaction, job.id)
            continue
        break
    job.state = "running"
    job.attempt_count += 1
    job.lease_token = uuid4()
    job.lease_expires_at = utcnow() + timedelta(seconds=lease_seconds)
    transaction.flush()
    return JobLease(job.id, job.lease_token, actor, _resource(job), dict(job.payload), job.kind)


def _leased(transaction, lease):
    job = transaction.scalar(select(Job).where(Job.id == lease.job_id).with_for_update())
    if (
        not job
        or job.state != "running"
        or job.lease_token != lease.lease_token
        or job.lease_expires_at <= utcnow()
    ):
        raise PlatformError("conflict", "Stale job lease")
    return job


def complete_job(transaction, lease, result_ref=None):
    job = _leased(transaction, lease)
    try:
        _authorize_job(transaction, job)
    except PlatformError:
        job.state = "cancelled"
        job.error_code = "authorization_revoked"
        notify_job_terminal(transaction, job.id)
        return job
    job.state = "cancelled" if job.cancel_requested_at else "succeeded"
    job.result_ref = result_ref if job.state == "succeeded" else None
    job.lease_token = None
    job.lease_expires_at = None
    notify_job_terminal(transaction, job.id)
    return job


def fail_job(transaction, lease, error_code="worker_failed", retry=True):
    job = _leased(transaction, lease)
    if job.cancel_requested_at:
        # A requested cancel ends the job without naming a worker error.
        job.state = "cancelled"
        job.error_code = None
    elif retry and job.attempt_count < job.max_attempts:
        job.error_code = error_code[:80]
        job.state = "queued"
        job.available_at = utcnow() + timedelta(seconds=2**job.attempt_count)
    else:
        job.error_code = error_code[:80]
        job.state = "failed"
    job.lease_token = None
    job.lease_expires_at = None
    if job.state in {"failed", "cancelled"}:
        notify_job_terminal(transaction, job.id)
    return job


def heartbeat_job(transaction, lease, lease_seconds=60):
    if not 1 <= lease_seconds <= 900:
        raise PlatformError("validation_error")
    job = _leased(transaction, lease)
    _authorize_job(transaction, job)
    if job.cancel_requested_at:
        raise PlatformError("conflict", "Job cancellation requested")
    job.lease_expires_at = utcnow() + timedelta(seconds=lease_seconds)
    return job


def cancel_job(transaction, actor, job_id):
    job = get_job(transaction, actor, job_id)
    if job.state in {"queued", "running"}:
        job.cancel_requested_at = utcnow()
        if job.state == "queued":
            job.state = "cancelled"
            notify_job_terminal(transaction, job.id)
    return job


def recover_expired_jobs(transaction, now=None):
    now = now or utcnow()
    counts = {"queued": 0, "failed": 0, "cancelled": 0}
    jobs = transaction.scalars(
        select(Job)
        .where(Job.state == "running", Job.lease_expires_at <= now)
        .with_for_update(skip_locked=True)
    ).all()
    for job in jobs:
        try:
            _authorize_job(transaction, job)
            job.state = (
                "cancelled"
                if job.cancel_requested_at
                else "queued"
                if job.attempt_count < job.max_attempts
                else "failed"
            )
        except PlatformError:
            job.state = "cancelled"
            job.error_code = "authorization_revoked"
        job.lease_token = None
        job.lease_expires_at = None
        job.available_at = now
        if job.state in {"failed", "cancelled"}:
            notify_job_terminal(transaction, job.id)
        counts[job.state] += 1
    return RecoveryReport(counts["queued"], counts["failed"], counts["cancelled"])
