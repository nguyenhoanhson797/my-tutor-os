from uuid import UUID, uuid4

import pytest
from sqlalchemy import select, update
from sqlalchemy.exc import OperationalError

from mytutoros.platform.agent import tasks
from mytutoros.platform.agent.adapters import AgentContextAdapter
from mytutoros.platform.agent.call_guard import MODEL_CALL_EXEMPT
from mytutoros.platform.agent.events import INTERNAL_EVENT_TYPES, AgentEvent
from mytutoros.platform.agent.gateway import SDKGateway
from mytutoros.platform.agent.models import AgentTask
from mytutoros.platform.agent.policy import AgentPolicy
from mytutoros.platform.agent.router import register
from mytutoros.platform.courses.models import CourseDraft, CourseRelease
from mytutoros.platform.errors import PlatformError
from mytutoros.platform.jobs.service import (
    WorkerScope,
    cancel_job,
    claim_job,
    complete_job,
    fail_job,
)
from mytutoros.platform.learning.models import Enrollment


def _no_turn_host(registry, store):
    pytest.fail("Offline task tests must not open a turn host")


async def _healthy_probe():
    return True


def _gateway(**probe):
    return SDKGateway(
        AgentPolicy(enabled=True),
        complete=lambda: None,
        model_selection={"profile_id": "offline-test", "model_id": "offline-test"},
        turn_host_factory=_no_turn_host,
        **probe,
    )


def prepare(db):
    session, actor, other, enrollment, lesson, *_ = db
    AgentTask.__table__.create(session.connection())
    AgentEvent.__table__.create(session.connection())
    register(session.info["platform_registry"])
    inputs = {"prompt": "Help", "enrollment_id": str(enrollment), "lesson_id": str(lesson)}
    # Refresh inline so the fixture starts with a fresh successful probe.
    gateway = _gateway(probe=_healthy_probe, spawn=lambda refresh: refresh())
    assert gateway.status()["available"] is True
    return session, actor, other, inputs, gateway


def test_start_never_builds_and_worker_load_builds_context_once(
    planner_db, pg_factory, monkeypatch
):
    session, actor, _, inputs, gateway = prepare(planner_db)
    registry, ledger = session.info["platform_registry"], session.info["deletion_ledger"]
    handler = tasks.task_handler(gateway, pg_factory, registry, deletion_ledger=ledger)
    builds, checks = [], []
    real_build = AgentContextAdapter.build
    real_check = AgentContextAdapter.check_access

    def counted_build(self, *args, **kwargs):
        builds.append(args[2])
        return real_build(self, *args, **kwargs)

    def counted_check(self, *args, **kwargs):
        checks.append(args[2])
        return real_check(self, *args, **kwargs)

    monkeypatch.setattr(AgentContextAdapter, "build", counted_build)
    monkeypatch.setattr(AgentContextAdapter, "check_access", counted_check)
    task = tasks.start_task(session, actor, "tutor", inputs, "builds-once", gateway)
    assert builds == []
    assert checks and set(checks) == {"tutor"}
    session.commit()
    lease = claim_job(session, WorkerScope("test", frozenset({tasks.JOB_KIND})))
    session.commit()
    builds.clear()
    checks.clear()
    loaded = handler.load(session, lease)
    assert loaded.task_id == UUID(task["id"])
    # The worker's load is the one full build of the turn; owned() does not build a second time.
    assert builds == ["tutor"] and checks == []


def test_real_pg_context_denial_projection_and_disabled_provider(planner_db):
    session, actor, other, inputs, _ = prepare(planner_db)
    context, _ = AgentContextAdapter().build(session, actor, "tutor", inputs)
    assert "answer" not in context["lesson"]["blocks"][0]["data"]
    with pytest.raises(PlatformError) as denied:
        AgentContextAdapter().build(session, other, "tutor", inputs)
    assert denied.value.code == "not_found"
    with pytest.raises(PlatformError) as disabled:
        tasks.start_task(session, actor, "tutor", inputs, "disabled", SDKGateway())
    assert disabled.value.status_code == 503
    assert session.query(AgentTask).count() == 0


def test_start_refused_with_503_while_probe_pending_or_failed(planner_db):
    session, actor, _, inputs, _ = prepare(planner_db)

    pending = _gateway(probe=_healthy_probe, spawn=lambda refresh: None)
    with pytest.raises(PlatformError) as refused:
        tasks.start_task(session, actor, "tutor", inputs, "pending", pending)
    assert refused.value.status_code == 503
    assert refused.value.details["reason"] == "probe_pending"

    async def unhealthy():
        return False

    failed = _gateway(probe=unhealthy, spawn=lambda refresh: refresh(), clock=lambda: 0.0)
    failed.status()
    with pytest.raises(PlatformError) as refused:
        tasks.start_task(session, actor, "tutor", inputs, "failed", failed)
    assert refused.value.status_code == 503
    assert refused.value.details["reason"] == "probe_failed"
    assert session.query(AgentTask).count() == 0


def test_real_pg_job_idempotency_finite_retry_cancel_and_private_results(planner_db):
    session, actor, other, inputs, gateway = prepare(planner_db)
    first = tasks.start_task(session, actor, "tutor", inputs, "retry", gateway)
    assert tasks.start_task(session, actor, "tutor", inputs, "retry", gateway)["id"] == first["id"]
    with pytest.raises(PlatformError) as conflict:
        tasks.start_task(session, actor, "tutor", inputs | {"prompt": "Changed"}, "retry", gateway)
    assert conflict.value.code == "idempotency_conflict"
    with pytest.raises(PlatformError):
        tasks.get_task(session, other, UUID(first["id"]))
    scope = WorkerScope("test", frozenset({tasks.JOB_KIND}))
    lease = claim_job(session, scope, UUID(first["job_id"]))
    fail_job(session, lease, retry=False)
    assert tasks.get_task(session, actor, UUID(first["id"]))["state"] == "failed"
    second = tasks.start_task(session, actor, "tutor", inputs, "cancel", gateway)
    lease = claim_job(session, scope, UUID(second["job_id"]))
    cancel_job(session, actor, lease.job_id)
    assert complete_job(session, lease, {"ignored": True}).state == "cancelled"
    assert tasks.get_task(session, actor, UUID(second["id"]))["output"] is None


class _FixtureGateway:
    """Test boundary only; never registered by the shipped application."""

    policy = AgentPolicy(enabled=True)

    def require_available(self):
        pass


def _install(session, gateway, factory):
    from mytutoros.platform.jobs.service import JobHandler

    registry, ledger = session.info["platform_registry"], session.info["deletion_ledger"]
    registry.job_handlers[tasks.JOB_KIND] = JobHandler(
        "agent.run", tasks.task_handler(gateway, factory, registry, deletion_ledger=ledger)
    )
    return registry, ledger


def test_no_transaction_open_during_gateway_run(planner_db, pg_factory):
    from sqlalchemy import event, select
    from sqlalchemy.orm import Session

    from mytutoros.platform.jobs.dispatcher import run_one

    session, actor, _, inputs, _ = prepare(planner_db)
    opened, open_during_run, begins_during_run, control_hits = [], [], [], []
    in_run = []

    def recording_factory():
        current = pg_factory()
        opened.append(current)
        return current

    def count_other_open_transactions(current, transaction, connection):
        # Every session begin during the whole gateway.run window, heartbeats
        # included, must find no other worker session still inside a transaction.
        if not in_run:
            return
        others = sum(other is not current and other.in_transaction() for other in opened)
        (control_hits if current.info.get("control") else begins_during_run).append(others)

    class ObservingGateway(_FixtureGateway):
        def run(
            self, actor, task_type, context, prompt, submission_id, pulse, emit=None, guard=None
        ):
            in_run.append(True)
            try:
                open_during_run.append(sum(current.in_transaction() for current in opened))
                pulse()
                # Control: hold one transaction open, then begin another. The
                # listener must count that overlap, or the check above proves nothing.
                held = recording_factory()
                held.info["control"] = True
                held.execute(select(1))
                probe = recording_factory()
                probe.info["control"] = True
                probe.execute(select(1))
                probe.close()
                held.close()
            finally:
                in_run.clear()
            return {"text": "Answer"}, {"total_tokens": 1, "total_cost_usd": 0}, {}

    gateway = ObservingGateway()
    registry, ledger = _install(session, gateway, recording_factory)
    task = tasks.start_task(session, actor, "tutor", inputs, "no-transaction", gateway)
    session.commit()

    scope = WorkerScope("test", frozenset({tasks.JOB_KIND}))
    event.listen(Session, "after_begin", count_other_open_transactions)
    try:
        assert run_one(recording_factory, registry, scope, deletion_ledger=ledger)
    finally:
        event.remove(Session, "after_begin", count_other_open_transactions)
    assert open_during_run == [0], "no worker transaction may stay open across the model call"
    # The held session's begin overlaps nothing; the probe's begin overlaps the held one.
    assert control_hits == [0, 1], "the listener must catch an overlapping transaction"
    assert begins_during_run and set(begins_during_run) == {0}, "no worker begin may overlap"
    session.expire_all()
    result = tasks.get_task(session, actor, UUID(task["id"]))
    assert result["state"] == "succeeded"
    assert result["output"] == {"text": "Answer"}


class _EmittingGateway(_FixtureGateway):
    def run(self, actor, task_type, context, prompt, submission_id, pulse, emit=None, guard=None):
        emit("content", {"text": "Hi"})
        return {"text": "Answer"}, {"total_tokens": 1, "total_cost_usd": 0}, {}


def test_events_are_stored_when_emitted(planner_db, pg_factory):
    from mytutoros.platform.jobs.dispatcher import run_one

    session, actor, _, inputs, _ = prepare(planner_db)
    gateway = _EmittingGateway()
    registry, ledger = _install(session, gateway, pg_factory)
    task = tasks.start_task(session, actor, "tutor", inputs, "events-stored", gateway)
    session.commit()

    scope = WorkerScope("test", frozenset({tasks.JOB_KIND}))
    assert run_one(pg_factory, registry, scope, deletion_ledger=ledger)
    session.expire_all()
    assert tasks.get_task(session, actor, UUID(task["id"]))["state"] == "succeeded"
    stored = session.query(AgentEvent).filter(AgentEvent.task_id == UUID(task["id"])).all()
    assert [event.type for event in stored if event.type == "content"] == ["content"]
    assert {"run.started", "run.finished"} <= {event.type for event in stored}


class _StreamingTurnHost:
    """Runs the platform's own chat capability and streams its events, as the SDK does."""

    def __init__(self, registry, state):
        self.registry = registry
        self.state = state
        self.queue = None

    async def start_turn(self, payload):
        import asyncio

        self.queue = asyncio.Queue()
        self.state["queue"] = self.queue
        asyncio.get_running_loop().create_task(self._play(payload))
        return None, {"id": "turn-streaming"}

    async def _play(self, payload):
        import asyncio
        from types import SimpleNamespace

        await self.queue.put({"type": "stage_start", "content": "responding"})
        # Handshake: the model call starts only after the stage_start write is observed.
        for _ in range(500):
            if self.state["status_written"].is_set():
                break
            await asyncio.sleep(0.01)
        context = SimpleNamespace(
            enabled_tools=[],
            knowledge_bases=[],
            attachments=[],
            runtime=SimpleNamespace(answer_by=None),
            user_message=payload["content"],
        )

        async def emit(event):
            await self.queue.put(
                {"type": event.type.value, "content": event.content, "metadata": event.metadata}
            )

        await self.registry.get("chat").run(context, SimpleNamespace(emit=emit))
        await self.queue.put({"type": "done", "metadata": {"status": "completed"}})

    async def stream_turn(self, turn_id):
        while True:
            event = await self.queue.get()
            yield event
            if event["type"] == "done":
                return

    async def cancel_turn(self, turn_id):
        return None


class _Runtimes:
    async def close(self, drain_timeout_seconds=0):
        return None


def _run_streaming_task(planner_db, pg_factory, tmp_path, monkeypatch, key, on_call):
    """Run one task through the real gateway. on_call(state) runs inside the model call.

    on_call may be a coroutine function. state["log"] records writes, model-call edges and
    events held during the call, in order.
    """
    import inspect
    import json
    import threading
    import traceback

    from sqlalchemy import event
    from sqlalchemy.orm import Session

    from mytutoros.platform.agent import gateway as gateway_module
    from mytutoros.platform.agent.adapters import StorageAdapter
    from mytutoros.platform.agent.policy import AgentPolicy
    from mytutoros.platform.jobs import dispatcher as dispatcher_module
    from mytutoros.platform.jobs.dispatcher import run_one

    session, actor, _, inputs, _ = prepare(planner_db)
    registry, ledger = session.info["platform_registry"], session.info["deletion_ledger"]
    # A run pins the platform model from the provider environment, which readiness requires.
    monkeypatch.setenv("PLATFORM_LLM_BASE_URL", "https://platform.example.test/v1")
    monkeypatch.setenv("PLATFORM_LLM_MODEL", "platform-test-model")
    monkeypatch.setenv("PLATFORM_LLM_API_KEY", "platform-test-key")
    opened = []
    state = {
        "in_call": False,
        "open_at_start": None,
        "begins": [],
        "task_id": None,
        "queue": None,
        "log": [],
        "status_written": threading.Event(),
        # The dispatcher records a failed run through the same logger; keep it so a run that
        # never reaches the model call is reported with that failure, not a bare None.
        "worker_failures": [],
    }

    original_failure = dispatcher_module._log_worker_failure

    def recording_failure(lease, failure):
        state["worker_failures"].append(
            "".join(traceback.format_exception_only(type(failure), failure)).strip()
        )
        original_failure(lease, failure)

    monkeypatch.setattr(dispatcher_module, "_log_worker_failure", recording_failure)

    # The claim's 60-second lease starts at run_one and is renewed by the run's own heartbeat.
    # A loaded machine can spend that long in the run's preamble (the extra session here, the
    # run's credential and envelope writes, the sqlite store), so the first pulse finds a
    # stale lease and the job dies before the model call. The claim lease is harness timing,
    # not the behaviour under test: give the claim room to reach that first heartbeat; the
    # run still renews with its own lease from then on.
    original_claim = dispatcher_module.claim_job

    def claim_with_room(transaction, worker_scope, job_id=None):
        return original_claim(transaction, worker_scope, job_id=job_id, lease_seconds=900)

    monkeypatch.setattr(dispatcher_module, "claim_job", claim_with_room)

    original_store = tasks.AgentTaskHandler._store_event

    def logged_store(handler, task_id, event_type, payload, scope=None):
        if event_type not in INTERNAL_EVENT_TYPES:
            state["log"].append(f"write:{event_type}")
        original_store(handler, task_id, event_type, payload, scope)
        if event_type == "status":
            state["status_written"].set()

    monkeypatch.setattr(tasks.AgentTaskHandler, "_store_event", logged_store)

    original_emit = gateway_module._ModelCallBoundary.emit

    def logged_emit(boundary, event_type, payload):
        if state["in_call"]:
            state["log"].append(f"held:{event_type}")
        return original_emit(boundary, event_type, payload)

    monkeypatch.setattr(gateway_module._ModelCallBoundary, "emit", logged_emit)

    def recording_factory():
        current = pg_factory()
        current.info["tracked"] = True
        opened.append(current)
        return current

    def on_begin(current, transaction, connection):
        # Only tracked sessions count. Heartbeats and control sessions are labelled.
        if state["in_call"] and current.info.get("tracked"):
            exempt = current.info.get(MODEL_CALL_EXEMPT)
            state["begins"].append((exempt, bool(current.info.get("control"))))
            if not exempt:
                # Logged in order, so an exact log comparison also proves no non-heartbeat
                # session begins between call_start and call_end.
                state["log"].append("begin")

    async def complete(prompt, system):
        state["open_at_start"] = sum(current.in_transaction() for current in opened)
        state["in_call"] = True
        state["log"].append("call_start")
        event.listen(Session, "after_begin", on_begin)
        try:
            outcome = on_call(state)
            if inspect.isawaitable(outcome):
                await outcome
            return json.dumps({"text": "Answer"})
        finally:
            event.remove(Session, "after_begin", on_begin)
            state["in_call"] = False
            state["log"].append("call_end")

    def turn_host(turn_registry, store):
        return _StreamingTurnHost(turn_registry, state), _Runtimes()

    gateway = SDKGateway(
        AgentPolicy(enabled=True),
        StorageAdapter(tmp_path),
        complete,
        {"profile_id": "streaming-test", "model_id": "streaming-test"},
        turn_host_factory=turn_host,
        probe=_healthy_probe,
        spawn=lambda refresh: refresh(),
    )
    assert gateway.status()["available"] is True
    task = tasks.start_task(session, actor, "tutor", inputs, key, gateway)
    session.commit()
    state["task_id"] = UUID(task["id"])
    _install(session, gateway, recording_factory)
    scope = WorkerScope("test", frozenset({tasks.JOB_KIND}))
    assert run_one(recording_factory, registry, scope, deletion_ledger=ledger)
    session.expire_all()
    # A run that failed in its worker never reaches the model call, so the recording
    # completion leaves state["open_at_start"] as None and the caller's assertion would
    # report that bare None. Name the failure instead: the cause a reader must see is the
    # worker failure ("Stale job lease" on a loaded machine), not the missing value it
    # leaves behind.
    if "call_start" not in state["log"]:
        cause = "; ".join(state["worker_failures"]) or f"recorded log was {state['log']}"
        raise AssertionError(
            f"the model call never started, so the recording completion never ran: {cause}"
        )
    if state["worker_failures"]:
        raise AssertionError(
            "the run failed after the model call: " + "; ".join(state["worker_failures"])
        )
    return session, state


def test_only_heartbeats_begin_during_model_call(planner_db, pg_factory, tmp_path, monkeypatch):
    def on_call(state):
        # A control session proves the listener sees an overlap inside the call.
        control = pg_factory()
        control.info["control"] = True
        control.info["tracked"] = True
        # A harness observer. It has no job scope, so production does not check it, and the
        # harness still records it as a control overlap.
        control.execute(select(1))
        control.close()

    session, state = _run_streaming_task(
        planner_db, pg_factory, tmp_path, monkeypatch, "only-heartbeats", on_call
    )
    assert state["open_at_start"] == 0, "no transaction may be open when the model call starts"
    violations = [begin for begin in state["begins"] if begin[0] != "heartbeat" and not begin[1]]
    assert violations == [], f"only heartbeats may begin during the model call: {violations}"
    assert any(control for _, control in state["begins"]), "the listener must catch the overlap"
    assert session.get(AgentTask, state["task_id"]).output == {"text": "Answer"}


def test_event_written_at_a_step_boundary_is_visible_before_the_run_returns(
    planner_db, pg_factory, tmp_path, monkeypatch
):
    seen = {}

    def on_call(state):
        # The handshake in the turn host guarantees the stage_start write has finished.
        probe = pg_factory()
        probe.info["control"] = True
        probe.info["tracked"] = True
        # A harness observer with no job scope, as in test_only_heartbeats_begin_during_model_call.
        types = probe.scalars(
            select(AgentEvent.type).where(AgentEvent.task_id == state["task_id"])
        ).all()
        probe.close()
        seen["visible"] = "status" in types

    _run_streaming_task(planner_db, pg_factory, tmp_path, monkeypatch, "boundary-visible", on_call)
    assert seen.get("visible") is True, "stage_start must be visible during the model call"


def test_event_emitted_during_a_model_call_is_held_until_the_call_returns(
    planner_db, pg_factory, tmp_path, monkeypatch
):
    import asyncio

    async def emit_during_call(state):
        state["queue"].put_nowait({"type": "content", "content": "partial"})
        # Handshake: wait until the boundary has taken the event and held it.
        for _ in range(500):
            if "held:content" in state["log"]:
                break
            await asyncio.sleep(0.01)

    session, state = _run_streaming_task(
        planner_db, pg_factory, tmp_path, monkeypatch, "held-mid-call", emit_during_call
    )
    assert state["log"] == [
        "write:status",
        "call_start",
        "held:content",
        "call_end",
        "write:content",
        "write:done",
    ]
    assert state["open_at_start"] == 0
    violations = [begin for begin in state["begins"] if begin[0] != "heartbeat" and not begin[1]]
    assert violations == [], f"only heartbeats may begin during the model call: {violations}"
    types = session.scalars(
        select(AgentEvent.type)
        .where(AgentEvent.task_id == state["task_id"])
        .order_by(AgentEvent.seq)
    ).all()
    assert [kind for kind in types if kind not in INTERNAL_EVENT_TYPES] == [
        "status",
        "content",
        "done",
    ]


def test_event_write_failure_is_logged_and_the_job_still_succeeds(planner_db, pg_factory, caplog):
    from mytutoros.platform.jobs.dispatcher import run_one

    session, actor, _, inputs, _ = prepare(planner_db)
    AgentEvent.__table__.drop(session.connection())
    session.commit()
    gateway = _EmittingGateway()
    registry, ledger = _install(session, gateway, pg_factory)
    task = tasks.start_task(session, actor, "tutor", inputs, "event-failure", gateway)
    session.commit()

    scope = WorkerScope("test", frozenset({tasks.JOB_KIND}))
    assert run_one(pg_factory, registry, scope, deletion_ledger=ledger)
    session.expire_all()
    assert tasks.get_task(session, actor, UUID(task["id"]))["state"] == "succeeded"
    assert "was not stored" in caplog.text


def test_result_write_rechecks_authorization_after_run(planner_db, pg_factory):
    from sqlalchemy import update

    from mytutoros.platform.database import session_scope
    from mytutoros.platform.identity.models import Membership, utcnow
    from mytutoros.platform.jobs.dispatcher import run_one
    from mytutoros.platform.jobs.models import Job

    session, actor, _, inputs, _ = prepare(planner_db)

    class RevokingGateway(_FixtureGateway):
        def run(
            self, actor, task_type, context, prompt, submission_id, pulse, emit=None, guard=None
        ):
            pulse()
            # Access is withdrawn while the model is still answering.
            with session_scope(pg_factory) as current:
                current.execute(
                    update(Membership)
                    .where(
                        Membership.user_id == actor.user_id,
                        Membership.tenant_id == actor.tenant_id,
                    )
                    .values(revoked_at=utcnow())
                )
            return {"text": "Must not be stored"}, {"total_tokens": 1, "total_cost_usd": 0}, {}

    gateway = RevokingGateway()
    registry, ledger = _install(session, gateway, pg_factory)
    task = tasks.start_task(session, actor, "tutor", inputs, "revoked-during-run", gateway)
    session.commit()

    scope = WorkerScope("test", frozenset({tasks.JOB_KIND}))
    assert run_one(pg_factory, registry, scope, deletion_ledger=ledger)
    session.expire_all()
    assert session.get(AgentTask, UUID(task["id"])).output is None
    job = session.get(Job, UUID(task["job_id"]))
    assert job.state == "cancelled"
    assert job.error_code == "authorization_revoked"


def _revoke_membership(pg_factory, actor):
    from sqlalchemy import update

    from mytutoros.platform.database import session_scope
    from mytutoros.platform.identity.models import Membership, utcnow

    with session_scope(pg_factory) as current:
        current.execute(
            update(Membership)
            .where(Membership.user_id == actor.user_id, Membership.tenant_id == actor.tenant_id)
            .values(revoked_at=utcnow())
        )


def _run_once(pg_factory, registry, ledger):
    from mytutoros.platform.jobs.dispatcher import run_one

    scope = WorkerScope("test", frozenset({tasks.JOB_KIND}))
    return run_one(pg_factory, registry, scope, deletion_ledger=ledger)


def test_heartbeat_after_revocation_cancels_without_output(planner_db, pg_factory):
    from mytutoros.platform.jobs.models import Job

    session, actor, _, inputs, _ = prepare(planner_db)

    class RevokedBeforeHeartbeat(_FixtureGateway):
        def run(
            self, actor, task_type, context, prompt, submission_id, pulse, emit=None, guard=None
        ):
            _revoke_membership(pg_factory, actor)
            pulse()
            pytest.fail("a revoked heartbeat must end the run")

    gateway = RevokedBeforeHeartbeat()
    registry, ledger = _install(session, gateway, pg_factory)
    task = tasks.start_task(session, actor, "tutor", inputs, "heartbeat-revoked", gateway)
    session.commit()

    assert _run_once(pg_factory, registry, ledger)
    session.expire_all()
    assert session.get(AgentTask, UUID(task["id"])).output is None
    job = session.get(Job, UUID(task["job_id"]))
    assert job.state == "cancelled"
    assert job.error_code == "authorization_revoked"


def test_load_after_revocation_cancels_without_running(planner_db, pg_factory):
    from mytutoros.platform.jobs.dispatcher import PhasedJobHandler
    from mytutoros.platform.jobs.models import Job
    from mytutoros.platform.jobs.service import JobHandler

    session, actor, _, inputs, gateway = prepare(planner_db)
    registry, ledger = session.info["platform_registry"], session.info["deletion_ledger"]
    ran = []
    delegate = tasks.task_handler(gateway, pg_factory, registry, deletion_ledger=ledger)

    class RevokedBeforeLoad(PhasedJobHandler):
        def load(self, current, lease):
            _revoke_membership(pg_factory, actor)
            return delegate.load(current, lease)

        def run(self, loaded, lease):
            ran.append(loaded)

        def write(self, current, lease, outcome):
            raise AssertionError("no write after a revoked load")

    registry.job_handlers[tasks.JOB_KIND] = JobHandler("agent.run", RevokedBeforeLoad())
    task = tasks.start_task(session, actor, "tutor", inputs, "load-revoked", gateway)
    session.commit()

    assert _run_once(pg_factory, registry, ledger)
    session.expire_all()
    assert ran == []
    job = session.get(Job, UUID(task["job_id"]))
    assert job.state == "cancelled"
    assert job.error_code == "authorization_revoked"


def test_direct_write_after_revocation_refuses_output(planner_db, pg_factory):
    from mytutoros.platform.jobs.service import claim_job

    session, actor, _, inputs, gateway = prepare(planner_db)
    registry, ledger = session.info["platform_registry"], session.info["deletion_ledger"]
    handler = tasks.task_handler(gateway, pg_factory, registry, deletion_ledger=ledger)
    task = tasks.start_task(session, actor, "tutor", inputs, "direct-write", gateway)
    session.commit()
    lease = claim_job(session, WorkerScope("test", frozenset({tasks.JOB_KIND})))
    session.commit()
    _revoke_membership(pg_factory, actor)

    with pytest.raises(PlatformError) as refused:
        handler.write(session, lease, ({"text": "Must not be stored"}, {}, {}))
    assert refused.value.code == "not_found"
    session.rollback()
    session.expire_all()
    assert session.get(AgentTask, UUID(task["id"])).output is None


def test_task_integrity_mismatch_is_not_a_revocation(planner_db, pg_factory):
    from mytutoros.platform.jobs.models import Job

    session, actor, _, inputs, gateway = prepare(planner_db)
    registry, ledger = session.info["platform_registry"], session.info["deletion_ledger"]
    from mytutoros.platform.jobs.service import JobHandler

    registry.job_handlers[tasks.JOB_KIND] = JobHandler(
        "agent.run", tasks.task_handler(gateway, pg_factory, registry, deletion_ledger=ledger)
    )
    task = tasks.start_task(session, actor, "tutor", inputs, "integrity", gateway)
    # The claim-time check would reject an unknown row type outright; corrupting
    # only the job payload reaches the worker's own row-to-job comparison.
    job = session.get(Job, UUID(task["job_id"]))
    job.payload = {**job.payload, "task_type": "outline"}
    session.commit()

    assert _run_once(pg_factory, registry, ledger)
    session.expire_all()
    job = session.get(Job, UUID(task["job_id"]))
    assert job.state != "cancelled"
    assert job.error_code == "worker_failed"


def test_integrity_mismatch_is_reported_as_integrity_error(planner_db, pg_factory):
    from mytutoros.platform.jobs.models import Job

    session, actor, _, inputs, gateway = prepare(planner_db)
    registry, ledger = session.info["platform_registry"], session.info["deletion_ledger"]
    handler = tasks.task_handler(gateway, pg_factory, registry, deletion_ledger=ledger)
    task = tasks.start_task(session, actor, "tutor", inputs, "integrity-code", gateway)
    job = session.get(Job, UUID(task["job_id"]))
    job.payload = {**job.payload, "task_type": "outline"}
    session.commit()
    lease = claim_job(session, WorkerScope("test", frozenset({tasks.JOB_KIND})))
    session.commit()

    with pytest.raises(PlatformError) as refused:
        handler.load(session, lease)
    assert refused.value.code == "integrity_error"


ROLLBACK = ("ROLLBACK", "TO SAVEPOINT")


def _record_locks(session, act):
    """Run act() and return each lock statement and savepoint rollback, in order."""
    import re

    from sqlalchemy import event

    locks = []

    def capture(connection, cursor, statement, parameters, context, executemany):
        if statement.startswith("ROLLBACK TO SAVEPOINT"):
            locks.append(ROLLBACK)
            return
        match = re.search(r"FROM (\w+).*FOR (SHARE|UPDATE)\s*$", statement, re.S)
        if match:
            locks.append((match.group(1), match.group(2)))

    connection = session.connection()
    event.listen(connection, "before_cursor_execute", capture)
    try:
        act()
    finally:
        event.remove(connection, "before_cursor_execute", capture)
    return locks


def _gate_ranks(locks):
    return [
        tasks.GATE_LOCK_ORDER.index(table) for table, _ in locks if table in tasks.GATE_LOCK_ORDER
    ]


def _write_task(planner_db, pg_factory, key):
    session, actor, _, inputs, gateway = prepare(planner_db)
    registry, ledger = session.info["platform_registry"], session.info["deletion_ledger"]
    handler = tasks.task_handler(gateway, pg_factory, registry, deletion_ledger=ledger)
    task = tasks.start_task(session, actor, "tutor", inputs, key, gateway)
    session.commit()
    lease = claim_job(session, WorkerScope("test", frozenset({tasks.JOB_KIND})))
    session.commit()
    return session, handler, lease, task


def test_write_takes_gate_locks_in_one_global_order(planner_db, pg_factory):
    session, handler, lease, task = _write_task(planner_db, pg_factory, "lock-order")
    row = session.get(AgentTask, UUID(task["id"]))
    gates = tasks._gate_ids(session, lease.actor, row)
    for key, ids in gates.items():
        assert ids == sorted(ids), f"{key} ids must be sorted, got {ids}"

    locks = _record_locks(
        session,
        lambda: handler.write(session, lease, ({"text": "Ordered"}, {"total_tokens": 1}, {})),
    )
    session.rollback()

    assert locks[:2] == [("platform_jobs", "UPDATE"), ("platform_agent_tasks", "UPDATE")]
    tables = [table for table, _ in locks if table != ROLLBACK[0]]
    assert all(table in tasks.GATE_LOCK_ORDER for table in tables[2:]), f"unknown: {locks}"
    ranks = _gate_ranks(locks)
    assert ranks == sorted(ranks), f"gate locks out of global order: {locks}"
    for name in ("platform_learning_enrollments", "platform_users", "platform_memberships"):
        assert name in tables, f"{name} must be locked before authorization"
    assert all(mode == "SHARE" for table, mode in locks[2:]), "gate rows take FOR SHARE"


def test_write_retry_rolls_back_gate_locks_before_relocking(planner_db, pg_factory, monkeypatch):
    session, handler, lease, _ = _write_task(planner_db, pg_factory, "lock-retry")
    real_gate_ids = tasks._gate_ids
    checks = []

    def set_moves_at_first_recheck(session_, actor_, row_):
        gates = real_gate_ids(session_, actor_, row_)
        checks.append(None)
        if len(checks) == 2:
            # The re-read after attempt 1 sees one more group: attempt 1 must roll back.
            return {**gates, "groups": [*gates["groups"], uuid4()]}
        return gates

    monkeypatch.setattr(tasks, "_gate_ids", set_moves_at_first_recheck)
    locks = _record_locks(
        session, lambda: handler.write(session, lease, ({"text": "Retry"}, {"total_tokens": 1}, {}))
    )
    session.rollback()

    assert len(checks) == 4, "attempt 1 locks, re-reads, then attempt 2 locks and re-reads"
    assert locks.count(ROLLBACK) == 1
    cut = locks.index(ROLLBACK)
    attempt_one, attempt_two = locks[:cut], locks[cut + 1 :]
    assert attempt_one[:2] == [("platform_jobs", "UPDATE"), ("platform_agent_tasks", "UPDATE")]
    # Job and AgentTask stay outside the savepoint, so attempt 2 does not lock them again.
    assert all(table not in ("platform_jobs", "platform_agent_tasks") for table, _ in attempt_two)
    # Each attempt's gate locks follow the global order on their own; attempt 1's locks
    # are gone after the rollback, so attempt 2 may start again from the first gate.
    for segment in (attempt_one[2:], attempt_two):
        ranks = _gate_ranks(segment)
        assert ranks == sorted(ranks), f"gate locks out of global order: {segment}"
    assert _gate_ranks(attempt_two), "attempt 2 takes gate locks"


def test_upgrade_between_gate_reads_retries_with_the_new_release(
    planner_db, pg_factory, monkeypatch
):
    session, handler, lease, task = _write_task(planner_db, pg_factory, "lock-upgrade")
    enrollment_id = UUID(session.get(AgentTask, UUID(task["id"])).inputs["enrollment_id"])
    old = session.get(Enrollment, enrollment_id)
    old_release = session.get(CourseRelease, old.release_id)
    # A second release of the same course, cloned from the first with the next number.
    new_release = CourseRelease(
        course_id=old_release.course_id,
        tenant_id=old_release.tenant_id,
        owner_id=old_release.owner_id,
        release_number=old_release.release_number + 1,
        draft_revision=old_release.draft_revision + 1,
        content_hash=old_release.content_hash,
        snapshot=old_release.snapshot,
    )
    session.add(new_release)
    session.commit()
    new_id = new_release.id
    # Load the enrollment into this session's identity map, as the write would see it
    # before the upgrade commits. A session.get re-read would keep returning this object.
    assert session.get(Enrollment, enrollment_id).release_id == old_release.id

    real_gate_ids = tasks._gate_ids
    calls = []

    def upgrade_commits_between_the_reads(session_, actor_, row_):
        gates = real_gate_ids(session_, actor_, row_)
        calls.append(gates)
        if len(calls) == 1:
            # Another transaction moves the enrollment to the new release, after the first
            # read and before any gate lock is taken.
            with pg_factory() as other:
                other.execute(
                    update(Enrollment)
                    .where(Enrollment.id == enrollment_id)
                    .values(release_id=new_id)
                )
                other.commit()
        return gates

    monkeypatch.setattr(tasks, "_gate_ids", upgrade_commits_between_the_reads)
    handler.write(session, lease, ({"text": "Upgraded"}, {"total_tokens": 1}, {}))
    session.rollback()

    assert len(calls) == 4, "the changed release forces one retry: lock, re-read, lock, re-read"
    assert calls[0]["releases"] == [old_release.id]
    assert calls[2]["releases"] == [new_id], "the retry locks the new release's owner and listings"
    assert calls[2]["user"] == sorted({lease.actor.user_id, old_release.owner_id})


def test_lock_taken_in_rolled_back_savepoint_is_released(planner_db, pg_factory):
    session, *_ = prepare(planner_db)
    draft_id = session.scalars(select(CourseDraft.id)).first()
    session.commit()

    class Moved(Exception):
        pass

    with pytest.raises(Moved):
        with session.begin_nested():
            tasks._share(session, CourseDraft, [draft_id])
            with pg_factory() as other:
                # The savepoint's lock is still held: a NOWAIT lock from another session fails.
                with pytest.raises(OperationalError) as held:
                    other.execute(
                        select(CourseDraft.id)
                        .where(CourseDraft.id == draft_id)
                        .with_for_update(nowait=True)
                    )
                assert "could not obtain lock" in str(held.value)
                other.rollback()
            raise Moved
    session.rollback()

    with pg_factory() as other:
        other.execute(
            select(CourseDraft.id).where(CourseDraft.id == draft_id).with_for_update(nowait=True)
        ).all()
        other.rollback()


def test_model_call_refuses_a_job_transaction_and_allows_only_the_exact_heartbeat(
    planner_db, pg_factory
):
    """Each job session's begin during a model call is recorded and asserted. Only a live exact
    heartbeat begins; every other job session is refused, and a harness session is outside."""
    import asyncio

    from mytutoros.platform.agent import call_guard
    from mytutoros.platform.agent import gateway as gateway_module

    scope = call_guard.JobScope()
    outcomes = {}

    def attempt(name, session):
        try:
            session.execute(select(1))
            outcomes[name] = "began"
        except call_guard.ModelCallTransactionError:
            outcomes[name] = "refused"
        finally:
            session.close()

    async def complete(prompt, system):
        job = pg_factory()
        call_guard.tag(job, scope)
        attempt("job", job)
        impostor = pg_factory()
        call_guard.tag(impostor, scope)
        impostor.info[call_guard.MODEL_CALL_EXEMPT] = "yes"
        attempt("impostor", impostor)
        heartbeat = pg_factory()
        call_guard.tag(heartbeat, scope, heartbeat=True)
        attempt("heartbeat", heartbeat)
        # A job session opened on another thread during the call is still the job's.
        import threading

        def on_other_thread():
            other = pg_factory()
            call_guard.tag(other, scope)
            attempt("other_thread_job", other)

        worker = threading.Thread(target=on_other_thread)
        worker.start()
        worker.join()
        # A harness session with no job scope is outside the rule.
        attempt("observer", pg_factory())
        return "ok"

    boundary = gateway_module._ModelCallBoundary(complete, lambda *args: None, guard=scope)
    asyncio.run(boundary("prompt", "system"))
    assert outcomes == {
        "job": "refused",
        "impostor": "refused",
        "heartbeat": "began",
        "other_thread_job": "refused",
        "observer": "began",
    }


def test_model_call_refuses_a_job_transaction_left_open_before_it(planner_db, pg_factory):
    """A job transaction still open when the call starts must stop the call before the model
    runs. The leftover runs a plain select, so it holds no row locks. This test proves the
    open-transaction refusal, not lock holding."""
    import asyncio

    from mytutoros.platform.agent import call_guard
    from mytutoros.platform.agent import gateway as gateway_module

    scope = call_guard.JobScope()
    leftover = pg_factory()
    call_guard.tag(leftover, scope)
    leftover.execute(select(1))
    started = []

    async def complete(prompt, system):
        started.append(True)
        return "ok"

    boundary = gateway_module._ModelCallBoundary(complete, lambda *args: None, guard=scope)
    try:
        with pytest.raises(call_guard.ModelCallTransactionError):
            asyncio.run(boundary("prompt", "system"))
        assert started == [], "the model must not be called"
    finally:
        leftover.rollback()
        leftover.close()


def test_exempt_heartbeat_needs_a_live_tag_and_ends_with_its_transaction(planner_db, pg_factory):
    """The exemption requires a live heartbeat tag from this scope, and it ends when that
    heartbeat's own transaction ends. A value written into session.info alone is not enough."""
    import asyncio

    from mytutoros.platform.agent import call_guard
    from mytutoros.platform.agent import gateway as gateway_module

    scope = call_guard.JobScope()
    outcomes = {}

    def attempt(name, session):
        try:
            session.execute(select(1))
            outcomes[name] = "began"
        except call_guard.ModelCallTransactionError:
            outcomes[name] = "refused"
        finally:
            session.close()

    async def complete(prompt, system):
        forged = pg_factory()
        call_guard.tag(forged, scope)
        forged.info[call_guard.MODEL_CALL_EXEMPT] = call_guard.HEARTBEAT
        attempt("forged_value", forged)
        spent = pg_factory()
        call_guard.tag(spent, scope, heartbeat=True)
        spent.execute(select(1))
        spent.commit()
        # The heartbeat's own transaction has ended, so its exemption has ended with it.
        attempt("spent_heartbeat", spent)
        live = pg_factory()
        call_guard.tag(live, scope, heartbeat=True)
        attempt("live_heartbeat", live)
        return "ok"

    boundary = gateway_module._ModelCallBoundary(complete, lambda *args: None, guard=scope)
    asyncio.run(boundary("prompt", "system"))
    assert outcomes == {
        "forged_value": "refused",
        "spent_heartbeat": "refused",
        "live_heartbeat": "began",
    }


def test_model_call_starts_once_the_job_transaction_is_closed(planner_db, pg_factory):
    import asyncio

    from mytutoros.platform.agent import call_guard
    from mytutoros.platform.agent import gateway as gateway_module

    scope = call_guard.JobScope()
    session = pg_factory()
    call_guard.tag(session, scope)
    session.execute(select(1))
    session.commit()
    session.close()

    async def complete(prompt, system):
        return "ok"

    boundary = gateway_module._ModelCallBoundary(complete, lambda *args: None, guard=scope)
    assert asyncio.run(boundary("prompt", "system")) == "ok"
