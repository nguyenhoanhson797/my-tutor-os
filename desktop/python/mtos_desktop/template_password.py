"""Set the desktop superuser password on a freshly seeded template cluster (item 475).

The bundled template cluster ships loopback trust auth and a build-time password nobody uses:
the first start copies it, starts PostgreSQL, then runs this helper over the trust connection
to set this home's generated password. The desktop then tightens pg_hba.conf back to
scram-sha-256 and reloads before any pooled connection exists.

The URL (passwordless, trust), the role name and the new password arrive in environment
variables, never in argv, so none of them can appear in a process listing. Failures print
only the safe label from mtos_desktop.database.classify, never the driver message.

Exit codes mirror mtos_desktop.database: 0 set, 75 retryable (server busy), 1 refused, 2 bad env.
"""

import os
import re
import sys

from mtos_desktop.database import EXIT_RETRYABLE, classify

ROLE_PATTERN = re.compile(r"^[A-Za-z_][A-Za-z0-9_]*$")


def set_password(url, role, password):
    """Set `role`'s password over the (trust) admin connection. Role is validated before connecting."""
    if not ROLE_PATTERN.match(role or ""):
        raise ValueError("invalid role name")
    import psycopg
    from psycopg import sql

    with psycopg.connect(url, autocommit=True, connect_timeout=15) as connection:
        # Client-side literal, never a server parameter: PostgreSQL rejects $n in the
        # ALTER ROLE ... PASSWORD utility statement ("syntax error at or near $1" on a
        # real server — the packaged item 475 measurement proved this; the mocked unit
        # tests alone could not). sql.Literal is rendered into the query text by
        # psycopg, with quoting/escaping handled by the driver.
        connection.execute(
            sql.SQL("ALTER ROLE {} PASSWORD {}").format(
                sql.Identifier(role), sql.Literal(password)
            )
        )


def main():
    url = os.environ.get("MTOS_ADOPT_DATABASE_URL", "")
    role = os.environ.get("MTOS_ADOPT_ROLE", "")
    password = os.environ.get("MTOS_ADOPT_PASSWORD", "")
    if not url or not role or not password:
        print("adoption environment is not set", file=sys.stderr)
        return 2
    try:
        set_password(url, role, password)
    except ValueError:
        print("failed: invalid role name", file=sys.stderr)
        return 1
    except Exception as error:  # noqa: BLE001 - the driver message can echo the URL; report only a label
        retryable, label = classify(error)
        print(f"{'retryable' if retryable else 'failed'}: {label}", file=sys.stderr)
        return EXIT_RETRYABLE if retryable else 1
    print("password set")
    return 0


if __name__ == "__main__":
    sys.exit(main())
