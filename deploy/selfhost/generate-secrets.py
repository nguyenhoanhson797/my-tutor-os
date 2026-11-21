#!/usr/bin/env python3
"""Create the self-host local secrets and .env once.

Generates two RSA keys (API user tokens, Agent service tokens), a BYOK sealing
secret, an Agent job secret, and the public-key JSON each service needs. Existing
files are never overwritten, so an operator can rotate deliberately.

Nothing generated is printed. The only output is file names and the count.

Usage: python deploy/selfhost/generate-secrets.py
"""

from __future__ import annotations

import base64
import json
import os
import secrets
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent
SECRETS = ROOT / "secrets"
ENV_FILE = ROOT / ".env"


def run(*args: str) -> bytes:
    try:
        return subprocess.run(args, check=True, capture_output=True).stdout
    except FileNotFoundError:
        raise SystemExit("openssl is required but was not found on PATH") from None


def ensure_private_key(path: Path) -> None:
    if path.exists():
        return
    run("openssl", "genpkey", "-algorithm", "RSA", "-pkeyopt", "rsa_keygen_bits:2048", "-out", str(path))


def public_pem(private: Path) -> str:
    return run("openssl", "pkey", "-in", str(private), "-pubout").decode("ascii")


def main() -> int:
    SECRETS.mkdir(parents=True, exist_ok=True)
    api_key = SECRETS / "api_jwt_private_key.pem"
    agent_key = SECRETS / "agent_jwt_private_key.pem"
    ensure_private_key(api_key)
    ensure_private_key(agent_key)

    if ENV_FILE.exists():
        print(f"kept existing {ENV_FILE.name}; keys present: {api_key.name}, {agent_key.name}")
        return 0

    agent_public = {"agent-1": public_pem(agent_key)}
    # Compose env_file values are single lines; JSON escapes the PEM newlines.
    agent_public_json = json.dumps(agent_public, separators=(",", ":"))

    values = {
        "POSTGRES_PASSWORD": secrets.token_hex(24),
        "MINIO_ROOT_PASSWORD": secrets.token_hex(24),
        "BYOK_ENCRYPTION_KEY": secrets.token_hex(32),
        "AGENT_JOB_SECRET_KEY": base64.urlsafe_b64encode(os.urandom(32)).decode("ascii").rstrip("="),
        "AGENT_PUBLIC_KEYS": agent_public_json,
        # BE -> Agent service tokens are not used by this profile; an empty map trusts none.
        "BE_SERVICE_PUBLIC_KEYS": "{}",
    }
    ENV_FILE.write_text("".join(f"{key}={value}\n" for key, value in values.items()), encoding="utf-8")
    try:
        ENV_FILE.chmod(0o600)
        api_key.chmod(0o600)
        agent_key.chmod(0o600)
    except OSError:
        pass
    print(f"created {ENV_FILE.name} and 2 key files under {SECRETS.name}/")
    return 0


if __name__ == "__main__":
    sys.exit(main())
