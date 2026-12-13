"""PocketBase shared-client token hygiene (QA BLOCK on PR #431, findings B1/B2).

The backend uses one superuser-authenticated PocketBase singleton for all
session/knowledge traffic, and collection rules are now superuser-only
(null) — a resident *user* token on that singleton means every app
operation is denied. The pinned SDK (pocketbase==0.17.3) saves the user
token into ``client.auth_store`` on ``auth_with_password``, so PB-mode
login must authenticate on a throwaway client, never the singleton.
Symmetrically, with ``pocketbase_url`` set but no admin credentials the
client must fail fast instead of connecting unauthenticated (which null
rules would silently deny everywhere).
"""

from __future__ import annotations

import sys
from types import ModuleType, SimpleNamespace

import pytest


class _AuthStore:
    def __init__(self) -> None:
        self.token: str | None = None
        self.record = None

    def save(self, token, record) -> None:
        self.token = token
        self.record = record


class _Admins:
    def __init__(self, client) -> None:
        self._client = client

    def auth_with_password(self, email, password):
        self._client.auth_store.save("SUPERUSER_TOKEN", SimpleNamespace(id="admin-1"))
        return SimpleNamespace(token="SUPERUSER_TOKEN")


class _UsersCollection:
    """Mimics SDK 0.17.3: password auth saves the USER token into auth_store."""

    def __init__(self, client) -> None:
        self._client = client

    def auth_with_password(self, username, password):
        record = SimpleNamespace(id="user-1", email="alice@example.com", role="user")
        self._client.auth_store.save("USER_TOKEN", record)
        return SimpleNamespace(token="USER_TOKEN", record=record)

    def create(self, body):
        self._client.created.append(body)
        return SimpleNamespace(id="user-1")


class _FakePocketBase:
    instances: list = []

    def __init__(self, base_url) -> None:
        self.base_url = base_url
        self.auth_store = _AuthStore()
        self.admins = _Admins(self)
        self.created: list = []
        _FakePocketBase.instances.append(self)

    def collection(self, name):
        return _UsersCollection(self)


@pytest.fixture
def pb_env(monkeypatch):
    from mytutoros.services import pocketbase_client

    _FakePocketBase.instances = []
    fake_module = ModuleType("pocketbase")
    fake_module.PocketBase = _FakePocketBase  # type: ignore[attr-defined]
    monkeypatch.setitem(sys.modules, "pocketbase", fake_module)
    monkeypatch.setattr(pocketbase_client, "_client", None)
    monkeypatch.setattr(pocketbase_client, "_client_initialised", False)
    monkeypatch.setattr(pocketbase_client, "_client_key", "")
    return pocketbase_client


def _settings(monkeypatch, pb_env, *, email="admin@example.com", password="admin-pw"):
    monkeypatch.setattr(
        pb_env,
        "_pocketbase_settings",
        lambda: {
            "url": "http://pocketbase:8090",
            "admin_email": email,
            "admin_password": password,
        },
    )


def test_pb_login_does_not_pollute_shared_client(monkeypatch, pb_env) -> None:
    from mytutoros.services import auth as auth_service

    _settings(monkeypatch, pb_env)
    singleton = pb_env.get_pb_client()
    assert singleton.auth_store.token == "SUPERUSER_TOKEN"

    result = auth_service.authenticate_pb("alice", "user-pw")

    assert result is not None
    payload, token = result
    assert token == "USER_TOKEN"
    assert payload.username == "alice@example.com"
    # The shared singleton must still hold the superuser token, and the
    # login must have happened on a separate throwaway client.
    assert singleton.auth_store.token == "SUPERUSER_TOKEN"
    assert _FakePocketBase.instances[-1] is not singleton
    assert _FakePocketBase.instances[-1].auth_store.token == "USER_TOKEN"


def test_get_pb_client_fails_fast_without_admin_credentials(monkeypatch, pb_env) -> None:
    _settings(monkeypatch, pb_env, email="", password="")

    with pytest.raises(RuntimeError, match="admin"):
        pb_env.get_pb_client()

    assert pb_env._client_initialised is False
    assert _FakePocketBase.instances == []


def test_get_pb_client_without_url_raises_not_configured(monkeypatch, pb_env) -> None:
    monkeypatch.setattr(
        pb_env,
        "_pocketbase_settings",
        lambda: {"url": "", "admin_email": "", "admin_password": ""},
    )

    with pytest.raises(RuntimeError, match="not configured"):
        pb_env.get_pb_client()


def test_register_pb_uses_shared_admin_client_without_clobbering(monkeypatch, pb_env) -> None:
    from mytutoros.services import auth as auth_service

    _settings(monkeypatch, pb_env)
    singleton = pb_env.get_pb_client()

    created = auth_service.register_pb("alice", "alice@example.com", "user-pw")

    assert created == {"id": "user-1", "username": "alice", "email": "alice@example.com"}
    assert singleton.created, "registration must go through the shared admin client"
    assert singleton.auth_store.token == "SUPERUSER_TOKEN"
