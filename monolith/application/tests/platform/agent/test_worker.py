"""Real PostgreSQL wiring protects ledger injection and result fencing."""

from types import SimpleNamespace
from uuid import UUID

import pytest

from mytutoros.platform.agent import tasks
from mytutoros.platform.agent.router import register
from mytutoros.platform.config import PlatformSettings
from mytutoros.platform.errors import PlatformError
from mytutoros.platform.jobs.service import WorkerScope
from mytutoros.platform.worker import run_cycle
from tests.platform.agent.test_tasks import prepare


class OfflineGateway:
    """Only a test boundary, never registered by the shipped application."""

    from mytutoros.platform.agent.policy import AgentPolicy

    policy = AgentPolicy(enabled=True)

    def require_available(self):
        pass

    def run(self, actor, task_type, context, prompt, submission_id, pulse, emit=None, guard=None):
        pulse()
        return (
            {"text": "Fixture result"},
            {"total_tokens": 10, "total_cost_usd": 0},
            {"fixture": True},
        )


def test_pg_worker_cycle_heartbeats_and_stores_result(planner_db, pg_factory):
    session, actor, _, inputs, _ = prepare(planner_db)
    registry = session.info["platform_registry"]
    ledger = session.info["deletion_ledger"]
    gateway = OfflineGateway()
    # Replace our own unexecuted handler, preserving the same domain registry.
    from mytutoros.platform.jobs.service import JobHandler

    registry.job_handlers[tasks.JOB_KIND] = JobHandler(
        "agent.run", tasks.task_handler(gateway, pg_factory, registry, deletion_ledger=ledger)
    )
    task = tasks.start_task(session, actor, "tutor", inputs, "worker", gateway)
    session.commit()
    app = SimpleNamespace(
        state=SimpleNamespace(
            session_factory=pg_factory,
            registry=registry,
            storage=None,
            scanner=None,
            settings=PlatformSettings(),
            operations=SimpleNamespace(ledger=ledger),
        )
    )
    assert run_cycle(app, WorkerScope("test", frozenset({tasks.JOB_KIND})))
    session.expire_all()
    result = tasks.get_task(session, actor, UUID(task["id"]))
    assert result["state"] == "succeeded"
    assert result["output"] == {"text": "Fixture result"}


def test_pg_worker_requires_ledger_and_suppresses_deleted_subject(planner_db, pg_factory):
    session, actor, _, inputs, gateway = prepare(planner_db)
    registry = session.info["platform_registry"]
    ledger = session.info["deletion_ledger"]
    task = tasks.start_task(session, actor, "tutor", inputs, "deleted", gateway)
    session.commit()
    app = SimpleNamespace(
        state=SimpleNamespace(
            session_factory=pg_factory,
            registry=registry,
            storage=None,
            scanner=None,
            settings=PlatformSettings(),
            operations=SimpleNamespace(ledger=ledger),
        )
    )
    ledger.append(actor.user_id)
    assert not run_cycle(app, WorkerScope("test", frozenset({tasks.JOB_KIND})))
    from mytutoros.platform.jobs.models import Job

    session.expire_all()
    assert session.get(Job, UUID(task["job_id"])).state == "cancelled"
    ledger.path.unlink()
    with pytest.raises(RuntimeError):
        run_cycle(app, WorkerScope("test", frozenset({tasks.JOB_KIND})))


def test_pg_cancelled_execution_discards_result(planner_db, pg_factory):
    session, actor, _, inputs, _ = prepare(planner_db)
    registry, ledger = session.info["platform_registry"], session.info["deletion_ledger"]

    class CancelGateway(OfflineGateway):
        def run(
            self, actor, task_type, context, prompt, submission_id, pulse, emit=None, guard=None
        ):
            pulse()
            from mytutoros.platform.database import session_scope
            from mytutoros.platform.jobs.service import cancel_job

            with session_scope(pg_factory) as current:
                current.info.update(platform_registry=registry, deletion_ledger=ledger)
                task_row = current.get(tasks.AgentTask, UUID(submission_id))
                cancel_job(current, actor, task_row.job_id)
            return {"text": "Must be discarded"}, {"total_tokens": 1, "total_cost_usd": 0}, {}

    gateway = CancelGateway()
    from mytutoros.platform.jobs.service import JobHandler

    registry.job_handlers[tasks.JOB_KIND] = JobHandler(
        "agent.run", tasks.task_handler(gateway, pg_factory, registry, deletion_ledger=ledger)
    )
    task = tasks.start_task(session, actor, "tutor", inputs, "cancel-running", gateway)
    session.commit()
    app = SimpleNamespace(
        state=SimpleNamespace(
            session_factory=pg_factory,
            registry=registry,
            storage=None,
            scanner=None,
            settings=PlatformSettings(),
            operations=SimpleNamespace(ledger=ledger),
        )
    )
    assert run_cycle(app, WorkerScope("test", frozenset({tasks.JOB_KIND})))
    session.expire_all()
    assert tasks.get_task(session, actor, UUID(task["id"]))["state"] == "cancelled"
    assert session.get(tasks.AgentTask, UUID(task["id"])).output is None
    # A user cancel is not an authorization revocation and must not say so.
    from mytutoros.platform.jobs.models import Job

    job = session.get(Job, UUID(task["job_id"]))
    assert job.state == "cancelled"
    assert job.error_code is None


def test_pg_cancel_seen_by_heartbeat_ends_without_worker_error(planner_db, pg_factory):
    from mytutoros.platform.jobs.models import Job

    session, actor, _, inputs, _ = prepare(planner_db)
    registry, ledger = session.info["platform_registry"], session.info["deletion_ledger"]

    class CancelThenHeartbeat(OfflineGateway):
        def run(
            self, actor, task_type, context, prompt, submission_id, pulse, emit=None, guard=None
        ):
            from mytutoros.platform.database import session_scope
            from mytutoros.platform.jobs.service import cancel_job

            with session_scope(pg_factory) as current:
                current.info.update(platform_registry=registry, deletion_ledger=ledger)
                task_row = current.get(tasks.AgentTask, UUID(submission_id))
                cancel_job(current, actor, task_row.job_id)
            # The heartbeat refuses a cancelled lease, so the run ends with a worker error.
            pulse()
            raise AssertionError("a cancelled heartbeat must stop the run")

    gateway = CancelThenHeartbeat()
    from mytutoros.platform.jobs.service import JobHandler

    registry.job_handlers[tasks.JOB_KIND] = JobHandler(
        "agent.run", tasks.task_handler(gateway, pg_factory, registry, deletion_ledger=ledger)
    )
    task = tasks.start_task(session, actor, "tutor", inputs, "cancel-heartbeat", gateway)
    session.commit()
    app = SimpleNamespace(
        state=SimpleNamespace(
            session_factory=pg_factory,
            registry=registry,
            storage=None,
            scanner=None,
            settings=PlatformSettings(),
            operations=SimpleNamespace(ledger=ledger),
        )
    )
    assert run_cycle(app, WorkerScope("test", frozenset({tasks.JOB_KIND})))
    session.expire_all()
    job = session.get(Job, UUID(task["job_id"]))
    assert job.state == "cancelled"
    assert job.error_code is None


def test_pg_heartbeat_uses_short_dedicated_transactions(planner_db, pg_factory, monkeypatch):
    from sqlalchemy import event, text

    from mytutoros.platform.jobs.dispatcher import PhasedJobHandler
    from mytutoros.platform.jobs.service import JobHandler

    session, actor, _, inputs, _ = prepare(planner_db)
    registry, ledger = session.info["platform_registry"], session.info["deletion_ledger"]
    main_sessions, heartbeat_sessions, open_at_run = [], [], []
    original = tasks.heartbeat_job

    def bounded_factory():
        current = pg_factory()
        # A retained main-session Job lock must fail promptly, not hang CI.
        event.listen(
            current,
            "after_begin",
            lambda session, transaction, connection: connection.execute(
                text("SET LOCAL lock_timeout = '1000ms'")
            ),
        )
        return current

    def observed_heartbeat(current, lease):
        assert current is not main_sessions[-1]
        heartbeat_sessions.append(current)
        return original(current, lease)

    monkeypatch.setattr(tasks, "heartbeat_job", observed_heartbeat)

    class RepeatedGateway(OfflineGateway):
        def run(
            self, actor, task_type, context, prompt, submission_id, pulse, emit=None, guard=None
        ):
            pulse()
            pulse()
            return (
                {"text": "Two independent renewals"},
                {"total_tokens": 2, "total_cost_usd": 0},
                {},
            )

    gateway = RepeatedGateway()
    delegate = tasks.task_handler(gateway, bounded_factory, registry, deletion_ledger=ledger)

    class RecordingHandler(PhasedJobHandler):
        def load(self, current, lease):
            main_sessions.append(current)
            return delegate.load(current, lease)

        def run(self, loaded, lease):
            open_at_run.append(any(current.in_transaction() for current in main_sessions))
            return delegate.run(loaded, lease)

        def write(self, current, lease, outcome):
            main_sessions.append(current)
            return delegate.write(current, lease, outcome)

    registry.job_handlers[tasks.JOB_KIND] = JobHandler("agent.run", RecordingHandler())
    task = tasks.start_task(session, actor, "tutor", inputs, "heartbeat-locks", gateway)
    session.commit()
    app = SimpleNamespace(
        state=SimpleNamespace(
            session_factory=pg_factory,
            registry=registry,
            storage=None,
            scanner=None,
            settings=PlatformSettings(),
            operations=SimpleNamespace(ledger=ledger),
        )
    )
    assert run_cycle(app, WorkerScope("test", frozenset({tasks.JOB_KIND})))
    assert open_at_run == [False], "the load session must be closed before the model call"
    assert len(heartbeat_sessions) == 2
    assert heartbeat_sessions[0] is not heartbeat_sessions[1]
    assert all(not current.in_transaction() for current in heartbeat_sessions)
    session.expire_all()
    assert tasks.get_task(session, actor, UUID(task["id"]))["state"] == "succeeded"
