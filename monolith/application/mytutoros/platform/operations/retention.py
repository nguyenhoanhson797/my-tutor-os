"""Retention rules for platform data.

``expired_snapshots`` and ``expired_logs`` only report expired files. The
``scripts.platform.retention`` audit calls them and deletes nothing.
``prune_rate_buckets`` and ``prune_agent_events`` delete database rows. Neither has a
scheduled caller yet; the schedule is part of the Task 7.4 pre-production gate.
"""

from datetime import datetime, timedelta, timezone
import json
from pathlib import Path

from sqlalchemy import text

from mytutoros.platform.operations.ledger import BACKUP_DAYS


def expired_snapshots(root, *, now=None):
    now = now or datetime.now(timezone.utc)
    expired = []
    for directory in Path(root).resolve().iterdir():
        manifest = directory / "manifest.json"
        if directory.is_symlink() or not directory.is_dir() or not manifest.is_file():
            continue
        data = json.loads(manifest.read_text(encoding="utf-8"))
        created = datetime.fromisoformat(data["created_at"])
        expires = datetime.fromisoformat(data["expires_at"])
        if data["version"] != 1 or expires - created > timedelta(days=BACKUP_DAYS):
            raise RuntimeError("Unsupported backup retention policy")
        if expires <= now:
            expired.append(directory)
    return expired


def prune_rate_buckets(session, *, current_bucket):
    # Buckets carry only opaque digests; retaining two days covers all limits.
    session.execute(
        text("DELETE FROM platform_rate_buckets WHERE bucket < :before"),
        {"before": current_bucket - 2880},
    )


def prune_agent_events(session, *, now=None):
    # The agent event log keeps seven days. Its rule lives with the events it prunes.
    from mytutoros.platform.agent.events import prune_events

    return prune_events(session, now=now)


def expired_logs(root, *, now=None):
    """Only content-free platform-prefixed .jsonl files are policy managed."""
    now = now or datetime.now(timezone.utc)
    return [
        file
        for file in Path(root).resolve().glob("platform-*.jsonl")
        if not file.is_symlink()
        and file.is_file()
        and datetime.fromtimestamp(file.stat().st_mtime, timezone.utc) + timedelta(days=30) <= now
    ]
