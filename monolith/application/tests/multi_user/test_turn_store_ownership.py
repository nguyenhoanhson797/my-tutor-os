"""A turn is only visible to the account that owns its session store (audit #80).

SQLite has no per-row ``user_id`` filter: isolation normally comes from each
account resolving its own chat-history database. A deployment that points
several accounts at one file therefore has nothing to stop a WebSocket client
from subscribing to, cancelling, or injecting into a turn it can merely name.
These tests pin the guard: the database records an owning account, and both the
application service and the turn lifecycle refuse to act when the request
identity differs — while AUTH-off single-user mode and the owner's own requests
keep working.
"""

from __future__ import annotations

import asyncio
from types import SimpleNamespace

import pytest

from mytutoros.app.service import TurnApplicationService
from mytutoros.runtime.coordination import MemoryCoordinator
from mytutoros.services.session.sqlite_store import SQLiteSessionStore
from mytutoros.services.session.turns.inbox import TurnInbox
from mytutoros.services.session.turns.lifecycle import TurnLifecycle

pytestmark = pytest.mark.asyncio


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


async def _seed(store: SQLiteSessionStore) -> tuple[dict, dict, dict]:
    """One finished turn to stream and one live turn to mutate."""
    session = await store.ensure_session("victim-session")
    finished = await store.begin_turn(session["id"], capability="chat")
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
    live = await store.begin_turn(session["id"], capability="chat")
    return session, finished, live


async def test_foreign_account_cannot_stream_or_mutate_a_turn(
    mu_isolated_root, as_user, monkeypatch
) -> None:
    _auth(monkeypatch, True)
    db = mu_isolated_root / "shared-chat.db"
    with as_user("u_victim"):
        store = SQLiteSessionStore(db_path=db)
        session, finished, live = await _seed(store)

    coordinator = MemoryCoordinator(lease_ttl_seconds=30)
    lease = await coordinator.acquire_turn(live["id"], f"victim:{session['id']}", "victim-worker")
    assert lease is not None

    with as_user("u_attacker"):
        # A fresh instance proves the claim lives in the database: a restarted
        # worker sees the same owner instead of handing the file to whoever
        # opens it first.
        foreign_store = SQLiteSessionStore(db_path=db)
        service = _service(foreign_store, coordinator)
        assert [event async for event in service.subscribe_turn(finished["id"])] == []
        assert await service.cancel_turn(live["id"]) is False
        assert await service.submit_user_reply(live["id"], text="forged") is False
        assert await service.submit_user_input(live["id"], "injected") is False
        assert await service.check_active_turn(session["id"]) is None
        assert await service.get_session(session["id"]) is None
        assert await service.list_sessions() == []

    with as_user("u_victim"):
        assert (await store.get_turn(live["id"]))["status"] == "running"
    await coordinator.release_turn(lease)


async def test_owning_account_keeps_turn_control(mu_isolated_root, as_user, monkeypatch) -> None:
    _auth(monkeypatch, True)
    with as_user("u_victim"):
        store = SQLiteSessionStore(db_path=mu_isolated_root / "own-chat.db")
        session, finished, live = await _seed(store)
        coordinator = MemoryCoordinator(lease_ttl_seconds=30)
        lease = await coordinator.acquire_turn(
            live["id"], f"victim:{session['id']}", "victim-worker"
        )
        service = _service(store, coordinator)

        assert await service.submit_user_reply(live["id"], text="answer") is True
        assert await service.submit_user_input(live["id"], "steer") is True
        active = await service.check_active_turn(session["id"])
        assert active is not None and active["turn_id"] == live["id"]
        events = [event async for event in service.subscribe_turn(finished["id"])]
        assert [event["type"] for event in events][-1] == "done"
        assert await service.cancel_turn(live["id"]) is True

    await coordinator.release_turn(lease)


async def test_lifecycle_refuses_a_shared_store_owned_by_another_account(
    mu_isolated_root, as_user, monkeypatch
) -> None:
    _auth(monkeypatch, True)
    with as_user("u_victim"):
        store = SQLiteSessionStore(db_path=mu_isolated_root / "runtime-chat.db")
        session, finished, live = await _seed(store)
        lifecycle = TurnLifecycle(
            store=store, coordinator=None, owner_id="worker-a", turn_engine=object()
        )
        lifecycle._inboxes[live["id"]] = TurnInbox()
        lifecycle._reply_queues[live["id"]] = asyncio.Queue()

    with as_user("u_attacker"):
        assert await lifecycle.cancel_turn(live["id"]) is False
        assert lifecycle.deliver_user_input(live["id"], "c1", "injected") is False
        assert await lifecycle.submit_user_reply(live["id"], text="forged") is False
        assert [event async for event in lifecycle.subscribe_turn(finished["id"])] == []

    with as_user("u_victim"):
        assert (await store.get_turn(live["id"]))["status"] == "running"


async def test_auth_off_single_user_mode_keeps_serving(
    mu_isolated_root, as_user, monkeypatch
) -> None:
    _auth(monkeypatch, False)
    with as_user("u_solo", role="admin"):
        store = SQLiteSessionStore(db_path=mu_isolated_root / "solo-chat.db")
        session, finished, live = await _seed(store)
        service = _service(store, MemoryCoordinator())

        events = [event async for event in service.subscribe_turn(finished["id"])]
        assert [event["type"] for event in events][-1] == "done"
        assert await service.check_active_turn(session["id"]) is not None
