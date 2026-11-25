"""Create the desktop database on first start. The product's Alembic migrations create its tables.

The admin URL (with the generated password) arrives in the MTOS_ADMIN_DATABASE_URL environment
variable, never in argv, so it cannot appear in a process listing or a log line.
"""

import os
import re
import sys

DATABASE_NAME = "mytutoros_desktop"
PRODUCT_DATABASE = "my_tutor_os"

# Exit code for "try again": the server is busy or still starting (EX_TEMPFAIL). The desktop retries.
EXIT_RETRYABLE = 75

# SQLSTATEs that mean "not now": starting up (57P03), too many connections (53300), out of memory (53200,
# 53100, 53400), shutting down (57P01 is not retried: the desktop restarts the server itself).
RETRYABLE_SQLSTATES = {"57P03", "53300", "53200", "53100", "53400"}

# Connection-level messages, as a label that is safe to log (the raw message is never printed).
RETRYABLE_MESSAGES = (
    ("socket busy (WSAEWOULDBLOCK)", re.compile(r"non-blocking socket|WSAEWOULDBLOCK|10035", re.I)),
    ("could not start a server process", re.compile(r"could not fork|CreateProcess", re.I)),
    ("connection refused", re.compile(r"refused|ECONNREFUSED|10061", re.I)),
    ("resource temporarily unavailable", re.compile(r"EAGAIN|temporarily unavailable", re.I)),
    ("server is starting up", re.compile(r"starting up|not yet accepting", re.I)),
    ("connection timed out", re.compile(r"timeout expired|timed out", re.I)),
    ("connection closed by the server", re.compile(r"closed the connection|connection.*(reset|lost)", re.I)),
)


def classify(error):
    """Return (retryable, label). The label never contains the driver's message, which can echo the URL."""
    state = getattr(error, "sqlstate", None)
    if state in RETRYABLE_SQLSTATES:
        return True, f"server busy (SQLSTATE {state})"
    text = str(error)
    for label, pattern in RETRYABLE_MESSAGES:
        if pattern.search(text):
            return True, label
    if state:
        return False, f"database refused (SQLSTATE {state})"
    return False, f"{type(error).__name__}"


def ensure(admin_url, name=DATABASE_NAME):
    """Create `name` if it is missing. Returns True when it was created. Never touches the product database."""
    if name != DATABASE_NAME or name == PRODUCT_DATABASE:
        raise ValueError("the desktop only creates its own database")
    import psycopg
    from psycopg import sql

    with psycopg.connect(admin_url, autocommit=True, connect_timeout=15) as connection:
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
    except Exception as error:  # noqa: BLE001 - the driver message can echo the URL; report only a label
        retryable, label = classify(error)
        print(f"{'retryable' if retryable else 'failed'}: {label}", file=sys.stderr)
        return EXIT_RETRYABLE if retryable else 1
    print("created" if created else "present")
    return 0


if __name__ == "__main__":
    sys.exit(main())
