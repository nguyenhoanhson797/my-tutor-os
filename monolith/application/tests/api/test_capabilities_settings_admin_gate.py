"""Capabilities settings writes are deployment-global, so only admins may save.

The endpoint edits ``data/user/settings/agents.yaml`` and ``main.yaml`` through
:func:`mytutoros.services.config.capabilities_settings.save_capabilities_settings`
— the same global files ``/api/settings`` already protects with
``_require_settings_admin``. Reads stay open; only the write is gated.
"""

from __future__ import annotations

from contextvars import Token
from pathlib import Path

from fastapi import FastAPI
from fastapi.testclient import TestClient
import pytest

from mytutoros.api.routers import capabilities_settings as router_module
from mytutoros.multi_user.context import reset_current_user, set_current_user
from mytutoros.multi_user.models import CurrentUser, UserScope
from mytutoros.services.config import capabilities_settings as service

PREFIX = "/api/capabilities"


def _app() -> FastAPI:
    app = FastAPI()
    app.include_router(router_module.router, prefix=PREFIX)
    return app


def _as_role(tmp_path: Path, role: str) -> Token[CurrentUser | None]:
    scope = UserScope(
        kind="admin" if role == "admin" else "user",
        user_id=f"u_{role}",
        root=tmp_path / role,
    )
    return set_current_user(CurrentUser(id=f"u_{role}", username=role, role=role, scope=scope))


@pytest.fixture
def saved(monkeypatch: pytest.MonkeyPatch) -> list[dict]:
    calls: list[dict] = []

    def _record(payload: dict) -> dict:
        calls.append(payload)
        return {"saved": True}

    monkeypatch.setattr(service, "save_capabilities_settings", _record)
    return calls


@pytest.fixture
def readable(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(service, "capabilities_settings_dict", lambda: {"chat": {}})


def test_non_admin_cannot_write_capabilities_settings(tmp_path: Path, saved: list[dict]) -> None:
    token = _as_role(tmp_path, "user")
    try:
        with TestClient(_app()) as client:
            response = client.put(f"{PREFIX}/settings", json={"chat": {"temperature": 1.5}})
    finally:
        reset_current_user(token)

    assert response.status_code == 403
    assert saved == []


def test_admin_can_write_capabilities_settings(tmp_path: Path, saved: list[dict]) -> None:
    token = _as_role(tmp_path, "admin")
    try:
        with TestClient(_app()) as client:
            response = client.put(f"{PREFIX}/settings", json={"chat": {"temperature": 0.2}})
    finally:
        reset_current_user(token)

    assert response.status_code == 200
    assert saved == [{"chat": {"temperature": 0.2}}]


def test_reading_capabilities_settings_stays_open_to_learners(
    tmp_path: Path, readable: None
) -> None:
    token = _as_role(tmp_path, "user")
    try:
        with TestClient(_app()) as client:
            response = client.get(f"{PREFIX}/settings")
    finally:
        reset_current_user(token)

    assert response.status_code == 200
    assert response.json() == {"chat": {}}
