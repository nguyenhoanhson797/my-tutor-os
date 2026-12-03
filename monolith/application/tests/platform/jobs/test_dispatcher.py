from uuid import uuid4

from fastapi import APIRouter
import pytest
from sqlalchemy import select

from mytutoros.platform.context import ResolvedResource, ResourceRef
from mytutoros.platform.identity.models import User, utcnow
from mytutoros.platform.identity.service import create_session, resolve_actor, signup
from mytutoros.platform.jobs.dispatcher import PhasedJobHandler, run_one
from mytutoros.platform.jobs.models import Job
from mytutoros.platform.jobs.service import JobFailed, JobHandler, WorkerScope, enqueue_job
from mytutoros.platform.registry import PlatformRegistry

pytestmark = pytest.mark.integration


def test_revocation_during_handler_rolls_back_results(pg_factory, tmp_path):
    from mytutoros.platform.operations.ledger import DeletionLedger

    ledger_path = tmp_path / "ledger"
    ledger_path.write_text("")
    ledger = DeletionLedger(ledger_path)
    registry = PlatformRegistry()
    with pg_factory.begin() as session:
        user, tenant = signup(session, "dispatch@example.test", "a valid long password", "Before")
        auth, token = create_session(session, user, tenant)
        actor = resolve_actor(session, token)
        ref = ResourceRef("course", uuid4(), tenant.id, user.id)

        def handler(transaction, lease):
            current = transaction.get(User, lease.actor.user_id)
            current.display_name = "Result must not persist"
            current.deleted_at = utcnow()
            transaction.flush()
            return {"id": "generated"}

        registry.register_domain(
            "fixture",
            APIRouter(),
            {"course": lambda s, a, i: ResolvedResource(ref, frozenset({"course.edit"}))},
            {"test": JobHandler("course.edit", handler)},
        )
        session.info["platform_registry"] = registry
        job = enqueue_job(session, actor, "test", ref, "one")
        user_id, job_id = user.id, job.id
    assert run_one(
        pg_factory, registry, WorkerScope("test", frozenset({"test"})), deletion_ledger=ledger
    )
    with pg_factory() as session:
        assert session.get(User, user_id).display_name == "Before"
        assert session.get(Job, job_id).state == "cancelled"


class _TerminalFailureJob(PhasedJobHandler):
    """A build-shaped job whose run decided the work failed outright."""

    def load(self, session, lease):
        return {}

    def run(self, loaded, lease):
        raise JobFailed("course_build_failed")

    def write(self, session, lease, outcome):
        raise AssertionError("write must not run after a terminal failure")


def test_a_terminal_failure_records_its_code_once_and_is_not_retried(pg_factory, tmp_path):
    from mytutoros.platform.operations.ledger import DeletionLedger

    ledger_path = tmp_path / "ledger"
    ledger_path.write_text("")
    ledger = DeletionLedger(ledger_path)
    registry = PlatformRegistry()
    with pg_factory.begin() as session:
        user, tenant = signup(session, "terminal@example.test", "a valid long password", "Term")
        _, token = create_session(session, user, tenant)
        actor = resolve_actor(session, token)
        ref = ResourceRef("course", uuid4(), tenant.id, user.id)
        registry.register_domain(
            "fixture",
            APIRouter(),
            {"course": lambda s, a, i: ResolvedResource(ref, frozenset({"course.edit"}))},
            {"test": JobHandler("course.edit", _TerminalFailureJob())},
        )
        session.info["platform_registry"] = registry
        job = enqueue_job(session, actor, "test", ref, "terminal")
        job.max_attempts = 3
        job_id = job.id
    assert run_one(
        pg_factory, registry, WorkerScope("test", frozenset({"test"})), deletion_ledger=ledger
    )
    with pg_factory() as session:
        job = session.get(Job, job_id)
        assert job.state == "failed"
        assert job.error_code == "course_build_failed"
        assert job.attempt_count == 1, "a decided failure must not be retried"
