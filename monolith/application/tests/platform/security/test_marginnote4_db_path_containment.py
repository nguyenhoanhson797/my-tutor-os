"""MarginNote4 pinned db_path containment (audit #57, K19).

A pinned ``db_path`` is attacker-supplied KB metadata. It must lie inside the
caller's own MarginNote4 data directory — resolved through symlinks/junctions
first — both when the store path is resolved for use and when a library is
registered, so a store never records a path that could never be opened.

Venue: ``tests/platform`` is collected by a PR job, so these arms execute on
the PR (the Windows-only arms skip on the Linux platform job and execute on
this Windows host; stated in the PR body). The two registration arms live in
``tests/api/test_marginnote4_registration_containment.py`` because importing
the knowledge router needs the api job's config fixture (module-level config
load); see that file's docstring.
"""

from __future__ import annotations

from pathlib import Path
import subprocess
import sys
from types import SimpleNamespace

import pytest

from mytutoros.capabilities.marginnote4.store import resolve_db_path


def _fake_paths(tmp_path: Path) -> SimpleNamespace:
    return SimpleNamespace(user_data_dir=tmp_path / "user-data")


def _caller_dir(tmp_path: Path) -> Path:
    return tmp_path / "user-data" / "marginnote4"


def test_pinned_path_outside_caller_dir_is_refused(tmp_path: Path) -> None:
    outside = tmp_path / "victim" / "notes.db"
    with pytest.raises(ValueError, match="MarginNote 4 data directory"):
        resolve_db_path(
            "Lib", metadata={"db_path": str(outside)}, path_service=_fake_paths(tmp_path)
        )


def test_pinned_path_inside_caller_dir_is_accepted(tmp_path: Path) -> None:
    inside = _caller_dir(tmp_path) / "lib.db"
    resolved = resolve_db_path(
        "Lib", metadata={"db_path": str(inside)}, path_service=_fake_paths(tmp_path)
    )
    assert resolved == inside.resolve()


@pytest.mark.skipif(sys.platform != "win32", reason="junctions are a Windows reparse point")
def test_junction_inside_caller_dir_pointing_out_is_refused(tmp_path: Path) -> None:
    caller = _caller_dir(tmp_path)
    caller.mkdir(parents=True)
    victim = tmp_path / "victim"
    victim.mkdir()
    link = caller / "link"
    subprocess.run(
        f'cmd /c mklink /J "{link}" "{victim}"', shell=True, check=True, capture_output=True
    )
    assert link.is_junction()

    with pytest.raises(ValueError, match="MarginNote 4 data directory"):
        resolve_db_path(
            "Lib",
            metadata={"db_path": str(link / "notes.db")},
            path_service=_fake_paths(tmp_path),
        )


@pytest.mark.skipif(sys.platform != "win32", reason="symlink/case folding arms are Windows")
def test_symlink_inside_caller_dir_pointing_out_is_refused(tmp_path: Path) -> None:
    caller = _caller_dir(tmp_path)
    caller.mkdir(parents=True)
    victim = tmp_path / "victim"
    victim.mkdir()
    link = caller / "link"
    try:
        link.symlink_to(victim, target_is_directory=True)
    except OSError:
        pytest.skip("symlinks are unavailable")

    with pytest.raises(ValueError, match="MarginNote 4 data directory"):
        resolve_db_path(
            "Lib",
            metadata={"db_path": str(link / "notes.db")},
            path_service=_fake_paths(tmp_path),
        )


@pytest.mark.skipif(sys.platform != "win32", reason="case folding is a Windows filesystem trait")
def test_case_variant_spellings_follow_the_filesystem(tmp_path: Path) -> None:
    caller = _caller_dir(tmp_path)
    caller.mkdir(parents=True)
    inside = caller / "lib.db"
    # Same directory spelled with different case resolves inside -> accepted.
    shouted = str(inside).replace("marginnote4", "MARGINNOTE4")
    resolved = resolve_db_path(
        "Lib", metadata={"db_path": shouted}, path_service=_fake_paths(tmp_path)
    )
    assert resolved == inside.resolve()
    # Outside spelled to look like the caller dir by case alone is still outside.
    outside = tmp_path / "user-data2" / "marginnote4" / "notes.db"
    with pytest.raises(ValueError, match="MarginNote 4 data directory"):
        resolve_db_path(
            "Lib",
            metadata={"db_path": str(outside).replace("user-data2", "USER-DATA2")},
            path_service=_fake_paths(tmp_path),
        )


def _pin_outside_metadata(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    outside = tmp_path / "victim" / "notes.db"
    monkeypatch.setattr(
        "mytutoros.multi_user.knowledge_access.resolve_kb_metadata",
        lambda ref: (
            {"name": ref, "type": "marginnote4", "db_path": str(outside)}
            if ref == "Lib"
            else {"name": ref, "type": None}
        ),
    )
    monkeypatch.setattr(
        "mytutoros.services.path_service.get_path_service", lambda: _fake_paths(tmp_path)
    )


def test_chat_binding_fails_closed_on_outside_pin(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    """The chat capability must go inactive, not crash or bind the victim store."""
    from mytutoros.capabilities.marginnote4 import binding as mn4_binding
    from mytutoros.core.context import UnifiedContext

    _pin_outside_metadata(tmp_path, monkeypatch)
    ctx = UnifiedContext(user_message="hi", knowledge_bases=["Lib"])
    assert mn4_binding.marginnote_binding(ctx) is None


def test_device_router_refuses_outside_pin_with_403(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    """Session/device endpoints inherit containment, surfaced as 403 not 500."""
    from fastapi import HTTPException

    from mytutoros.api.routers import marginnote4 as mn4_router

    _pin_outside_metadata(tmp_path, monkeypatch)
    request = SimpleNamespace(headers={"x-mn4-kb": "Lib"})

    with pytest.raises(HTTPException) as excinfo:
        mn4_router._store_for(request)  # noqa: SLF001 - endpoint seam under test

    assert excinfo.value.status_code == 403
