"""Bind/auth gate on the remaining uvicorn launch paths (post-#385 successor).

#385 gated ``run_server`` (the path that resolves and binds its own host).
This suite pins the same gate — via the shared ``runtime_settings`` helpers
and the same acknowledgement env — on the other paths that can bind
non-loopback with auth disabled:

* ``mytutoros.runtime.launcher.start`` (``mytutoros start``), which spawned
  the backend with a hardcoded ``--host 0.0.0.0``;
* ``mytutoros_cli.main.serve`` (``mytutoros serve``), whose ``--host``
  defaulted to ``0.0.0.0``;
* the Docker production entrypoint script (``BACKEND_HOST`` default
  ``0.0.0.0``), which now runs the shared refusal check before ``exec``;
* the Docker dev supervisord backend, which declares its wildcard bind via
  ``MYTUTOROS_BIND_HOST`` so the lifespan gate (#385) applies.

The launcher's *frontend* bind is covered here too (K15, finding #66
remainder): the frontend child received a hardcoded ``HOSTNAME=0.0.0.0`` even
after #385 made the backend follow the resolved host, so the web server stayed
on every interface while the API was loopback-only. The executed tests below
capture each spawned child's environment and select the frontend child by
name, pinning its ``HOSTNAME`` to the same resolved host the backend gets.
The exception is ``--dev`` source frontends (item 396a): this Next version's
dev server ignores ``HOSTNAME``, so ``_resolve_frontend`` must carry
``--hostname <bind_host>`` in the child argv instead; a reused dev frontend
keeps the bind it was started with. Docker/desktop/dev frontends declare
their own hosts and are separate exposure families.

Enumerated and excluded, with reasons in the PR body: the platform app
(``mytutoros.app.platform_agent`` / ``monolith/deploy`` images — no
AUTH_ENABLED synthetic-admin mode exists there), the desktop launcher
(loopback by construction, separate factory), the sandbox runner
(token-gated by #388, no AUTH_ENABLED concept), and the local device launcher
(loopback default).
"""

from __future__ import annotations

import os
from pathlib import Path
import re
import subprocess
import sys
from types import SimpleNamespace
from typing import Any

import pytest

APP_ROOT = Path(__file__).resolve().parents[3]
ACK_ENV = "MYTUTOROS_ALLOW_UNAUTHENTICATED_NONLOOPBACK_BIND"

# ---------------------------------------------------------------------------
# mytutoros start (runtime launcher)
# ---------------------------------------------------------------------------


@pytest.fixture
def launcher_start(monkeypatch: pytest.MonkeyPatch, tmp_path: Path) -> dict[str, Any]:
    """Patch start()'s settings reads; _resolve_frontend is the boot sentinel.

    Reaching _resolve_frontend means the gate let the launch proceed toward
    spawning processes; raising there proves the gate decision without
    actually booting the stack.
    """
    from mytutoros.runtime import launcher
    from mytutoros.services import config as services_config
    from mytutoros.services import setup as services_setup

    sentinel: dict[str, Any] = {}

    def _boom(*_args: Any, **_kwargs: Any) -> Any:
        sentinel["reached"] = True
        raise RuntimeError("gate-passed sentinel")

    monkeypatch.setattr(launcher, "_resolve_frontend", _boom)
    monkeypatch.setattr(services_setup, "init_user_directories", lambda _home: None)
    monkeypatch.setattr(services_config, "ensure_runtime_settings_files", lambda: None)
    monkeypatch.setattr(
        services_config,
        "load_launch_settings",
        lambda _home: SimpleNamespace(backend_port=8001, frontend_port=3782),
    )
    monkeypatch.setattr(services_config, "load_system_settings", lambda: {})
    monkeypatch.setattr(services_config, "export_runtime_settings_to_env", lambda **_kw: {})
    for name in ("MYTUTOROS_BIND_HOST", "HOST", ACK_ENV):
        monkeypatch.delenv(name, raising=False)
    sentinel["home"] = tmp_path / "home"
    sentinel["module"] = launcher
    return sentinel


def _set_launcher_auth(monkeypatch: pytest.MonkeyPatch, enabled: bool) -> None:
    from mytutoros.services import config as services_config

    monkeypatch.setattr(
        services_config, "load_auth_settings", lambda: {"enabled": enabled}, raising=False
    )


def test_launcher_refuses_wildcard_with_auth_disabled_before_boot(
    monkeypatch: pytest.MonkeyPatch, launcher_start: dict[str, Any]
) -> None:
    _set_launcher_auth(monkeypatch, False)
    monkeypatch.setenv("MYTUTOROS_BIND_HOST", "0.0.0.0")

    with pytest.raises(SystemExit, match="AUTH_ENABLED=false"):
        launcher_start["module"].start(home=launcher_start["home"])

    assert "reached" not in launcher_start


def test_launcher_passes_gate_and_proceeds_with_acknowledgement(
    monkeypatch: pytest.MonkeyPatch, launcher_start: dict[str, Any]
) -> None:
    _set_launcher_auth(monkeypatch, False)
    monkeypatch.setenv("MYTUTOROS_BIND_HOST", "0.0.0.0")
    monkeypatch.setenv(ACK_ENV, "1")

    with pytest.raises(RuntimeError, match="gate-passed sentinel"):
        launcher_start["module"].start(home=launcher_start["home"])


def test_launcher_passes_gate_with_auth_enabled(
    monkeypatch: pytest.MonkeyPatch, launcher_start: dict[str, Any]
) -> None:
    _set_launcher_auth(monkeypatch, True)
    monkeypatch.setenv("MYTUTOROS_BIND_HOST", "0.0.0.0")

    with pytest.raises(RuntimeError, match="gate-passed sentinel"):
        launcher_start["module"].start(home=launcher_start["home"])


def test_launcher_passes_gate_on_loopback_default(
    monkeypatch: pytest.MonkeyPatch, launcher_start: dict[str, Any]
) -> None:
    _set_launcher_auth(monkeypatch, False)

    with pytest.raises(RuntimeError, match="gate-passed sentinel"):
        launcher_start["module"].start(home=launcher_start["home"])


def test_launcher_backend_cmd_uses_resolved_bind_host() -> None:
    source = (APP_ROOT / "mytutoros/runtime/launcher.py").read_text(encoding="utf-8")
    host_at = source.index('"--host"')
    following = source[host_at : host_at + 120]
    assert "bind_host" in following
    assert '"0.0.0.0"' not in following


# ---------------------------------------------------------------------------
# Launcher frontend bind (K15, finding #66 remainder)
# ---------------------------------------------------------------------------


class _SpawnSentinel(RuntimeError):
    """Raised by the fake spawn so start() stops before waiting on HTTP."""


def test_spawn_env_selection_picks_the_named_frontend_child() -> None:
    """Per-name selection returns the frontend env, not the first spawn's.

    In real ``start()`` runs both children receive the same ``common_env``
    dict, so the values are identical by construction today; this arm feeds
    divergent records to prove the selection itself is by child name.
    """
    spawns = [
        ("backend", {"HOSTNAME": "backend-only"}),
        ("frontend", {"HOSTNAME": "frontend-only"}),
    ]

    assert _select_spawn_env(spawns, "frontend") == {"HOSTNAME": "frontend-only"}
    with pytest.raises(AssertionError, match="no 'missing' child was spawned"):
        _select_spawn_env(spawns, "missing")


def _select_spawn_env(spawns: list[tuple[str, dict[str, str]]], name: str) -> dict[str, str]:
    """Return a copy of the env recorded for the child spawned as ``name``."""
    for spawn_name, env in spawns:
        if spawn_name == name:
            return dict(env)
    raise AssertionError(f"no {name!r} child was spawned: {[n for n, _env in spawns]!r}")


def _captured_child_env(monkeypatch: pytest.MonkeyPatch, home: Path) -> dict[str, str]:
    """Run launcher.start() through the frontend spawn; return its env by name.

    Each spawn's env is copied at spawn time (item 396c): the backend spawn
    no longer stands in for the frontend child through a shared dict.
    """
    from mytutoros.runtime import launcher
    from mytutoros.services import config as services_config
    from mytutoros.services import setup as services_setup

    spawns: list[tuple[str, dict[str, str]]] = []
    frontend = SimpleNamespace(
        kind="bundled",
        command=[sys.executable, "-c", "pass"],
        cwd=str(home),
        url="http://localhost:3782",
        pid=None,
        port=3782,
    )
    monkeypatch.setattr(launcher, "_resolve_frontend", lambda *_a, **_kw: frontend)
    monkeypatch.setattr(launcher, "_detect_existing_source_frontend", lambda _f: None)
    monkeypatch.setattr(
        launcher,
        "_resolve_port_conflicts",
        lambda **kw: (kw["backend_port"], kw["frontend_port"]),
    )
    monkeypatch.setattr(launcher, "_install_signal_handlers", lambda *_a, **_kw: None)
    monkeypatch.setattr(services_setup, "init_user_directories", lambda _home: None)
    monkeypatch.setattr(services_config, "ensure_runtime_settings_files", lambda: None)
    monkeypatch.setattr(
        services_config,
        "load_launch_settings",
        lambda _home: SimpleNamespace(backend_port=8001, frontend_port=3782, settings_dir=home),
    )
    monkeypatch.setattr(services_config, "load_system_settings", lambda: {})
    monkeypatch.setattr(services_config, "export_runtime_settings_to_env", lambda **_kw: {})
    monkeypatch.setattr(services_config, "get_ws_max_size", lambda: 16 * 1024 * 1024)
    monkeypatch.setattr(
        services_config,
        "get_runtime_settings_service",
        lambda: SimpleNamespace(settings_derived_keys=lambda: []),
    )

    def _spawn(_cmd: list[str], *, cwd: str, env: dict[str, str], name: str) -> Any:
        spawns.append((name, dict(env)))
        if name == "backend":
            fake_process = SimpleNamespace(poll=lambda: 0, pid=999999)
            return launcher.ManagedProcess(name=name, process=fake_process, pgid=None)
        raise _SpawnSentinel

    monkeypatch.setattr(launcher, "_spawn", _spawn)
    monkeypatch.setattr(launcher, "_wait_for_http", lambda **_kwargs: None)

    with pytest.raises(_SpawnSentinel):
        launcher.start(home=home, open_browser=False)
    return _select_spawn_env(spawns, "frontend")


def test_launcher_frontend_bind_defaults_to_loopback(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path
) -> None:
    for name in ("MYTUTOROS_BIND_HOST", "HOST", ACK_ENV):
        monkeypatch.delenv(name, raising=False)
    _set_launcher_auth(monkeypatch, False)

    env = _captured_child_env(monkeypatch, tmp_path / "home")

    assert env["HOSTNAME"] == "127.0.0.1", (
        "the frontend child must follow the backend's resolved loopback bind, "
        "not the old hardcoded wildcard"
    )


def test_launcher_frontend_bind_follows_acknowledged_wildcard(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path
) -> None:
    _set_launcher_auth(monkeypatch, False)
    monkeypatch.setenv("MYTUTOROS_BIND_HOST", "0.0.0.0")
    monkeypatch.setenv(ACK_ENV, "1")

    env = _captured_child_env(monkeypatch, tmp_path / "home")

    assert env["HOSTNAME"] == "0.0.0.0"


def test_launcher_frontend_bind_follows_a_specific_non_loopback_host(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path
) -> None:
    _set_launcher_auth(monkeypatch, True)
    monkeypatch.setenv("MYTUTOROS_BIND_HOST", "192.168.7.10")

    env = _captured_child_env(monkeypatch, tmp_path / "home")

    assert env["HOSTNAME"] == "192.168.7.10", (
        "the frontend must bind exactly the host the gate approved, "
        "not a wildcard that widens the surface"
    )


def _dev_frontend_runtime(monkeypatch: pytest.MonkeyPatch, tmp_path: Path, **kwargs: Any) -> Any:
    """Resolve a dev source frontend with its filesystem seams stubbed."""
    from mytutoros.runtime import launcher

    source = tmp_path / "web"
    (source / "node_modules").mkdir(parents=True)
    monkeypatch.setattr(launcher, "_packaged_web_dir", lambda: None)
    monkeypatch.setattr(launcher, "_source_web_dir", lambda _home: source)
    monkeypatch.setattr(launcher.shutil, "which", lambda name: f"/bin/{name}")
    return launcher._resolve_frontend(
        tmp_path,
        3782,
        api_base="http://localhost:8001",
        auth_enabled=False,
        dev=True,
        **kwargs,
    )


def test_launcher_dev_frontend_hostname_defaults_to_loopback_in_argv(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path
) -> None:
    """next dev ignores HOSTNAME here, so argv must carry the bind (396a)."""

    runtime = _dev_frontend_runtime(monkeypatch, tmp_path)

    assert runtime.kind == "source"
    assert runtime.command == [
        "/bin/npm",
        "run",
        "dev",
        "--",
        "--hostname",
        "127.0.0.1",
        "--port",
        "3782",
    ]
    assert "0.0.0.0" not in runtime.command


def test_launcher_dev_frontend_hostname_follows_specific_bind_host(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path
) -> None:
    runtime = _dev_frontend_runtime(monkeypatch, tmp_path, bind_host="192.168.7.10")

    hostname_at = runtime.command.index("--hostname")
    assert runtime.command[hostname_at + 1] == "192.168.7.10"
    assert "0.0.0.0" not in runtime.command


# ---------------------------------------------------------------------------
# Launcher readiness probe host (item 396b)
# ---------------------------------------------------------------------------


@pytest.mark.parametrize(
    "bind_host,expected",
    [
        ("127.0.0.1", "http://127.0.0.1:8001/"),
        ("localhost", "http://127.0.0.1:8001/"),
        ("::1", "http://127.0.0.1:8001/"),
        ("0.0.0.0", "http://127.0.0.1:8001/"),
        ("::", "http://127.0.0.1:8001/"),
        ("", "http://127.0.0.1:8001/"),
        ("192.168.7.10", "http://192.168.7.10:8001/"),
        ("2001:db8::5", "http://[2001:db8::5]:8001/"),
    ],
)
def test_readiness_probe_url_follows_bind_host(bind_host: str, expected: str) -> None:
    """Loopback/wildcard probe at 127.0.0.1 as today; specific binds probe at
    the bind address itself, where the child is actually listening."""
    from mytutoros.runtime import launcher

    assert launcher._readiness_probe_url(bind_host, 8001) == expected


def _captured_first_probe_url(monkeypatch: pytest.MonkeyPatch, home: Path) -> dict[str, Any]:
    """Run start() to the first readiness probe and capture its URL."""
    from mytutoros.runtime import launcher
    from mytutoros.services import config as services_config
    from mytutoros.services import setup as services_setup

    captured: dict[str, Any] = {}
    frontend = SimpleNamespace(
        kind="bundled",
        command=[sys.executable, "-c", "pass"],
        cwd=str(home),
        url="http://localhost:3782",
        pid=None,
        port=3782,
    )
    monkeypatch.setattr(launcher, "_resolve_frontend", lambda *_a, **_kw: frontend)
    monkeypatch.setattr(launcher, "_detect_existing_source_frontend", lambda _f: None)
    monkeypatch.setattr(
        launcher,
        "_resolve_port_conflicts",
        lambda **kw: (kw["backend_port"], kw["frontend_port"]),
    )
    monkeypatch.setattr(launcher, "_install_signal_handlers", lambda *_a, **_kw: None)
    monkeypatch.setattr(services_setup, "init_user_directories", lambda _home: None)
    monkeypatch.setattr(services_config, "ensure_runtime_settings_files", lambda: None)
    monkeypatch.setattr(
        services_config,
        "load_launch_settings",
        lambda _home: SimpleNamespace(backend_port=8001, frontend_port=3782, settings_dir=home),
    )
    monkeypatch.setattr(services_config, "load_system_settings", lambda: {})
    monkeypatch.setattr(services_config, "export_runtime_settings_to_env", lambda **_kw: {})
    monkeypatch.setattr(services_config, "get_ws_max_size", lambda: 16 * 1024 * 1024)
    monkeypatch.setattr(
        services_config,
        "get_runtime_settings_service",
        lambda: SimpleNamespace(settings_derived_keys=lambda: []),
    )

    def _fake_spawn(_cmd: list[str], *, cwd: str, env: dict[str, str], name: str) -> Any:
        fake_process = SimpleNamespace(poll=lambda: 0, pid=999999)
        return launcher.ManagedProcess(name=name, process=fake_process, pgid=None)

    def _capture_probe(**kwargs: Any) -> None:
        captured.update(kwargs)
        raise _SpawnSentinel

    monkeypatch.setattr(launcher, "_spawn", _fake_spawn)
    monkeypatch.setattr(launcher, "_wait_for_http", _capture_probe)

    with pytest.raises(_SpawnSentinel):
        launcher.start(home=home, open_browser=False)
    return captured


def test_launcher_backend_probe_targets_specific_bind_host(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path
) -> None:
    monkeypatch.setenv("MYTUTOROS_BIND_HOST", "192.168.7.10")
    _set_launcher_auth(monkeypatch, True)

    captured = _captured_first_probe_url(monkeypatch, tmp_path / "home")

    assert captured["url"] == "http://192.168.7.10:8001/", (
        "a specific non-wildcard bind is not listening on 127.0.0.1; "
        "the readiness probe must dial the approved bind address"
    )


def test_launcher_backend_probe_stays_loopback_for_wildcard_bind(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path
) -> None:
    monkeypatch.setenv("MYTUTOROS_BIND_HOST", "0.0.0.0")
    monkeypatch.setenv(ACK_ENV, "1")
    _set_launcher_auth(monkeypatch, False)

    captured = _captured_first_probe_url(monkeypatch, tmp_path / "home")

    assert captured["url"] == "http://127.0.0.1:8001/"


# ---------------------------------------------------------------------------
# mytutoros serve (CLI)
# ---------------------------------------------------------------------------


def _invoke_serve(
    monkeypatch: pytest.MonkeyPatch, args: list[str], *, auth_enabled: bool
) -> tuple[Any, dict[str, Any]]:
    from mytutoros.services import config as services_config

    captured: dict[str, Any] = {}

    fake_uvicorn = SimpleNamespace(run=lambda *a, **kw: captured.update(kw))
    monkeypatch.setitem(sys.modules, "uvicorn", fake_uvicorn)
    monkeypatch.setattr(
        services_config, "load_auth_settings", lambda: {"enabled": auth_enabled}, raising=False
    )
    monkeypatch.setattr(services_config, "load_system_settings", lambda: {}, raising=False)

    import mytutoros.modules.catalog as catalog

    monkeypatch.setattr(catalog, "require_module", lambda _name: None, raising=False)

    from typer.testing import CliRunner

    from mytutoros_cli.main import app

    result = CliRunner().invoke(app, ["serve", "--port", "8123", *args])
    return result, captured


def test_serve_defaults_to_loopback_bind(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    for name in ("MYTUTOROS_BIND_HOST", "HOST", ACK_ENV):
        monkeypatch.delenv(name, raising=False)

    result, captured = _invoke_serve(monkeypatch, [], auth_enabled=False)

    assert result.exit_code == 0, result.output
    assert captured["host"] == "127.0.0.1"


def test_serve_refuses_wildcard_with_auth_disabled(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.delenv(ACK_ENV, raising=False)

    result, captured = _invoke_serve(monkeypatch, ["--host", "0.0.0.0"], auth_enabled=False)

    assert result.exit_code == 2
    assert "AUTH_ENABLED=false" in result.output
    assert captured == {}, "uvicorn.run must not be called when the gate refuses"


def test_serve_boots_wildcard_with_acknowledgement(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setenv(ACK_ENV, "1")

    result, captured = _invoke_serve(monkeypatch, ["--host", "0.0.0.0"], auth_enabled=False)

    assert result.exit_code == 0, result.output
    assert captured["host"] == "0.0.0.0"


def test_serve_boots_wildcard_with_auth_enabled(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.delenv(ACK_ENV, raising=False)

    result, captured = _invoke_serve(monkeypatch, ["--host", "0.0.0.0"], auth_enabled=True)

    assert result.exit_code == 0, result.output
    assert captured["host"] == "0.0.0.0"


# ---------------------------------------------------------------------------
# Docker entrypoint (production) + dev supervisord declaration
# ---------------------------------------------------------------------------


def _dockerfile() -> str:
    return (APP_ROOT / "Dockerfile").read_text(encoding="utf-8")


def _start_backend_script() -> str:
    text = _dockerfile()
    start = text.index("cat > /app/start-backend.sh")
    end = text.index("\nEOF", start)
    return text[start:end]


def test_docker_entrypoint_gates_before_exec_uvicorn() -> None:
    script = _start_backend_script()
    gate_at = script.index("bind_auth_refusal")
    exec_at = script.index("exec python -m uvicorn")
    assert gate_at < exec_at, "the refusal check must run before uvicorn is exec'd"
    assert "MYTUTOROS_BIND_HOST=${BACKEND_HOST}" in script


def test_docker_dev_backend_declares_bind_for_lifespan_gate() -> None:
    text = _dockerfile()
    dev_at = text.index("[program:backend]", text.index("Development overrides"))
    section = text[dev_at : text.index("[program:frontend]", dev_at)]
    assert 'MYTUTOROS_BIND_HOST="0.0.0.0"' in section


def _entrypoint_snippet() -> str:
    script = _start_backend_script()
    match = re.search(r'python -c "([^"]*bind_auth_refusal[^"]*)"', script)
    assert match, "entrypoint pre-flight snippet not found in Dockerfile"
    return match.group(1)


def _run_snippet(tmp_path: Path, *, auth_enabled: bool, extra_env: dict[str, str]) -> Any:
    home = tmp_path / "home"
    env = {
        **os.environ,
        "PYTHONPATH": str(APP_ROOT),
        "MYTUTOROS_HOME": str(home),
        **extra_env,
    }
    # Discover where this process resolves its settings dir, then write the
    # auth.json the snippet's load_auth_settings call will read.
    probe = subprocess.run(
        [
            sys.executable,
            "-c",
            "from mytutoros.services.config.runtime_settings import _global_settings_dir;"
            " print(_global_settings_dir())",
        ],
        env=env,
        capture_output=True,
        text=True,
        timeout=120,
        check=False,
    )
    assert probe.returncode == 0, probe.stderr
    settings_dir = Path(probe.stdout.strip().splitlines()[-1])
    settings_dir.mkdir(parents=True, exist_ok=True)
    (settings_dir / "auth.json").write_text(
        '{"version": 1, "enabled": %s}' % ("true" if auth_enabled else "false"),
        encoding="utf-8",
    )
    return subprocess.run(
        [sys.executable, "-c", _entrypoint_snippet()],
        env=env,
        capture_output=True,
        text=True,
        timeout=120,
        check=False,
    )


def test_docker_snippet_refuses_wildcard_with_auth_disabled(tmp_path: Path) -> None:
    result = _run_snippet(tmp_path, auth_enabled=False, extra_env={"BACKEND_HOST": "0.0.0.0"})
    assert result.returncode == 1
    assert "AUTH_ENABLED=false" in result.stderr


def test_docker_snippet_boots_wildcard_with_acknowledgement(tmp_path: Path) -> None:
    result = _run_snippet(
        tmp_path,
        auth_enabled=False,
        extra_env={"BACKEND_HOST": "0.0.0.0", ACK_ENV: "1"},
    )
    assert result.returncode == 0, result.stderr


def test_docker_snippet_boots_wildcard_with_auth_enabled(tmp_path: Path) -> None:
    result = _run_snippet(tmp_path, auth_enabled=True, extra_env={"BACKEND_HOST": "0.0.0.0"})
    assert result.returncode == 0, result.stderr


def test_docker_snippet_boots_loopback_with_auth_disabled(tmp_path: Path) -> None:
    result = _run_snippet(tmp_path, auth_enabled=False, extra_env={"BACKEND_HOST": "127.0.0.1"})
    assert result.returncode == 0, result.stderr
