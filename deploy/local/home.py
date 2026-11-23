#!/usr/bin/env python3
"""A device data home for a local MyTutorOS instance.

Everything a local instance persists lives under one folder, so copying or backing it
up moves the instance:

    <home>/
      home.json           # schema version and profile
      config/.env         # generated passwords and keys (never printed)
      secrets/*.pem       # API and Agent signing keys
      data/postgres/      # product and Agent databases
      data/redis/         # rate limits, leases, streams
      data/minio/         # course assets
      logs/               # launcher logs (reserved)
      backups/            # backups (reserved)
      exports/            # account and package exports (reserved)

The services themselves are unchanged: this launches the same compose profile the
self-host deployment uses, with every mutable path pointed into the home. The folder
is the unit of backup and migration; there is no second backend.

Usage:
  python deploy/local/home.py init  --home <folder>
  python deploy/local/home.py status --home <folder>
  python deploy/local/home.py up    --home <folder>
  python deploy/local/home.py down  --home <folder>

The default home is $MYTUTOROS_HOME or ~/.mytutoros.
"""

from __future__ import annotations

import argparse
import json
import os
import shutil
import subprocess
import sys
import time
import urllib.request
from datetime import UTC, datetime
from pathlib import Path

SCHEMA = 1
KIND = "mytutoros-home"
PROFILE = "local"
PROJECT_NAME = "mytutoros-local"

HUB = Path(__file__).resolve().parents[2]
COMPOSE_FILE = HUB / "deploy" / "selfhost" / "compose.yaml"
POSTGRES_INIT = HUB / "deploy" / "selfhost" / "postgres-init"
GENERATOR = HUB / "deploy" / "selfhost" / "generate-secrets.py"

READY_URLS = (
    "http://127.0.0.1:8011/api/v1/health",
    "http://127.0.0.1:8002/agent/health",
    "http://127.0.0.1:3010/signin",
)
_OPENER = urllib.request.build_opener(urllib.request.ProxyHandler({}))

LAYOUT = (
    "config",
    "secrets",
    "data/postgres",
    "data/redis",
    "data/minio",
    "logs",
    "backups",
    "exports",
)


class HomeError(RuntimeError):
    """The folder is not a usable data home."""


def default_home() -> Path:
    configured = os.environ.get("MYTUTOROS_HOME", "").strip()
    return Path(configured) if configured else Path.home() / ".mytutoros"


def manifest_path(home: Path) -> Path:
    return home / "home.json"


def read_manifest(home: Path) -> dict:
    path = manifest_path(home)
    if not path.is_file():
        raise HomeError(f"{home} is not a data home (missing {path.name}); run `init` first")
    try:
        manifest = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, ValueError) as exc:
        raise HomeError(f"{path} is not valid JSON: {exc}") from None
    if not isinstance(manifest, dict) or manifest.get("kind") != KIND:
        raise HomeError(f"{path} is not a MyTutorOS home manifest")
    schema = manifest.get("schema")
    if schema != SCHEMA:
        raise HomeError(f"{path} has schema {schema!r}; this build supports {SCHEMA}")
    return manifest


def _write_manifest(home: Path) -> dict:
    manifest = {
        "schema": SCHEMA,
        "kind": KIND,
        "profile": PROFILE,
        "created_at": datetime.now(UTC).isoformat(),
    }
    manifest_path(home).write_text(json.dumps(manifest, indent=2) + "\n", encoding="utf-8")
    return manifest


def init_home(home: Path) -> dict:
    """Create the layout once and keep every existing file. Returns the manifest."""
    home = home.resolve()
    for relative in LAYOUT:
        (home / relative).mkdir(parents=True, exist_ok=True)

    if manifest_path(home).exists():
        manifest = read_manifest(home)
    else:
        manifest = _write_manifest(home)

    subprocess.run(
        [
            sys.executable,
            str(GENERATOR),
            "--env-file",
            str(home / "config" / ".env"),
            "--secrets-dir",
            str(home / "secrets"),
        ],
        check=True,
    )
    return manifest


def is_locked(home: Path) -> bool:
    try:
        return read_manifest(home).get("secrets") == "passphrase"
    except HomeError:
        return False


def problems(home: Path) -> list[str]:
    home = home.resolve()
    found: list[str] = []
    if not home.is_dir():
        return [f"{home} does not exist"]
    try:
        manifest = read_manifest(home)
    except HomeError as exc:
        return [str(exc)]
    if manifest.get("secrets") == "passphrase":
        if not (home / "config" / ".env.vault").is_file():
            found.append("config/.env.vault is missing")
        for name in ("api_jwt_private_key.pem", "agent_jwt_private_key.pem"):
            if not (home / "secrets" / f"{name}.vault").is_file():
                found.append(f"secrets/{name}.vault is missing")
    else:
        if not (home / "config" / ".env").is_file():
            found.append("config/.env is missing")
        for name in ("api_jwt_private_key.pem", "agent_jwt_private_key.pem"):
            if not (home / "secrets" / name).is_file():
                found.append(f"secrets/{name} is missing")
    for relative in LAYOUT:
        if not (home / relative).is_dir():
            found.append(f"{relative}/ is missing")
    return found


def compose_environment(home: Path) -> dict[str, str]:
    """Point every compose path into the home. No value here is a secret."""
    home = home.resolve()
    return {
        "MYTUTOROS_ENV_FILE": (home / "config" / ".env").as_posix(),
        "MYTUTOROS_POSTGRES_DATA": (home / "data" / "postgres").as_posix(),
        "MYTUTOROS_REDIS_DATA": (home / "data" / "redis").as_posix(),
        "MYTUTOROS_MINIO_DATA": (home / "data" / "minio").as_posix(),
        "MYTUTOROS_POSTGRES_INIT": POSTGRES_INIT.as_posix(),
        "MYTUTOROS_API_KEY_FILE": (home / "secrets" / "api_jwt_private_key.pem").as_posix(),
        "MYTUTOROS_AGENT_KEY_FILE": (home / "secrets" / "agent_jwt_private_key.pem").as_posix(),
    }


def _http_ok(url: str) -> bool:
    try:
        with _OPENER.open(url, timeout=2) as response:
            return 200 <= response.status < 300
    except Exception:  # noqa: BLE001 - a starting service is not ready, not an error
        return False


def wait_ready(timeout: int = 300) -> bool:
    """The three entry points answer 200. The job worker has no HTTP surface to probe."""
    deadline = time.monotonic() + timeout
    while time.monotonic() < deadline:
        if all(_http_ok(url) for url in READY_URLS):
            return True
        time.sleep(2)
    return False


def compose(home: Path, args: list[str]) -> int:
    docker = shutil.which("docker")
    if docker is None:
        print("docker is required for the local runtime but was not found on PATH", file=sys.stderr)
        return 1
    env = os.environ.copy()
    env.update(compose_environment(home))
    command = [
        docker,
        "compose",
        "-f",
        str(COMPOSE_FILE),
        "--project-name",
        PROJECT_NAME,
        "--env-file",
        str(home.resolve() / "config" / ".env"),
        *args,
    ]
    return subprocess.run(command, env=env).returncode


def _summary(home: Path) -> dict:
    home = home.resolve()
    sizes = {}
    for name in ("postgres", "redis", "minio"):
        root = home / "data" / name
        sizes[name] = sum(path.stat().st_size for path in root.rglob("*") if path.is_file())
    return {
        "home": str(home),
        "manifest": read_manifest(home),
        "problems": problems(home),
        "locked": is_locked(home),
        "data_bytes": sizes,
        "config": str(home / "config" / ".env"),
        "secrets": str(home / "secrets"),
    }


def _parse_args(argv: list[str] | None) -> argparse.Namespace:
    parser = argparse.ArgumentParser(description="Create and run a local MyTutorOS data home.")
    parser.add_argument("command", choices=("init", "status", "up", "down", "ps", "logs"))
    parser.add_argument("--home", type=Path, default=default_home(), help="data-home folder (default: %(default)s)")
    parser.add_argument("--tail", type=int, default=200, help="lines for `logs` (default: %(default)s)")
    return parser.parse_args(argv)


def main(argv: list[str] | None = None) -> int:
    args = _parse_args(argv)
    home = args.home.resolve()

    if args.command == "init":
        manifest = init_home(home)
        print(json.dumps({"home": str(home), "schema": manifest["schema"], "profile": manifest["profile"]}))
        return 0

    if args.command == "status":
        if not home.is_dir():
            print(f"{home} does not exist", file=sys.stderr)
            return 1
        summary = _summary(home)
        print(json.dumps(summary, indent=2))
        return 1 if summary["problems"] else 0

    missing = problems(home)
    if missing:
        for problem in missing:
            print(problem, file=sys.stderr)
        print("run `init` first or point --home at the right folder", file=sys.stderr)
        return 1
    if is_locked(home):
        print("this home is passphrase-locked by the desktop app; open it there to start or stop services", file=sys.stderr)
        return 1

    if args.command == "up":
        code = compose(home, ["up", "-d", "--build"])
        if code != 0:
            return code
        # `compose --wait` refuses a service without a healthcheck; the job worker has none.
        if not wait_ready(timeout=300):
            print("the stack did not become ready within 300 s; run `logs` for details", file=sys.stderr)
            return 1
        print("web    http://127.0.0.1:3010")
        print("api    http://127.0.0.1:8011")
        print("agent  http://127.0.0.1:8002")
        print(f"home   {home}")
        return 0

    if args.command == "down":
        return compose(home, ["down"])

    if args.command == "ps":
        return compose(home, ["ps"])

    return compose(home, ["logs", "--tail", str(args.tail)])


if __name__ == "__main__":
    sys.exit(main())
