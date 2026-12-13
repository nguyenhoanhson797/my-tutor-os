"""Per-request account revalidation for builtin JWTs (audit F-acb5e9b947 / F-864d3c0381 / F-a88000a50f / X-418a90691e).

A signed token alone must not confer access: at authentication time the
subject is reloaded from the user store, missing/disabled accounts are
rejected, and the stored role wins over the role claimed in the token.
Login must refuse disabled accounts, and session-handoff completion must
mint from the currently stored identity, not the snapshot from create time.
"""

from __future__ import annotations

import json

import pytest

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


def test_demoted_admin_token_gets_stored_role(builtin_auth, seed_user) -> None:
    seed_user("alice", role="admin")
    alice_id = identity.get_user("alice")["id"]
    token = builtin_auth.create_token("alice", "admin", alice_id)

    assert identity.set_role("alice", "user") is True
    payload = builtin_auth.decode_token(token)
    assert payload is not None
    assert payload.role == "user"
    assert payload.user_id == alice_id


def test_disabled_user_token_is_rejected(builtin_auth, seed_user) -> None:
    seed_user("alice")
    alice_id = identity.get_user("alice")["id"]
    token = builtin_auth.create_token("alice", "user", alice_id)

    assert builtin_auth.decode_token(token) is not None
    _disable("alice")
    assert builtin_auth.decode_token(token) is None


def test_deleted_user_token_is_rejected(builtin_auth, seed_user) -> None:
    seed_user("alice")
    alice_id = identity.get_user("alice")["id"]
    token = builtin_auth.create_token("alice", "admin", alice_id)

    assert identity.delete_user("alice") is True
    assert builtin_auth.decode_token(token) is None


def test_token_with_unknown_user_id_is_rejected_despite_username_match(
    builtin_auth, seed_user
) -> None:
    seed_user("alice", role="admin")
    # Token for a previous account incarnation reusing the username.
    token = builtin_auth.create_token("alice", "admin", "u-deleted-incarnation")
    assert builtin_auth.decode_token(token) is None


def test_authenticate_rejects_disabled_account(builtin_auth, seed_user) -> None:
    seed_user("alice", password="password1234")
    assert builtin_auth.authenticate("alice", "password1234") is not None

    _disable("alice")
    assert builtin_auth.authenticate("alice", "password1234") is None


def _loopback_proxy(app):
    async def forwarded(scope, receive, send):
        if scope["type"] == "http":
            scope = {**scope, "client": ("127.0.0.1", 12345)}
        await app(scope, receive, send)

    return forwarded


def _handoff_client(mu_isolated_root, monkeypatch, bearer: str):
    from fastapi import FastAPI
    from fastapi.testclient import TestClient

    from mytutoros.api.routers import auth as auth_router
    from mytutoros.multi_user import session_handoff

    state_root = mu_isolated_root / "state"
    monkeypatch.setattr(session_handoff, "AUTH_DIR", state_root / "auth")
    monkeypatch.setattr(session_handoff, "_DEFAULT_STORE", None)
    monkeypatch.setattr(session_handoff, "load_or_create_auth_secret", lambda: "test-secret")
    monkeypatch.setattr(auth_router, "AUTH_ENABLED", True)
    monkeypatch.setattr(auth_router, "POCKETBASE_ENABLED", False)
    monkeypatch.setattr(auth_router, "PRIVATE_LOGIN_HOSTS", frozenset({"private.example:8443"}))

    app = FastAPI()
    app.include_router(auth_router.router, prefix="/api/auth")
    return TestClient(_loopback_proxy(app)), bearer


def _double_handoff(client, bearer: str) -> str:
    created = client.post(
        "/api/auth/session-handoff",
        headers={
            "x-mytutoros-frontend-host": "private.example:8443",
            "Authorization": f"Bearer {bearer}",
        },
        json={"public_origin": "https://app.example"},
    )
    assert created.status_code == 200
    exchanged = client.post(
        "/api/auth/session-handoff/exchange",
        headers={"x-mytutoros-frontend-host": "app.example"},
        json={"code": created.json()["code"]},
    )
    assert exchanged.status_code == 200
    return exchanged.json()["ticket"]


def test_handoff_complete_mints_stored_role_after_demotion(
    builtin_auth, mu_isolated_root, monkeypatch, seed_user
) -> None:
    seed_user("alice", role="admin")
    alice_id = identity.get_user("alice")["id"]
    bearer = builtin_auth.create_token("alice", "admin", alice_id)
    client, _ = _handoff_client(mu_isolated_root, monkeypatch, bearer)

    ticket = _double_handoff(client, bearer)
    assert identity.set_role("alice", "user") is True

    completed = client.post(
        "/api/auth/session-handoff/complete",
        headers={"x-mytutoros-frontend-host": "app.example"},
        json={"ticket": ticket},
    )
    assert completed.status_code == 200
    session = builtin_auth.decode_token(completed.cookies.get("dt_token", ""))
    assert session is not None
    assert (session.username, session.role, session.user_id) == ("alice", "user", alice_id)


def test_handoff_complete_rejects_disabled_user(
    builtin_auth, mu_isolated_root, monkeypatch, seed_user
) -> None:
    seed_user("alice")
    alice_id = identity.get_user("alice")["id"]
    bearer = builtin_auth.create_token("alice", "user", alice_id)
    client, _ = _handoff_client(mu_isolated_root, monkeypatch, bearer)

    ticket = _double_handoff(client, bearer)
    _disable("alice")

    completed = client.post(
        "/api/auth/session-handoff/complete",
        headers={"x-mytutoros-frontend-host": "app.example"},
        json={"ticket": ticket},
    )
    assert completed.status_code == 400
