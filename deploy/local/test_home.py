"""The local data home: one folder, idempotent init, no secret in output.

Run with the API virtualenv:
  mytutoros-api/.venv/Scripts/python.exe -m pytest deploy/local/test_home.py
"""

from __future__ import annotations

import importlib.util
import json
from pathlib import Path

import pytest

MODULE_PATH = Path(__file__).resolve().parent / "home.py"
_spec = importlib.util.spec_from_file_location("mytutoros_local_home", MODULE_PATH)
assert _spec and _spec.loader
home_module = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(home_module)


def _env_values(path: Path) -> dict[str, str]:
    values = {}
    for line in path.read_text(encoding="utf-8").splitlines():
        name, _, value = line.partition("=")
        values[name] = value
    return values


def test_init_creates_the_layout_and_is_idempotent(tmp_path: Path, capsys: pytest.CaptureFixture[str]) -> None:
    home = tmp_path / "home"
    manifest = home_module.init_home(home)

    assert manifest["schema"] == 1
    assert manifest["kind"] == "mytutoros-home"
    assert manifest["profile"] == "local"
    for relative in home_module.LAYOUT:
        assert (home / relative).is_dir(), relative
    assert (home / "home.json").is_file()

    env_file = home / "config" / ".env"
    values = _env_values(env_file)
    assert set(values) == {
        "POSTGRES_PASSWORD",
        "MINIO_ROOT_PASSWORD",
        "BYOK_ENCRYPTION_KEY",
        "AGENT_JOB_SECRET_KEY",
        "AGENT_PUBLIC_KEYS",
        "BE_SERVICE_PUBLIC_KEYS",
    }
    assert (home / "secrets" / "api_jwt_private_key.pem").is_file()
    assert (home / "secrets" / "agent_jwt_private_key.pem").is_file()

    before = env_file.read_bytes()
    home_module.init_home(home)
    assert env_file.read_bytes() == before

    assert home_module.problems(home) == []
    captured = capsys.readouterr()
    assert values["POSTGRES_PASSWORD"] not in captured.out
    assert values["POSTGRES_PASSWORD"] not in captured.err


def test_status_names_what_is_missing(tmp_path: Path) -> None:
    home = tmp_path / "home"
    assert home_module.problems(home) == [f"{home} does not exist"]

    home_module.init_home(home)
    (home / "config" / ".env").unlink()
    found = home_module.problems(home)
    assert "config/.env is missing" in found


def test_a_newer_schema_is_refused_not_opened(tmp_path: Path) -> None:
    home = tmp_path / "home"
    home_module.init_home(home)
    manifest = json.loads((home / "home.json").read_text(encoding="utf-8"))
    manifest["schema"] = 99
    (home / "home.json").write_text(json.dumps(manifest), encoding="utf-8")

    with pytest.raises(home_module.HomeError, match="schema 99"):
        home_module.read_manifest(home)
    assert any("schema 99" in problem for problem in home_module.problems(home))


def test_compose_paths_all_point_into_the_home(tmp_path: Path) -> None:
    home = (tmp_path / "home").resolve()
    home_module.init_home(home)
    env = home_module.compose_environment(home)

    for name in (
        "MYTUTOROS_ENV_FILE",
        "MYTUTOROS_POSTGRES_DATA",
        "MYTUTOROS_REDIS_DATA",
        "MYTUTOROS_MINIO_DATA",
        "MYTUTOROS_API_KEY_FILE",
        "MYTUTOROS_AGENT_KEY_FILE",
    ):
        assert env[name].startswith(home.as_posix()), name
    assert env["MYTUTOROS_POSTGRES_INIT"].endswith("deploy/selfhost/postgres-init")
    assert "POSTGRES_PASSWORD" not in env


def test_a_passphrase_locked_home_is_recognized_not_called_broken(tmp_path: Path) -> None:
    home = (tmp_path / "home").resolve()
    home_module.init_home(home)
    manifest = json.loads((home / "home.json").read_text(encoding="utf-8"))
    manifest["secrets"] = "passphrase"
    (home / "home.json").write_text(json.dumps(manifest), encoding="utf-8")
    for relative in ("config/.env", "secrets/api_jwt_private_key.pem", "secrets/agent_jwt_private_key.pem"):
        file = home / relative
        file.rename(file.with_name(f"{file.name}.vault"))

    assert home_module.is_locked(home) is True
    assert home_module.problems(home) == []
