"""Append-only deletion authority outside rollbackable application snapshots.

Deploy on a separately retained, access-controlled durable volume. A local file
does not protect against an operator rolling back or destroying that volume.
"""

from datetime import datetime, timedelta, timezone
import json
import os
from pathlib import Path
from uuid import UUID

from mytutoros.platform.operations.locking import authority_lock

BACKUP_DAYS = 30
LOG_DAYS = 30
LEDGER_MIN_DAYS = BACKUP_DAYS + 30
STORES = frozenset({"postgresql", "upstream", "s3", "caches"})


class DeletionLedger:
    def __init__(self, path):
        self.path = Path(path).resolve()

    def require_ready(self):
        # Provisioning is explicit. Missing authority must never mean no deletions.
        if not self.path.is_file():
            raise RuntimeError("External deletion ledger is not provisioned")
        self.records()

    def records(self):
        latest = {}
        with self.path.open(encoding="utf-8") as stream:
            for line in stream:
                record = json.loads(line)
                if set(record) != {"subject_id", "deleted_at", "stores"}:
                    raise RuntimeError("Invalid deletion ledger")
                UUID(record["subject_id"])
                stamp = datetime.fromisoformat(record["deleted_at"])
                if stamp.tzinfo is None or not set(record["stores"]) <= STORES:
                    raise RuntimeError("Invalid deletion ledger")
                prior = latest.get(record["subject_id"])
                if prior and (
                    prior["deleted_at"] != record["deleted_at"]
                    or not set(prior["stores"]) <= set(record["stores"])
                ):
                    raise RuntimeError("Non-monotonic deletion ledger")
                latest[record["subject_id"]] = record
        return latest

    def append(self, subject_id, *, completed=()):
        with authority_lock(self.path):
            return self._append_locked(subject_id, completed=completed)

    def _append_locked(self, subject_id, *, completed=()):
        self.require_ready()
        subject_id = str(UUID(str(subject_id)))
        previous = self.records().get(subject_id)
        stores = set(completed) | set(previous["stores"] if previous else ())
        if not stores <= STORES:
            raise ValueError("Unknown deletion store")
        record = {
            "subject_id": subject_id,
            "deleted_at": previous["deleted_at"]
            if previous
            else datetime.now(timezone.utc).isoformat(),
            "stores": sorted(stores),
        }
        data = (json.dumps(record, separators=(",", ":")) + "\n").encode()
        fd = os.open(self.path, os.O_APPEND | os.O_WRONLY)
        try:
            if os.write(fd, data) != len(data):
                raise RuntimeError("Incomplete deletion ledger write")
            os.fsync(fd)
        finally:
            os.close(fd)
        return record

    def contains(self, subject_id):
        return str(subject_id) in self.records()

    def earliest_expiry(self, subject_id):
        stamp = self.records()[str(subject_id)]["deleted_at"]
        return datetime.fromisoformat(stamp) + timedelta(days=LEDGER_MIN_DAYS)
