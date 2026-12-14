"""MarginNote4 registration containment (audit #57, K19) - endpoint layer.

The `connect-marginnote4` write must refuse a pinned `db_path` outside the
caller's own MarginNote4 data directory before the manager records anything.

Venue: ``tests/api`` is collected by the Backend api PR job. These arms live
here rather than in ``tests/platform`` because importing the knowledge router
executes its module-level config load, which needs the api job's config
fixture; in a clean platform checkout that import fails before any assertion.
The resolution/junction/symlink arms live in
``tests/platform/security/test_marginnote4_db_path_containment.py``.
"""

from __future__ import annotations

import asyncio
from pathlib import Path
from types import SimpleNamespace

import pytest


def _fake_paths(tmp_path: Path) -> SimpleNamespace:
    return SimpleNamespace(user_data_dir=tmp_path / "user-data")


def _caller_dir(tmp_path: Path) -> Path:
    return tmp_path / "user-data" / "marginnote4"


def test_registration_refuses_outside_db_path(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    from fastapi import HTTPException

    from mytutoros.api.routers import knowledge

    registered: dict[str, object] = {}

    def fake_register(name, *, db_path="", description=""):
        registered["db_path"] = db_path
        return {"name": name, "db_path": db_path}

    monkeypatch.setattr(
        knowledge, "get_kb_manager", lambda: SimpleNamespace(register_marginnote4_kb=fake_register)
    )
    monkeypatch.setattr(
        "mytutoros.services.path_service.get_path_service", lambda: _fake_paths(tmp_path)
    )
    outside = tmp_path / "victim" / "notes.db"

    with pytest.raises(HTTPException) as excinfo:
        asyncio.run(
            knowledge.connect_marginnote4(
                knowledge.ConnectMarginNote4Request(name="Lib", db_path=str(outside))
            )
        )

    assert excinfo.value.status_code == 400
    assert "MarginNote 4 data directory" in str(excinfo.value.detail)
    assert registered == {}, "the manager must never record a refused path"


def test_registration_accepts_inside_db_path(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    from mytutoros.api.routers import knowledge

    def fake_register(name, *, db_path="", description=""):
        return {"name": name, "db_path": db_path}

    monkeypatch.setattr(
        knowledge, "get_kb_manager", lambda: SimpleNamespace(register_marginnote4_kb=fake_register)
    )
    monkeypatch.setattr(
        "mytutoros.services.path_service.get_path_service", lambda: _fake_paths(tmp_path)
    )
    inside = _caller_dir(tmp_path) / "lib.db"

    result = asyncio.run(
        knowledge.connect_marginnote4(
            knowledge.ConnectMarginNote4Request(name="Lib", db_path=str(inside))
        )
    )

    assert result["status"] == "connected"
    assert Path(result["db_path"]) == inside.resolve()
