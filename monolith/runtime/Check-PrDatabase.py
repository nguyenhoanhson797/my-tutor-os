#!/usr/bin/env python3
"""Throwaway PostgreSQL database for `check-pr.ps1 -Db`. Never touches the owner's databases.

    python Check-PrDatabase.py --env-file platform.env -- <command> [args ...]

PLATFORM_TEST_DATABASE_URL is read from the env file and never printed. A new database named
mtos_pr_test_<random> is created on the same server (the name must contain "test": the migration
tests refuse any database whose name does not), the command runs with
PLATFORM_TEST_DATABASE_URL, PLATFORM_DATABASE_URL and TEST_DATABASE_URL pointing at it, and the
database is dropped afterwards, even when the command fails. Only a local server is accepted.
Output is limited to database names and exit codes.

Exit codes: the command's own code; 2 when the database could not be created or the
environment is unusable (the command did not run); 1 when the command passed but the
database could not be dropped (drop it by hand).
"""

from __future__ import annotations

import os
import re
import secrets
import subprocess
import sys

from sqlalchemy import create_engine, text
from sqlalchemy.engine import make_url

PREFIX = "mtos_pr_test_"
NAME_PATTERN = re.compile(r"^mtos_pr_test_[0-9a-f]{12}$")
LOCAL_HOSTS = {"127.0.0.1", "localhost"}
VARIABLES = ("PLATFORM_TEST_DATABASE_URL", "PLATFORM_DATABASE_URL", "TEST_DATABASE_URL")


def usage(message: str) -> int:
    print(f"Check-PrDatabase: {message}")
    print("usage: Check-PrDatabase.py --env-file <platform.env> -- <command> [args ...]")
    return 2


def read_source_url(env_file: str) -> str | None:
    value = None
    with open(env_file, encoding="utf-8") as handle:
        for line in handle:
            match = re.match(r"^PLATFORM_TEST_DATABASE_URL=(.*)$", line.rstrip("\r\n"))
            if match:
                value = match.group(1)
    if value is None or value == "":
        return None
    # Same rule as Import-PlatformEnvironment.ps1: one matching pair of quotes is dotenv syntax.
    if len(value) >= 2 and value[0] == value[-1] and value[0] in "\"'":
        value = value[1:-1]
    return value


def safe_error(error: BaseException, hidden: list[str]) -> str:
    """First line of an error with every secret-bearing string masked."""
    text_value = f"{type(error).__name__}: {error}".strip().splitlines()
    message = text_value[0] if text_value else type(error).__name__
    for secret in hidden:
        if secret:
            message = message.replace(secret, "***")
    return message


def admin_engine(source):
    return create_engine(source.set(database="postgres"), isolation_level="AUTOCOMMIT")


def create_database(source, name: str) -> None:
    engine = admin_engine(source)
    try:
        with engine.connect() as connection:
            connection.execute(text(f'CREATE DATABASE "{name}"'))
    finally:
        engine.dispose()


def drop_database(source, name: str) -> None:
    if not NAME_PATTERN.match(name):
        raise ValueError("refusing to drop a database this helper did not create")
    engine = admin_engine(source)
    try:
        with engine.connect() as connection:
            connection.execute(text(f'DROP DATABASE IF EXISTS "{name}" WITH (FORCE)'))
    finally:
        engine.dispose()


def main(argv: list[str]) -> int:
    if "--" not in argv:
        return usage("the command must follow --")
    split = argv.index("--")
    options, command = argv[:split], argv[split + 1 :]
    if len(options) != 2 or options[0] != "--env-file":
        return usage("expected exactly --env-file <path> before --")
    if not command:
        return usage("no command after --")
    env_file = options[1]
    if not os.path.isfile(env_file):
        return usage("the env file does not exist")

    raw = read_source_url(env_file)
    if raw is None:
        print("PLATFORM_TEST_DATABASE_URL is not set in platform.env; no PostgreSQL tests run.")
        return 2
    try:
        source = make_url(raw)
    except Exception as error:  # noqa: BLE001 - the message is redacted below
        print(f"PLATFORM_TEST_DATABASE_URL could not be parsed ({type(error).__name__}).")
        return 2
    hidden = [raw, str(source.password or "")]
    if source.host not in LOCAL_HOSTS:
        print("refusing: PLATFORM_TEST_DATABASE_URL does not point at a local server.")
        return 2

    name = PREFIX + secrets.token_hex(6)
    try:
        create_database(source, name)
    except Exception as error:  # noqa: BLE001
        print(f"could not create a throwaway database: {safe_error(error, hidden)}")
        print("Is the local PostgreSQL (Compose service postgres) up, and does its role have CREATEDB?")
        return 2
    print(f"created {name}", flush=True)

    throwaway = source.set(database=name).render_as_string(hide_password=False)
    env = dict(os.environ)
    for variable in VARIABLES:
        env[variable] = throwaway

    code = 2
    try:
        code = subprocess.run(command, env=env, check=False).returncode
    except OSError as error:
        print(f"the command could not start: {safe_error(error, hidden)}")
    finally:
        try:
            drop_database(source, name)
            print(f"dropped {name}", flush=True)
        except Exception as error:  # noqa: BLE001
            print(f"could NOT drop {name}: {safe_error(error, hidden)}; drop it by hand")
            if code == 0:
                code = 1
    return code


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
