"""Audit log for resource access and admin actions in the multi-user layer."""

from __future__ import annotations

from datetime import datetime, timezone
import json
import logging
from typing import Any

logger = logging.getLogger(__name__)

from . import paths
from .context import get_current_user

# Keep the legacy module-level hook for callers and tests that redirect the
# audit root directly; path resolution remains dynamic per call.
SYSTEM_ROOT = paths.SYSTEM_ROOT
_DEFAULT_SYSTEM_ROOT = SYSTEM_ROOT


def _audit_file():
    # Resolved per call so monkey-patched SYSTEM_ROOT (e.g. in tests) takes
    # effect without a module reload.
    root = SYSTEM_ROOT if SYSTEM_ROOT != _DEFAULT_SYSTEM_ROOT else paths.SYSTEM_ROOT
    return root / "audit" / "usage.jsonl"


_AUDIT_MAX_BYTES = 10 * 1024 * 1024
_AUDIT_BACKUP_COUNT = 5


def _maybe_rotate(path) -> None:
    """Simple size-based rotation (oldest backup dropped)."""
    try:
        if path.exists() and path.stat().st_size >= _AUDIT_MAX_BYTES:
            for i in range(_AUDIT_BACKUP_COUNT - 1, 0, -1):
                src = path.with_suffix(f".jsonl.{i}")
                dst = path.with_suffix(f".jsonl.{i + 1}")
                if src.exists():
                    src.rename(dst)
            path.rename(path.with_suffix(".jsonl.1"))
    except OSError:
        logger.exception("Audit log rotation failed for %s", path)


def _write(payload: dict[str, Any]) -> None:
    try:
        paths.ensure_system_dirs()
        audit_path = _audit_file()
        _maybe_rotate(audit_path)
        with audit_path.open("a", encoding="utf-8") as handle:
            handle.write(json.dumps(payload, ensure_ascii=False) + "\n")
    except Exception:
        # Auditing must never break a request, but a silent drop hides a
        # losing audit trail — log loudly. No metric counter exists yet
        # (no prometheus_client dep); the exception log is the signal.
        logger.exception("Failed to write audit entry")


def log_usage(
    resource_type: str,
    resource_id: str,
    action: str,
    extra: dict[str, Any] | None = None,
) -> None:
    """Record an ordinary user's access to an admin-curated resource.

    Admin self-access is intentionally not recorded here (admins constantly
    interact with their own workspace; logging every read would dilute the
    signal). Use :func:`log_admin_action` for admin-side write events.
    """
    user = get_current_user()
    if user.is_admin:
        return
    payload: dict[str, Any] = {
        "time": datetime.now(timezone.utc).isoformat(),
        "user_id": user.id,
        "username": user.username,
        "resource_type": resource_type,
        "resource_id": resource_id,
        "action": action,
    }
    if extra:
        payload["extra"] = extra
    _write(payload)


def log_admin_action(
    action: str,
    target_user_id: str | None = None,
    summary: dict[str, Any] | None = None,
) -> None:
    """Record an admin-side write (grant change, user CRUD, etc.).

    The current user (the actor) is captured automatically; ``target_user_id``
    identifies which user the action affects (if any). ``summary`` may carry a
    short, non-secret payload describing what changed.
    """
    user = get_current_user()
    payload: dict[str, Any] = {
        "time": datetime.now(timezone.utc).isoformat(),
        "actor_id": user.id,
        "actor_username": user.username,
        "actor_role": user.role,
        "action": action,
    }
    if target_user_id:
        payload["target_user_id"] = target_user_id
    if summary:
        payload["summary"] = summary
    _write(payload)


def log_guardian_action(
    action: str,
    guardian_user_id: str,
    learner_user_id: str,
    summary: dict[str, Any] | None = None,
) -> None:
    """Record an action performed through an explicit guardian relationship."""
    user = get_current_user()
    payload: dict[str, Any] = {
        "time": datetime.now(timezone.utc).isoformat(),
        "actor_id": user.id,
        "actor_username": user.username,
        "actor_role": user.role,
        "action": action,
        "guardian_user_id": guardian_user_id,
        "learner_user_id": learner_user_id,
    }
    if summary:
        payload["summary"] = summary
    _write(payload)
