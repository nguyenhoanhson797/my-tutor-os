from datetime import timedelta
from uuid import uuid4

from fastapi import APIRouter
import pytest
from sqlalchemy import select

from mytutoros.platform.context import ResolvedResource, ResourceRef
from mytutoros.platform.errors import PlatformError
from mytutoros.platform.identity.models import utcnow
from mytutoros.platform.identity.service import create_session, resolve_actor, signup
from mytutoros.platform.jobs.models import Job
from mytutoros.platform.jobs.service import (
    JobHandler,
    WorkerScope,
    claim_job,
    complete_job,
    enqueue_job,
    get_job,
    recover_expired_jobs,
)

pytestmark = pytest.mark.integration


def test_duplicate_rollback_lease_fence_and_deleted_subject(pg_session):
    session = pg_session
    user, tenant = signup(session, "jobs@example.test", "a valid long password", "Jobs")
    auth, token = create_session(session, user, tenant)
    actor = resolve_actor(session, token)
    ref = ResourceRef("course", uuid4(), tenant.id, user.id)
    registry = session.info["platform_registry"]
    registry.register_domain(
        "fixture",
        APIRouter(),
        {"course": lambda s, a, i: ResolvedResource(ref, frozenset({"course.edit"}))},
        {"test": JobHandler("course.edit", None)},
    )
    first = enqueue_job(session, actor, "test", ref, "one", {"id": str(ref.id)})
    assert enqueue_job(session, actor, "test", ref, "one", {"id": str(ref.id)}).id == first.id
    with pytest.raises(PlatformError) as mismatch:
        enqueue_job(session, actor, "test", ref, "one", {"id": "different"})
    assert mismatch.value.code == "idempotency_conflict"
    scope = WorkerScope("test", frozenset({"test"}))
    lease = claim_job(session, scope, first.id)
    assert lease is not None
    first.lease_expires_at = utcnow() - timedelta(seconds=1)
    session.flush()
    assert recover_expired_jobs(session).requeued == 1
    second = claim_job(session, scope, first.id)
    with pytest.raises(PlatformError):
        complete_job(session, lease, {"id": "stale"})
    user.deleted_at = utcnow()
    session.flush()
    assert complete_job(session, second, {"id": "result"}).state == "cancelled"
    session.rollback()
    assert session.scalar(select(Job.id)) is None


def test_claim_skips_a_retry_exhausted_head_and_claims_the_next(pg_session):
    # Item 479: a head job that can never run is put terminal and the next candidate
    # claimed in the same call, instead of costing the worker a sleep plus a full
    # maintenance pass before the next attempt.
    session = pg_session
    user, tenant = signup(session, "jobs2@example.test", "a valid long password", "Jobs Two")
    _auth, token = create_session(session, user, tenant)
    actor = resolve_actor(session, token)
    ref = ResourceRef("course", uuid4(), tenant.id, user.id)
    registry = session.info["platform_registry"]
    registry.register_domain(
        "fixture",
        APIRouter(),
        {"course": lambda s, a, i: ResolvedResource(ref, frozenset({"course.edit"}))},
        {"test": JobHandler("course.edit", None)},
    )
    first = enqueue_job(session, actor, "test", ref, "head", {"id": str(ref.id)})
    second = enqueue_job(session, actor, "test", ref, "next", {"id": str(ref.id)})
    session.flush()
    first.created_at = utcnow() - timedelta(minutes=1)
    first.attempt_count = first.max_attempts
    session.flush()

    lease = claim_job(session, WorkerScope("test", frozenset({"test"})))

    assert lease is not None
    assert lease.job_id == second.id
    exhausted = session.get(Job, first.id)
    assert exhausted.state == "failed"
    assert exhausted.error_code == "retry_exhausted"
