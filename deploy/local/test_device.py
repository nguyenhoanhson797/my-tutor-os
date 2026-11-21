"""The device home: one folder with a SQLite file, a folder store and generated secrets.

Run with the API virtualenv (it has cryptography and python-dotenv):
  mytutoros-api/.venv/Scripts/python.exe -m pytest deploy/local/test_device.py
"""

from __future__ import annotations

import importlib.util
from pathlib import Path

from cryptography.hazmat.primitives import serialization
from cryptography.hazmat.primitives.asymmetric import rsa

MODULE_PATH = Path(__file__).resolve().parent / "device.py"
_spec = importlib.util.spec_from_file_location("mytutoros_local_device", MODULE_PATH)
assert _spec and _spec.loader
device = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(device)


def _env_values(path: Path) -> dict[str, str]:
    values = {}
    for line in path.read_text(encoding="utf-8").splitlines():
        if not line or line.startswith("#"):
            continue
        name, _, value = line.partition("=")
        values[name] = value
    return values


def test_init_creates_a_device_home_and_is_idempotent(tmp_path: Path) -> None:
    home = tmp_path / "home"
    manifest = device.init_home(home, port=8021)

    assert manifest["schema"] == 1
    assert manifest["kind"] == "mytutoros-device-home"
    assert manifest["profile"] == "device"
    for relative in device.LAYOUT:
        assert (home / relative).is_dir(), relative

    values = _env_values(home / "config" / ".env")
    assert values["DATA_HOME"] == "device"
    assert values["REDIS_URL"] == "memory://"
    assert values["ENVIRONMENT"] == "development"
    assert values["DATABASE_URL"].startswith("sqlite:///")
    assert values["DATABASE_URL"].endswith("data/mytutoros.db")
    assert values["FRONTEND_ORIGINS"] == '["http://127.0.0.1:8021"]'
    assert values["BYOK_ENCRYPTION_KEY"]

    key_file = home / "secrets" / "jwt-private-key.pem"
    key = serialization.load_pem_private_key(key_file.read_bytes(), password=None)
    assert isinstance(key, rsa.RSAPrivateKey) and key.key_size >= 2048

    before_env = (home / "config" / ".env").read_bytes()
    before_key = key_file.read_bytes()
    device.init_home(home, port=9999)  # a second init keeps the existing settings and secret
    assert (home / "config" / ".env").read_bytes() == before_env
    assert key_file.read_bytes() == before_key


def test_load_env_is_authoritative_and_status_reports_the_database(tmp_path: Path) -> None:
    home = tmp_path / "home"
    device.init_home(home, port=8021)
    values = device.load_env(home)
    assert values["DATA_HOME"] == "device"
    assert values["DEVICE_ROOT"] == str(home.resolve())

    report = device.status(home)
    assert report["profile"] == "device"
    assert report["database"]["path"].endswith("mytutoros.db")
    assert report["database"]["exists"] is False
    assert report["objects"] is True


def test_a_missing_home_is_refused(tmp_path: Path) -> None:
    try:
        device.read_manifest(tmp_path / "nothing")
    except device.HomeError as exc:
        assert "run `init` first" in str(exc)
    else:  # pragma: no cover - the refusal is the contract
        raise AssertionError("a missing manifest must be refused")
