"""WS session revalidation after upgrade (audit X-9526bab595 / finding #22).

``ws_require_auth`` authenticates once at upgrade; a revoked device
credential, disabled/deleted account, or role change after that must not
leave a mutating WebSocket alive. Consumers revalidate before handling
each command (and periodically while idle); a failed revalidation closes
the socket. Auth-disabled connections and sockets whose auth was faked by
a test (no stashed payload) stay valid.
"""

from __future__ import annotations

import asyncio
import json
import time
from types import SimpleNamespace

import pytest
from starlette.websockets import WebSocketDisconnect

from mytutoros.multi_user import identity


@pytest.fixture
def builtin_auth(mu_isolated_root, monkeypatch):
    from mytutoros.services import auth as auth_service

    monkeypatch.setattr(auth_service, "AUTH_ENABLED", True)
    monkeypatch.setattr(auth_service, "AUTH_SECRET", "test-secret")
    monkeypatch.setattr(auth_service, "POCKETBASE_ENABLED", False)
    return auth_service


def _disable(username: str) -> None:
    users_on_disk = json.loads(identity.USERS_FILE.read_text(encoding="utf-8"))
    users_on_disk[username]["disabled"] = True
    identity.USERS_FILE.write_text(json.dumps(users_on_disk), encoding="utf-8")


class _FakeWs:
    def __init__(self, payload=None, *, stashed: bool = True) -> None:
        self.state = SimpleNamespace()
        if stashed:
            self.state.auth_payload = payload
            self.state.auth_revalidated_at = 0.0
        self.closed_code: int | None = None

    async def close(self, code: int = 1000) -> None:
        self.closed_code = code


def _revalidate(ws: _FakeWs, **kwargs) -> bool:
    from mytutoros.api.routers import auth as auth_router

    return asyncio.run(auth_router.ws_revalidate(ws, **kwargs))


def test_ws_revalidate_without_stashed_payload_is_valid() -> None:
    # Faked auth in tests / legacy consumers: nothing stashed, nothing to fail.
    assert _revalidate(_FakeWs(stashed=False)) is True


def test_ws_revalidate_rejects_disabled_user(builtin_auth, seed_user) -> None:
    from mytutoros.services.auth import TokenPayload

    seed_user("root", role="admin")
    seed_user("alice")
    payload = TokenPayload(username="alice", role="user", user_id=identity.get_user("alice")["id"])
    ws = _FakeWs(payload)
    _disable("alice")
    assert _revalidate(ws) is False
    assert ws.closed_code == 4401


def test_ws_revalidate_rejects_role_change(builtin_auth, seed_user) -> None:
    from mytutoros.services.auth import TokenPayload

    seed_user("alice", role="admin")
    payload = TokenPayload(username="alice", role="admin", user_id=identity.get_user("alice")["id"])
    assert identity.set_role("alice", "user") is True
    assert _revalidate(_FakeWs(payload)) is False


def test_ws_revalidate_device_payload_checks_credential(
    builtin_auth, seed_user, monkeypatch
) -> None:
    from mytutoros.multi_user import device_credentials
    from mytutoros.services.auth import TokenPayload

    # First seeded user is promoted to admin; the device account must not be first.
    seed_user("root", role="admin")
    seed_user("learner1")
    payload = TokenPayload(
        username="learner1",
        role="user",
        user_id=identity.get_user("learner1")["id"],
        device_credential_id="cred-1",
        device_session_nonce="nonce-1",
    )
    monkeypatch.setattr(device_credentials, "validate_device_token", lambda *args: False)
    assert _revalidate(_FakeWs(payload)) is False

    monkeypatch.setattr(device_credentials, "validate_device_token", lambda *args: True)
    assert _revalidate(_FakeWs(payload)) is True


def test_ws_revalidate_pb_mode_skips_local_store(builtin_auth, monkeypatch) -> None:
    from mytutoros.api.routers import auth as auth_router
    from mytutoros.services.auth import TokenPayload

    monkeypatch.setattr(auth_router, "POCKETBASE_ENABLED", True)
    payload = TokenPayload(username="pb-user", role="admin", user_id="pb-1")
    assert _revalidate(_FakeWs(payload)) is True


def test_ws_revalidate_throttle_window_skips_recheck(builtin_auth, seed_user) -> None:
    from mytutoros.services.auth import TokenPayload

    seed_user("root", role="admin")
    seed_user("alice")
    payload = TokenPayload(username="alice", role="user", user_id=identity.get_user("alice")["id"])
    ws = _FakeWs(payload)
    ws.state.auth_revalidated_at = time.monotonic()
    _disable("alice")
    assert _revalidate(ws, min_interval_seconds=300) is True
    assert _revalidate(ws) is False


class _Turns:
    async def cancel_turn(self, turn_id: str, *, command_id: str) -> bool:
        return True

    async def check_active_turn(self, _session_id: str) -> dict[str, str]:
        return {"turn_id": "turn-1", "status": "recovering", "owner_id": "worker-b"}


def test_unified_ws_closes_after_account_disabled_mid_socket(
    builtin_auth, mu_isolated_root, monkeypatch, seed_user
) -> None:
    from fastapi import FastAPI
    from fastapi.testclient import TestClient

    from mytutoros.api.routers import auth as auth_router
    from mytutoros.api.routers import unified_ws

    monkeypatch.setattr(auth_router, "AUTH_ENABLED", True)
    monkeypatch.setattr(auth_router, "POCKETBASE_ENABLED", False)
    seed_user("alice")
    token = builtin_auth.create_token("alice", "user", identity.get_user("alice")["id"])
    app = FastAPI()
    app.state.application_container = SimpleNamespace(turns=_Turns())
    app.include_router(unified_ws.router)
    client = TestClient(app)
    # Browsers always send Origin on WS handshakes; the cookie-path origin
    # check (audit #55/#56) requires an allowlisted one (localhost:3000 is a
    # built-in default). TestClient adds no Origin of its own.
    with client.websocket_connect(
        "/ws", headers={"Cookie": f"dt_token={token}", "Origin": "http://localhost:3000"}
    ) as socket:
        socket.send_json({"type": "ping", "protocol_version": "2.0"})
        assert socket.receive_json() == {"type": "pong", "protocol_version": "2.0"}

        _disable("alice")
        socket.send_json({"type": "ping", "protocol_version": "2.0"})
        with pytest.raises(WebSocketDisconnect):
            socket.receive_json()
