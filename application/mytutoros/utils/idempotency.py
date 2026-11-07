"""Best-effort idempotency guard keyed on the ``Idempotency-Key`` header.

Dedupe window is 24h, scoped per (route, key). Storage is a tiny SQLite
file under ``data/`` (override with ``IDEMPOTENCY_DB``). ``check()`` returns
the stored response fragment when a live entry exists; ``remember()``
records the (route, key) pair. This module is intentionally small: callers
wire it into the highest-value mutating routes only.
"""

from __future__ import annotations

import logging
from pathlib import Path
import sqlite3
import time
from typing import Any

logger = logging.getLogger(__name__)

TTL_SECONDS = 24 * 60 * 60

_SCHEMA = """
CREATE TABLE IF NOT EXISTS idempotency_keys (
    route TEXT NOT NULL,
    key TEXT NOT NULL,
    created_at REAL NOT NULL,
    status INTEGER NOT NULL DEFAULT 200,
    PRIMARY KEY (route, key)
)
"""


def _db_path() -> Path:
    from mytutoros.services.config import PROJECT_ROOT

    return Path(PROJECT_ROOT) / "data" / "idempotency.sqlite3"


class IdempotencyStore:
    """SQLite-backed 24h dedupe store (safe across threads per-process)."""

    def __init__(self, db_path: Path | None = None) -> None:
        self._db_path = db_path or _db_path()
        self._db_path.parent.mkdir(parents=True, exist_ok=True)
        self._conn = sqlite3.connect(str(self._db_path), check_same_thread=False)
        self._conn.execute(_SCHEMA)
        self._conn.commit()

    def _purge(self) -> None:
        self._conn.execute(
            "DELETE FROM idempotency_keys WHERE created_at < ?", (time.time() - TTL_SECONDS,)
        )
        self._conn.commit()

    def check(self, route: str, key: str) -> dict[str, Any] | None:
        """Return a live entry for (route, key), or ``None``."""
        self._purge()
        row = self._conn.execute(
            "SELECT status, created_at FROM idempotency_keys WHERE route = ? AND key = ?",
            (route, key),
        ).fetchone()
        if row is None:
            return None
        return {"status": row[0], "stored_at": row[1]}

    def remember(self, route: str, key: str, status: int = 200) -> None:
        """Record (route, key); existing live entries are kept."""
        self._conn.execute(
            "INSERT OR REPLACE INTO idempotency_keys (route, key, created_at, status)"
            " VALUES (?, ?, ?, ?)",
            (route, key, time.time(), status),
        )
        self._conn.commit()


_STORE: IdempotencyStore | None = None


def get_store() -> IdempotencyStore:
    global _STORE
    if _STORE is None:
        _STORE = IdempotencyStore()
    return _STORE


def header_key(request_headers: Any) -> str | None:
    """Extract a non-empty ``Idempotency-Key`` from a headers mapping."""
    key = request_headers.get("idempotency-key")
    if not key:
        key = request_headers.get("Idempotency-Key")
    return str(key).strip() or None


__all__ = ["IdempotencyStore", "get_store", "header_key", "TTL_SECONDS"]
