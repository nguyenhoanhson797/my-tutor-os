"""The CLI workers warning must go to stderr, like the launcher and run_server.

``mytutoros serve`` launched uvicorn but printed its process-local OAuth
warning on stdout, so a caller that captured stdout got a warning where it
expected the server's own output. The sibling launch points already use
stderr; this keeps the three consistent.
"""

from __future__ import annotations

import sys
from types import SimpleNamespace

import pytest

WARNING = "MCP OAuth consent flows are process-local"


def _invoke_serve(monkeypatch, *, backend_workers: int):
    from mytutoros.services import config as services_config

    captured: dict = {}
    fake_uvicorn = SimpleNamespace(run=lambda *args, **kwargs: captured.update(kwargs))
    monkeypatch.setitem(sys.modules, "uvicorn", fake_uvicorn)
    monkeypatch.setattr(
        services_config, "load_auth_settings", lambda: {"enabled": False}, raising=False
    )
    monkeypatch.setattr(
        services_config,
        "load_system_settings",
        lambda: {"backend_workers": backend_workers},
        raising=False,
    )

    import mytutoros.modules.catalog as catalog

    monkeypatch.setattr(catalog, "require_module", lambda _name: None, raising=False)

    from typer.testing import CliRunner

    from mytutoros_cli.main import app

    result = CliRunner().invoke(app, ["serve", "--port", "8123"])
    return result, captured


def test_workers_warning_is_written_to_stderr(monkeypatch: pytest.MonkeyPatch) -> None:
    result, captured = _invoke_serve(monkeypatch, backend_workers=2)

    assert result.exit_code == 0, result.output
    assert captured["workers"] == 2
    assert WARNING in result.stderr
    assert WARNING not in result.stdout


def test_no_workers_warning_with_one_worker(monkeypatch: pytest.MonkeyPatch) -> None:
    result, captured = _invoke_serve(monkeypatch, backend_workers=1)

    assert result.exit_code == 0, result.output
    assert captured["workers"] == 1
    assert WARNING not in result.stderr
    assert WARNING not in result.stdout
