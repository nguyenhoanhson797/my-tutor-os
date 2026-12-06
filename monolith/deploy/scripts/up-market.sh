#!/usr/bin/env bash
# Bring the API-only cloud stack up in the order deploy.sh uses: stop the
# writer, migrate, seed the one-time authorities, then start and wait for health.
#
# Usage: deploy/scripts/up-market.sh
# Run as root or a user in the docker group. Expects deploy/.env and the app
# image shipped to the host (compose.market.yaml uses pull_policy: never).
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/.."
DC=(docker compose -f compose.market.yaml --env-file .env)

echo "== stop the api writer =="
"${DC[@]}" stop api || true

echo "== data services =="
"${DC[@]}" up -d --wait --wait-timeout 300 postgres redis

echo "== migrate =="
"${DC[@]}" run --rm --no-deps --entrypoint alembic api -c alembic.ini upgrade head

echo "== one-time authorities (exclusive create, never overwritten) =="
"${DC[@]}" run --rm --no-deps --entrypoint python api -c "
import os
from pathlib import Path
for name, raw in [
    ('deletion ledger', os.environ['PLATFORM_DELETION_LEDGER_PATH']),
    ('staged-object registry', os.environ['PLATFORM_STAGED_OBJECTS_PATH']),
]:
    path = Path(raw)
    if path.exists():
        print(name + ': present')
        continue
    path.parent.mkdir(parents=True, exist_ok=True)
    with path.open('x', encoding='utf-8') as stream:
        stream.flush()
        os.fsync(stream.fileno())
    print(name + ': created')
"

echo "== up =="
"${DC[@]}" up -d --wait --wait-timeout 600

echo "== watchdog units (installs, enables no timer) =="
WATCHDOG_INSTALL=()
if [ "$(id -u)" -ne 0 ]; then
	WATCHDOG_INSTALL=(sudo -n)
fi
if ! ${WATCHDOG_INSTALL[@]+"${WATCHDOG_INSTALL[@]}"} scripts/install-watchdog.sh; then
	echo "WARNING: install-watchdog.sh failed; the stack is up. Run it by hand as root (runbook 8.4)."
fi

echo "== ps =="
"${DC[@]}" ps
