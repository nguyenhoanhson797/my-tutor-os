"""A phased handler's run raises: the dispatcher's outcome, its log, and what escapes.

The dispatcher records a handler crash as `worker_failed` through `fail_job` with retry on.
With attempts left, the job is requeued with a backoff (bounded retry, CONTRACTS.md:66).
On the last attempt the job ends `failed`. Both cases log the exception class and the
raising frames. The log never carries the exception message or its cause, because those can
hold draft course content. A failure to record the crash never escapes run_one, because a
recording error can carry SQL bound parameters in its own message.
"""

import logging
import traceback
from uuid import uuid4

from fastapi import APIRouter
import pytest
from sqlalchemy.exc import IntegrityError

from mytutoros.platform.context import ResolvedResource, ResourceRef
from mytutoros.platform.errors import PlatformError
from mytutoros.platform.identity.models import utcnow
from mytutoros.platform.identity.service import create_session, resolve_actor, signup
from mytutoros.platform.jobs import dispatcher
from mytutoros.platform.jobs.dispatcher import PhasedJobHandler, run_one
from mytutoros.platform.jobs.models import Job
from mytutoros.platform.jobs.service import JobHandler, WorkerScope, enqueue_job
from mytutoros.platform.operations.ledger import DeletionLedger
from mytutoros.platform.registry import PlatformRegistry

pytestmark = pytest.mark.integration

DISPATCHER_LOGGER = "mytutoros.platform.jobs.dispatcher"
THIS_FILE = "test_dispatcher_handler_typeerror.py"
DRAFT = "Learner-facing draft block text CONFIDENTIAL-7f3a"


class _CrashingRunHandler(PhasedJobHandler):
    """load succeeds; run has a programming error, not an authorization revocation."""

    def __init__(self, raises):
        self.raises = raises

    def load(self, session, lease):
        return {"input": "ok"}

    def run(self, loaded, lease):
        self.raises()

    def write(self, session, lease, outcome):
        raise AssertionError("write must not run after a crashed run")


def _type_error():
    raise TypeError("simulated handler bug in run")


def _chained_draft_error():
    try:
        raise ValueError(DRAFT)
    except ValueError as cause:
        raise PlatformError("validation_error", "Invalid draft blocks") from cause


def _message_draft_error():
    raise TypeError(f"bad block: {DRAFT}")


def _setup_crashing_job(pg_factory, tmp_path, max_attempts, raises=_type_error):
    ledger_path = tmp_path / "ledger"
    ledger_path.write_text("")
    ledger = DeletionLedger(ledger_path)
    registry = PlatformRegistry()
    with pg_factory.begin() as session:
        user, tenant = signup(session, "typeerror@example.test", "a valid long password", "Crash")
        _, token = create_session(session, user, tenant)
        actor = resolve_actor(session, token)
        ref = ResourceRef("course", uuid4(), tenant.id, user.id)
        registry.register_domain(
            "fixture",
            APIRouter(),
            {"course": lambda s, a, i: ResolvedResource(ref, frozenset({"course.edit"}))},
            {"test": JobHandler("course.edit", _CrashingRunHandler(raises))},
        )
        session.info["platform_registry"] = registry
        job = enqueue_job(session, actor, "test", ref, "typeerror")
        job.max_attempts = max_attempts
        job_id = job.id
    return registry, ledger, job_id


def _run(pg_factory, registry, ledger):
    return run_one(
        pg_factory, registry, WorkerScope("test", frozenset({"test"})), deletion_ledger=ledger
    )


def _run_crashing_job(pg_factory, tmp_path, max_attempts, raises=_type_error):
    registry, ledger, job_id = _setup_crashing_job(pg_factory, tmp_path, max_attempts, raises)
    assert _run(pg_factory, registry, ledger)
    with pg_factory() as session:
        return session.get(Job, job_id)


def _dispatcher_log(caplog):
    # The formatter includes any exc_info traceback, so this is what a handler would write.
    formatter = logging.Formatter("%(message)s")
    return "\n".join(
        formatter.format(record) for record in caplog.records if record.name == DISPATCHER_LOGGER
    )


def _unrecordable(*args, **kwargs):
    # A SQLAlchemy error's str() includes its bound parameters, so DRAFT is in its message.
    raise IntegrityError(
        "UPDATE platform_jobs SET state=%(state)s", {"state": DRAFT}, Exception("orig")
    )


def test_typeerror_on_the_last_attempt_fails_the_job_and_logs_its_class_and_frame(
    pg_factory, tmp_path, caplog
):
    caplog.set_level(logging.ERROR, logger=DISPATCHER_LOGGER)
    job = _run_crashing_job(pg_factory, tmp_path, max_attempts=1)
    assert job.state == "failed", f"job ended in {job.state!r}"
    assert job.error_code == "worker_failed"
    log = _dispatcher_log(caplog)
    assert "TypeError" in log, "the exception class must be logged"
    assert THIS_FILE in log, "a raising frame location must be logged"


@pytest.mark.parametrize(
    "raises, class_name",
    [(_chained_draft_error, "PlatformError"), (_message_draft_error, "TypeError")],
    ids=["cause_chain", "message"],
)
def test_draft_content_in_the_exception_never_reaches_the_log(
    pg_factory, tmp_path, caplog, raises, class_name
):
    caplog.set_level(logging.ERROR, logger=DISPATCHER_LOGGER)
    _run_crashing_job(pg_factory, tmp_path, max_attempts=1, raises=raises)
    log = _dispatcher_log(caplog)
    assert DRAFT not in log, "draft content must not be logged"
    assert "CONFIDENTIAL-7f3a" not in caplog.text
    assert class_name in log, "the exception class must be logged"
    assert THIS_FILE in log, "a raising frame location must be logged"


def test_typeerror_with_attempts_left_requeues_with_a_backoff_and_logs(
    pg_factory, tmp_path, caplog
):
    caplog.set_level(logging.ERROR, logger=DISPATCHER_LOGGER)
    job = _run_crashing_job(pg_factory, tmp_path, max_attempts=3)
    assert job.state == "queued"
    assert job.error_code == "worker_failed"
    assert job.attempt_count == 1
    assert job.available_at > utcnow()
    log = _dispatcher_log(caplog)
    assert "TypeError" in log, "the exception class must be logged"
    assert THIS_FILE in log, "a raising frame location must be logged"


def test_a_recording_failure_never_escapes_run_one_with_the_draft(
    pg_factory, tmp_path, caplog, monkeypatch
):
    caplog.set_level(logging.ERROR, logger=DISPATCHER_LOGGER)
    monkeypatch.setattr(dispatcher, "fail_job", _unrecordable)
    registry, ledger, job_id = _setup_crashing_job(pg_factory, tmp_path, max_attempts=1)
    escaped = None
    returned = None
    try:
        returned = _run(pg_factory, registry, ledger)
    except Exception as error:
        escaped = error
    if escaped is not None:
        # Failure detail for a red run: the escaping error would carry the handler's context.
        assert escaped.__context__ is None, "the escaping error must not chain the handler"
        assert DRAFT not in "".join(traceback.format_exception(escaped))
    assert escaped is None, "a recording error must not escape run_one"
    assert returned is True
    assert DRAFT not in caplog.text, "draft content from the recording error must not be logged"
    assert "IntegrityError" in _dispatcher_log(caplog), "the recording error's class must be logged"
    with pg_factory() as session:
        assert session.get(Job, job_id).state == "running"
