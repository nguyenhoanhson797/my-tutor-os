"""Print the revision recorded in ``alembic_version`` for the desktop database.

The desktop runs ``alembic upgrade head`` on every start unless it can prove the schema is already
at the revision it ships. This module is that proof: it prints the stored revision on stdout and
exits 0, exits 3 when the schema has never been migrated, and exits 2 when the database cannot be
reached. It opens no pool and writes nothing.
"""

from __future__ import annotations

import os
import sys


def main() -> int:
    url = (os.environ.get("MTOS_SCHEMA_CHECK_URL") or "").strip()
    if not url:
        return 2
    try:
        import psycopg
    except Exception:  # pragma: no cover - the bundled runtime always has psycopg
        return 2
    try:
        with psycopg.connect(url, connect_timeout=10) as connection:
            row = connection.execute("select version_num from alembic_version limit 1").fetchone()
    except psycopg.errors.UndefinedTable:
        return 3
    except psycopg.Error:
        return 2
    if row and row[0]:
        sys.stdout.write(str(row[0]))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
