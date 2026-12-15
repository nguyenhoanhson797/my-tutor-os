"""A turn belongs to the principal that started it (audit #80, per-turn).

The store-level claim merged for #80 binds a whole database file to the
first account that opens it. On a deployment that shares one store/runtime
between accounts, that still leaves the per-row reads unscoped: any caller
who can name a ``turn_id`` can load the row and its event stream, and the
in-memory lifecycle paths (cancel / user input / reply / subscribe) act on
the execution without ever asking whose turn it is. These arms pin the
per-turn rule: the owning principal is recorded on the turn at start,
store reads are scoped to the calling principal, and every entry point —
application service, turn lifecycle, and the unified WebSocket route that
delegates to them — refuses a stranger while auth is on. A legacy row with
no recorded principal is refused with auth on and keeps working in the
explicit AUTH-off single-user mode.
"""

from __future__ import annotations

import asyncio
from contextlib import contextmanager
from types import SimpleNamespace

import pytest

from mytutoros.app.service import TurnApplicationService
from mytutoros.multi_user.context import reset_current_user, set_current_user
from mytutoros.multi_user.models import CurrentUser, UserScope
from mytutoros.runtime.coordination import MemoryCoordinator
from mytutoros.services.session._turn_runtime_shared import _TurnExecution
from mytutoros.services.session.sqlite_store import SQLiteSessionStore
from mytutoros.services.session.turns.inbox import TurnInbox
from mytutoros.services.session.turns.lifecycle import TurnLifecycle


@pytest.fixture
def as_user(tmp_path):
    @contextmanager
    def _scope(uid: str, *, role: str = "user"):
        scope = UserScope(kind=role, user_id=uid, root=(tmp_path / uid).resolve())
        token = set_current_user(CurrentUser(id=uid, username=uid, role=role, scope=scope))
        try:
            yield
        finally:
            reset_current_user(token)

    return _scope


class _StoreProvider:
    def __init__(self, store: SQLiteSessionStore) -> None:
        self.store = store

    def get(self) -> SQLiteSessionStore:
        return self.store


class _RuntimeRegistry:
    def get(self, store: SQLiteSessionStore) -> SimpleNamespace:
        return SimpleNamespace(_coordination_scope="scope")


def _service(store: SQLiteSessionStore, coordinator: MemoryCoordinator) -> TurnApplicationService:
    return TurnApplicationService(_StoreProvider(store), _RuntimeRegistry(), coordinator)


def _auth(monkeypatch, enabled: bool) -> None:
    monkeypatch.setattr("mytutoros.services.auth.AUTH_ENABLED", enabled)


async def _seed(
    store: SQLiteSessionStore, *, principal_id: str | None = None
) -> tuple[dict, dict, dict]:
    """One finished turn to stream and one live turn to mutate."""
    session = await store.ensure_session("victim-session")
    # Only the legacy arm seeds an explicit empty principal; the default
    # seed goes through the plain begin_turn call a start path makes.
    kwargs = {} if principal_id is None else {"principal_id": principal_id}
    finished = await store.begin_turn(session["id"], capability="chat", **kwargs)
    await store.append_events(
        finished["id"],
        [
            {
                "type": "content",
                "content": "victim secret",
                "session_id": session["id"],
                "turn_id": finished["id"],
            },
            {
                "type": "done",
                "metadata": {"status": "completed"},
                "session_id": session["id"],
                "turn_id": finished["id"],
            },
        ],
    )
    await store.update_turn_status(finished["id"], "completed")
    live = await store.begin_turn(session["id"], capability="chat", **kwargs)
    return session, finished, live


@pytest.mark.asyncio
async def test_turn_records_the_owning_principal_at_start(tmp_path, as_user, monkeypatch) -> None:
    _auth(monkeypatch, True)
    with as_user("u_victim"):
        store = SQLiteSessionStore(db_path=tmp_path / "chat.db")
        session = await store.ensure_session("s-rec")
        leased = await store.begin_turn(session["id"], capability="chat", owner_id="worker-lease-1")
        await store.update_turn_status(leased["id"], "completed")
        plain = await store.begin_turn(session["id"], capability="chat")

        # The lease owner and the tenant principal are different fields: the
        # row keeps both, and only the principal gates access.
        assert leased["owner_id"] == "worker-lease-1"
        assert leased["principal_id"] == "u_victim"
        assert plain["principal_id"] == "u_victim"
        assert (await store.get_turn(plain["id"]))["principal_id"] == "u_victim"


@pytest.mark.asyncio
async def test_store_reads_are_scoped_to_the_calling_principal(
    tmp_path, as_user, monkeypatch
) -> None:
    _auth(monkeypatch, True)
    db = tmp_path / "shared.db"
    with as_user("u_victim"):
        store = SQLiteSessionStore(db_path=db)
        _session, finished, live = await _seed(store)

    with as_user("u_attacker"):
        foreign = SQLiteSessionStore(db_path=db)
        assert await foreign.get_turn(live["id"]) is None
        assert await foreign.get_turn(finished["id"]) is None
        assert await foreign.get_turn_events(finished["id"]) == []

    with as_user("u_victim"):
        assert (await store.get_turn(live["id"]))["id"] == live["id"]
        events = await store.get_turn_events(finished["id"])
        assert [event["content"] for event in events] == ["victim secret", ""]


@pytest.mark.asyncio
async def test_lifecycle_execution_paths_refuse_a_stranger(tmp_path, as_user, monkeypatch) -> None:
    _auth(monkeypatch, True)
    with as_user("u_victim"):
        # An unbound store is the shared-runtime shape: no store-level claim
        # to hide behind, so the per-turn principal is the only gate.
        store = SQLiteSessionStore(db_path=tmp_path / "lifecycle.db", claim_owner=False)
        session, finished, live = await _seed(store)
        lifecycle = TurnLifecycle(
            store=store, coordinator=None, owner_id="worker-a", turn_engine=object()
        )
        execution = _TurnExecution(
            turn_id=live["id"],
            session_id=session["id"],
            capability="chat",
            payload={},
        )
        execution.principal_id = "u_victim"
        lifecycle._executions[live["id"]] = execution
        lifecycle._inboxes[live["id"]] = TurnInbox()
        lifecycle._reply_queues[live["id"]] = asyncio.Queue()

    with as_user("u_attacker"):
        assert await lifecycle.cancel_turn(live["id"]) is False
        assert lifecycle.deliver_user_input(live["id"], "c1", "injected") is False
        assert await lifecycle.submit_user_reply(live["id"], text="forged") is False
        assert [event async for event in lifecycle.subscribe_turn(finished["id"])] == []

    with as_user("u_victim"):
        assert lifecycle.deliver_user_input(live["id"], "c1", "steer") is True
        assert await lifecycle.submit_user_reply(live["id"], text="answer") is True
        events = [event async for event in lifecycle.subscribe_turn(finished["id"])]
        assert [event["type"] for event in events][-1] == "done"
        assert (await store.get_turn(live["id"]))["status"] == "running"


@pytest.mark.asyncio
async def test_service_paths_refuse_a_stranger(tmp_path, as_user, monkeypatch) -> None:
    _auth(monkeypatch, True)
    with as_user("u_victim"):
        store = SQLiteSessionStore(db_path=tmp_path / "service.db", claim_owner=False)
        session, finished, live = await _seed(store)
    coordinator = MemoryCoordinator(lease_ttl_seconds=30)
    lease = await coordinator.acquire_turn(live["id"], f"scope:{session['id']}", "victim-worker")
    assert lease is not None

    with as_user("u_attacker"):
        service = _service(store, coordinator)
        assert [event async for event in service.subscribe_turn(finished["id"])] == []
        assert await service.cancel_turn(live["id"]) is False
        assert await service.submit_user_reply(live["id"], text="forged") is False
        assert await service.submit_user_input(live["id"], "injected") is False

    with as_user("u_victim"):
        service = _service(store, coordinator)
        events = [event async for event in service.subscribe_turn(finished["id"])]
        assert [event["type"] for event in events][-1] == "done"
        assert await service.submit_user_reply(live["id"], text="answer") is True
        assert await service.submit_user_input(live["id"], "steer") is True
        assert await service.cancel_turn(live["id"]) is True

    await coordinator.release_turn(lease)


@pytest.mark.asyncio
async def test_legacy_turn_without_principal_fails_closed_with_auth_on(
    tmp_path, as_user, monkeypatch
) -> None:
    db = tmp_path / "legacy.db"
    with as_user("u_victim"):
        store = SQLiteSessionStore(db_path=db, claim_owner=False)
        _session, finished, live = await _seed(store, principal_id="")
        assert (await store.get_turn(live["id"]))["principal_id"] == ""

    _auth(monkeypatch, True)
    with as_user("u_victim"):
        # Even the account the turn historically belonged to cannot act on a
        # row with no recorded owner while auth is on: fail closed, never
        # silently treat it as the local administrator.
        assert await store.get_turn(live["id"]) is None
        assert await store.get_turn_events(finished["id"]) == []
        lifecycle = TurnLifecycle(
            store=store, coordinator=None, owner_id="worker-a", turn_engine=object()
        )
        assert [event async for event in lifecycle.subscribe_turn(finished["id"])] == []

    _auth(monkeypatch, False)
    with as_user("u_victim"):
        assert (await store.get_turn(live["id"]))["id"] == live["id"]
        events = [event async for event in lifecycle.subscribe_turn(finished["id"])]
        assert [event["type"] for event in events][-1] == "done"


def test_ws_route_refuses_a_stranger_turn(tmp_path, as_user, monkeypatch) -> None:
    import asyncio as _asyncio

    from fastapi import FastAPI
    from fastapi.testclient import TestClient

    from mytutoros.api.routers import auth, unified_ws

    _auth(monkeypatch, True)
    with as_user("u_victim"):
        store = SQLiteSessionStore(db_path=tmp_path / "ws.db", claim_owner=False)
        session, finished, live = _asyncio.run(_seed(store))
        coordinator = MemoryCoordinator(lease_ttl_seconds=30)
        lease = _asyncio.run(
            coordinator.acquire_turn(live["id"], f"scope:{session['id']}", "victim-worker")
        )
        assert lease is not None
        service = _service(store, coordinator)

    async def install_attacker(_ws):
        # The route installs identity at auth time; the socket then runs as
        # the attacker for every command it sends.
        scope = UserScope(kind="user", user_id="u_attacker", root=(tmp_path / "u_attacker"))
        set_current_user(
            CurrentUser(id="u_attacker", username="u_attacker", role="user", scope=scope)
        )
        return None

    async def allow_revalidate(_ws):
        return True

    monkeypatch.setattr(auth, "ws_require_auth", install_attacker)
    monkeypatch.setattr(auth, "ws_revalidate", allow_revalidate)
    app = FastAPI()
    app.state.application_container = SimpleNamespace(turns=service)
    app.include_router(unified_ws.router)

    with TestClient(app) as client, client.websocket_connect("/ws") as socket:
        socket.send_json(
            {
                "type": "subscribe_turn",
                "turn_id": finished["id"],
                "protocol_version": "2.0",
            }
        )
        socket.send_json(
            {
                "type": "cancel_turn",
                "turn_id": live["id"],
                "command_id": "cancel-b",
                "protocol_version": "2.0",
            }
        )
        socket.send_json(
            {
                "type": "submit_user_reply",
                "turn_id": live["id"],
                "text": "forged",
                "command_id": "reply-b",
                "protocol_version": "2.0",
            }
        )
        socket.send_json(
            {
                "type": "user_input",
                "turn_id": live["id"],
                "content": "injected",
                "command_id": "input-b",
                "protocol_version": "2.0",
            }
        )
        socket.send_json({"type": "ping", "protocol_version": "2.0"})
        frames = []
        while True:
            frame = socket.receive_json()
            frames.append(frame)
            if frame.get("type") == "pong":
                break

    acks = {
        frame["command_id"]: frame["accepted"]
        for frame in frames
        if frame.get("type") == "command_ack"
    }
    assert acks == {"cancel-b": False, "reply-b": False, "input-b": False}
    assert all(frame.get("content") != "victim secret" for frame in frames)


@pytest.mark.asyncio
async def test_absent_identity_reads_are_refused_with_auth_on(
    tmp_path, as_user, monkeypatch
) -> None:
    """No installed identity must not silently mean unscoped (item 426).

    A future entry point that forgets its row check and reads the store
    directly gets no rows when auth is on and nobody is installed — the
    read scope is a sentinel that matches no principal, never ``""``.
    """
    db = tmp_path / "absent.db"
    with as_user("u_victim"):
        store = SQLiteSessionStore(db_path=db)
        _session, finished, live = await _seed(store)

    _auth(monkeypatch, True)
    # No as_user context: identity is absent, auth is on.
    assert SQLiteSessionStore._turn_read_owner() != ""
    assert await store.get_turn(live["id"]) is None
    assert await store.get_turn(finished["id"]) is None
    assert await store.get_turn_events(finished["id"]) == []
    fresh = SQLiteSessionStore(db_path=db)
    assert await fresh.get_turn(live["id"]) is None

    with as_user("u_victim"):
        assert (await store.get_turn(live["id"]))["id"] == live["id"]


@pytest.mark.asyncio
async def test_absent_identity_reads_stay_unscoped_with_auth_off(
    tmp_path, as_user, monkeypatch
) -> None:
    _auth(monkeypatch, False)
    with as_user("u_victim"):
        store = SQLiteSessionStore(db_path=tmp_path / "absent-off.db")
        _session, _finished, live = await _seed(store)
    # Explicit single-user mode: no identity installed, reads still serve.
    assert SQLiteSessionStore._turn_read_owner() == ""
    assert (await store.get_turn(live["id"]))["id"] == live["id"]


@pytest.mark.asyncio
async def test_internal_marker_is_the_only_unscoped_path_with_auth_on(
    tmp_path, as_user, monkeypatch
) -> None:
    """Trusted internal callers opt in explicitly; absent identity does not."""
    from mytutoros.services.session.scope import internal_turn_read_scope

    db = tmp_path / "internal.db"
    with as_user("u_victim"):
        store = SQLiteSessionStore(db_path=db)
        _session, finished, live = await _seed(store)

    _auth(monkeypatch, True)
    # Still absent identity outside the marker: refused.
    assert await store.get_turn(live["id"]) is None
    with internal_turn_read_scope():
        assert (await store.get_turn(live["id"]))["id"] == live["id"]
        events = await store.get_turn_events(finished["id"])
        assert [event["content"] for event in events] == ["victim secret", ""]
    # Leaving the marker restores the refusal immediately.
    assert await store.get_turn(live["id"]) is None


@pytest.mark.asyncio
async def test_recovery_service_still_recovers_without_identity(
    tmp_path, as_user, monkeypatch
) -> None:
    """Leader recovery is a trusted internal caller: no identity needed."""
    from mytutoros.runtime.coordination.recovery import TurnRecoveryService

    with as_user("u_victim"):
        store = SQLiteSessionStore(db_path=tmp_path / "recovery.db", claim_owner=False)
        _session, _finished, live = await _seed(store)

    _auth(monkeypatch, True)
    coordinator = MemoryCoordinator(lease_ttl_seconds=30)
    service = TurnRecoveryService(coordinator, store)
    # No lease exists for the live turn and no identity is installed: the
    # recovery path must still find the row and fail it terminally.
    assert await service.recover_once() == 1

    with as_user("u_victim"):
        turn = await store.get_turn(live["id"])
        assert turn is not None and turn["status"] == "failed"
