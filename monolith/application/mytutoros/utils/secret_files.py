"""Helpers for writing files that hold secrets."""

from __future__ import annotations

import contextlib
import os
from pathlib import Path
import sys

from mytutoros.utils.windows_acl import harden_owner_only

SECRET_FILE_MODE = 0o600
SECRET_DIR_MODE = 0o700


def ensure_private_directory(path: Path, *, strict: bool = False) -> Path:
    """Create *path* and keep it accessible only to its owner when possible.

    On Windows the POSIX mode is a no-op, so the directory's DACL is replaced
    with a protected owner-only ACE. ``strict`` decides what a failure means:
    secret writers pass ``True`` and refuse to continue, while callers that
    only keep non-secret state (logs) tolerate filesystems without ACLs.
    """
    path.mkdir(parents=True, exist_ok=True, mode=SECRET_DIR_MODE)
    with contextlib.suppress(OSError):
        path.chmod(SECRET_DIR_MODE)
    if sys.platform == "win32":
        try:
            harden_owner_only(path, directory=True)
        except OSError:
            if strict:
                raise
    return path


def ensure_private_file(path: Path) -> Path:
    """Tighten an existing file to owner-only access when the OS supports it."""
    with contextlib.suppress(OSError):
        path.chmod(SECRET_FILE_MODE)
    if sys.platform == "win32":
        with contextlib.suppress(OSError):
            harden_owner_only(path, directory=False)
    return path


def harden_new_secret_file(path: Path) -> None:
    """Apply owner-only access to a just-created file before secrets go in.

    POSIX creation modes already did this at ``os.open`` time; on Windows the
    file is created with the inherited ACL, so this call must happen before the
    first secret byte is written and must fail closed.
    """
    if sys.platform == "win32":
        harden_owner_only(path, directory=False)


def write_secret_text(path: Path, text: str) -> None:
    """Write *text* to *path*, readable only by the owner.

    The mode is applied at creation rather than by a later ``chmod``, which
    would leave the contents world-readable in between. On Windows the
    directory and the file get protected owner-only DACLs before the text is
    written (audit #69).
    """
    ensure_private_directory(path.parent, strict=True)

    # O_CREAT does not apply the mode to an existing file, so a leftover from an
    # interrupted run must be replaced rather than truncated.
    with contextlib.suppress(FileNotFoundError):
        path.unlink()

    fd = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_EXCL, SECRET_FILE_MODE)
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as handle:
            harden_new_secret_file(path)
            handle.write(text)
    except BaseException:
        with contextlib.suppress(OSError):
            path.unlink()
        raise
