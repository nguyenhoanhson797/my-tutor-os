"""Create the desktop database on first start. The product's Alembic migrations create its tables.

The admin URL (with the generated password) arrives in the MTOS_ADMIN_DATABASE_URL environment
variable, never in argv, so it cannot appear in a process listing or a log line.
"""

import os
import sys

DATABASE_NAME = "mytutoros_desktop"
PRODUCT_DATABASE = "my_tutor_os"


def ensure(admin_url, name=DATABASE_NAME):
    """Create `name` if it is missing. Returns True when it was created. Never touches the product database."""
    if name != DATABASE_NAME or name == PRODUCT_DATABASE:
        raise ValueError("the desktop only creates its own database")
    import psycopg
    from psycopg import sql

    with psycopg.connect(admin_url, autocommit=True) as connection:
        found = connection.execute("SELECT 1 FROM pg_database WHERE datname = %s", (name,)).fetchone()
        if found:
            return False
        connection.execute(sql.SQL("CREATE DATABASE {}").format(sql.Identifier(name)))
        return True


def main():
    url = os.environ.get("MTOS_ADMIN_DATABASE_URL", "")
    if not url:
        print("MTOS_ADMIN_DATABASE_URL is not set", file=sys.stderr)
        return 2
    try:
        created = ensure(url)
    except Exception:  # noqa: BLE001 - the driver message can echo the URL; report only the fact
        print("the desktop database could not be reached or created", file=sys.stderr)
        return 1
    print("created" if created else "present")
    return 0


if __name__ == "__main__":
    sys.exit(main())
