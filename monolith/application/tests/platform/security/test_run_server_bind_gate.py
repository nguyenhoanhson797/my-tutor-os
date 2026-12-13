"""Fail-closed bind gate for the monolith server launch (audit F-717de074a6).

The legacy API resolves every request to a synthetic local admin when auth is
disabled (``services/auth.py``), so a wildcard bind with auth off hands the
whole workspace to any unauthenticated caller who can reach the port. The
launch path must therefore default to loopback and refuse to serve a
non-loopback bind while auth stays disabled, unless the deployment explicitly
acknowledges the risk with ``MYTUTOROS_ALLOW_UNAUTHENTICATED_NONLOOPBACK_BIND``.
The desktop app is unaffected: its launcher binds 127.0.0.1 directly and does
not use ``run_server``.
"""

from __future__ import annotations

from pathlib import Path
from typing import Any

import pytest

from mytutoros.api import run_server
from mytutoros.services.config.runtime_settings import (
    bind_auth_refusal,
    declared_bind_auth_refusal,
    is_loopback_bind,
    resolve_bind_host,
    unauthenticated_bind_acknowledged,
)

ACK_ENV = "MYTUTOROS_ALLOW_UNAUTHENTICATED_NONLOOPBACK_BIND"


# ---------------------------------------------------------------------------
# Bind resolution
# ---------------------------------------------------------------------------


def test_bind_host_defaults_to_loopback() -> None:
    assert resolve_bind_host({}) == "127.0.0.1"


def test_bind_host_env_wins_over_host_env() -> None:
    environ = {"MYTUTOROS_BIND_HOST": "0.0.0.0", "HOST": "127.0.0.1"}
    assert resolve_bind_host(environ) == "0.0.0.0"


def test_bind_host_falls_back_to_host_env() -> None:
    assert resolve_bind_host({"HOST": "192.168.1.5"}) == "192.168.1.5"


def test_blank_bind_host_falls_back_to_loopback() -> None:
    assert resolve_bind_host({"MYTUTOROS_BIND_HOST": "  "}) == "127.0.0.1"


@pytest.mark.parametrize(
    ("host", "expected"),
    [
        ("127.0.0.1", True),
        ("127.0.0.2", True),
        ("::1", True),
        ("localhost", True),
        ("0.0.0.0", False),
        ("::", False),
        ("192.168.1.5", False),
        ("example.com", False),
        ("", False),
    ],
)
def test_is_loopback_bind(host: str, expected: bool) -> None:
    assert is_loopback_bind(host) is expected


# ---------------------------------------------------------------------------
# Refusal decision
# ---------------------------------------------------------------------------


def test_wildcard_bind_with_auth_disabled_is_refused() -> None:
    refusal = bind_auth_refusal("0.0.0.0", auth_enabled=False, environ={})
    assert refusal is not None
    assert "AUTH_ENABLED=false" in refusal
    assert ACK_ENV in refusal


def test_specific_nonloopback_bind_with_auth_disabled_is_refused() -> None:
    assert bind_auth_refusal("192.168.1.5", auth_enabled=False, environ={}) is not None


def test_loopback_bind_with_auth_disabled_is_allowed() -> None:
    assert bind_auth_refusal("127.0.0.1", auth_enabled=False, environ={}) is None


def test_wildcard_bind_with_auth_enabled_is_allowed() -> None:
    assert bind_auth_refusal("0.0.0.0", auth_enabled=True, environ={}) is None


def test_acknowledgement_env_allows_wildcard_with_auth_disabled() -> None:
    environ = {ACK_ENV: "1"}
    assert unauthenticated_bind_acknowledged(environ) is True
    assert bind_auth_refusal("0.0.0.0", auth_enabled=False, environ=environ) is None


@pytest.mark.parametrize("value", ["true", "True", "yes", "on", "1"])
def test_acknowledgement_env_truthy_spellings(value: str) -> None:
    assert unauthenticated_bind_acknowledged({ACK_ENV: value}) is True


@pytest.mark.parametrize("value", ["", "0", "false", "no", "off", "unrelated"])
def test_acknowledgement_env_other_values_do_not_acknowledge(value: str) -> None:
    assert unauthenticated_bind_acknowledged({ACK_ENV: value}) is False


def test_declared_nonloopback_env_host_is_refused_in_lifespan() -> None:
    environ = {"MYTUTOROS_BIND_HOST": "0.0.0.0"}
    assert declared_bind_auth_refusal(environ, auth_enabled=False) is not None


def test_undeclared_bind_host_keeps_lifespan_warning_path() -> None:
    # The lifespan cannot see the real bind of other launch points (uvicorn
    # CLI, Docker entrypoint); run_server owns the authoritative gate for
    # its path. Undeclared must not refuse here or plain local
    # `uvicorn mytutoros.api.main:app` (loopback by default) would break.
    assert declared_bind_auth_refusal({}, auth_enabled=False) is None


# ---------------------------------------------------------------------------
# run_server launch behaviour (proving boot assertions)
# ---------------------------------------------------------------------------


@pytest.fixture
def launch(monkeypatch: pytest.MonkeyPatch, tmp_path: Path) -> dict[str, Any]:
    captured: dict[str, Any] = {}

    monkeypatch.setattr(run_server, "get_runtime_home", lambda: tmp_path)
    monkeypatch.setattr(run_server.os, "chdir", lambda _path: None)
    monkeypatch.setattr(run_server.uvicorn, "run", lambda *args, **kwargs: captured.update(kwargs))

    from mytutoros import logging as mytutoros_logging
    from mytutoros.runtime import mode
    from mytutoros.services import setup

    monkeypatch.setattr(mytutoros_logging, "configure_logging", lambda: None)
    monkeypatch.setattr(mode, "set_mode", lambda _mode: None)
    monkeypatch.setattr(setup, "get_backend_port", lambda _root: 8001)
    for name in ("MYTUTOROS_BIND_HOST", "HOST", ACK_ENV):
        monkeypatch.delenv(name, raising=False)
    return captured


def _set_auth_enabled(monkeypatch: pytest.MonkeyPatch, enabled: bool) -> None:
    from mytutoros.services import config as services_config

    monkeypatch.setattr(
        services_config, "load_auth_settings", lambda: {"enabled": enabled}, raising=False
    )


def test_run_server_defaults_to_loopback_bind(
    monkeypatch: pytest.MonkeyPatch, launch: dict[str, Any]
) -> None:
    _set_auth_enabled(monkeypatch, False)

    run_server.main()

    assert launch["host"] == "127.0.0.1"


def test_run_server_refuses_wildcard_bind_with_auth_disabled(
    monkeypatch: pytest.MonkeyPatch, launch: dict[str, Any]
) -> None:
    _set_auth_enabled(monkeypatch, False)
    monkeypatch.setenv("MYTUTOROS_BIND_HOST", "0.0.0.0")

    with pytest.raises(SystemExit):
        run_server.main()

    assert launch == {}, "uvicorn must not start when the bind gate refuses"


def test_run_server_boots_wildcard_bind_with_acknowledgement(
    monkeypatch: pytest.MonkeyPatch, launch: dict[str, Any]
) -> None:
    _set_auth_enabled(monkeypatch, False)
    monkeypatch.setenv("MYTUTOROS_BIND_HOST", "0.0.0.0")
    monkeypatch.setenv(ACK_ENV, "1")

    run_server.main()

    assert launch["host"] == "0.0.0.0"


def test_run_server_boots_wildcard_bind_with_auth_enabled(
    monkeypatch: pytest.MonkeyPatch, launch: dict[str, Any]
) -> None:
    _set_auth_enabled(monkeypatch, True)
    monkeypatch.setenv("MYTUTOROS_BIND_HOST", "0.0.0.0")

    run_server.main()

    assert launch["host"] == "0.0.0.0"
