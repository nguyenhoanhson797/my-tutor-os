"""Canonical cross-process advisory file lock.

Consolidates the fcntl/msvcrt lock previously duplicated in
``book.storage`` and ``co_writer.storage``. Used for read-modify-write
sequences on JSON stores and for startup data migrations, where two
server workers must not race the same migration.

The lock is re-entrant per process via a module-level ``RLock`` (single
process invariant documented in ``book.storage``) and exclusive across
processes via a lock byte on a dedicated lock file (``msvcrt.locking``
on Windows, ``fcntl.flock`` elsewhere).
"""

from __future__ import annotations

from collections.abc import Iterator
from contextlib import contextmanager
import logging
import os
from pathlib import Path
import sys
import threading

logger = logging.getLogger(__name__)

_INPROCESS_LOCK = threading.RLock()


@contextmanager
def cross_process_lock(lock_path: Path | str) -> Iterator[None]:
    """Hold an exclusive advisory lock on *lock_path* for the ``with`` body.

    Creates parent directories and the lock file as needed. Blocks until
    the lock is available; raises ``OSError`` propagation on failure.
    """
    path = Path(lock_path)
    path.parent.mkdir(parents=True, exist_ok=True)
    with _INPROCESS_LOCK:
        with path.open("a+b") as handle:
            handle.seek(0, os.SEEK_END)
            if handle.tell() == 0:
                handle.write(b"0")
                handle.flush()
            handle.seek(0)
            if sys.platform == "win32":
                import msvcrt

                msvcrt.locking(handle.fileno(), msvcrt.LK_LOCK, 1)
                try:
                    yield
                finally:
                    handle.seek(0)
                    msvcrt.locking(handle.fileno(), msvcrt.LK_UNLCK, 1)
            else:
                import fcntl

                fcntl.flock(handle.fileno(), fcntl.LOCK_EX)
                try:
                    yield
                finally:
                    fcntl.flock(handle.fileno(), fcntl.LOCK_UN)
