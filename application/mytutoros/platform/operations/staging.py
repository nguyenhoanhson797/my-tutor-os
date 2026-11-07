"""Crash-recoverable S3 staging registry outside restored snapshots.

Only registered exact keys may be removed. No inferred prefix-wide deletion.
"""

from datetime import datetime, timedelta, timezone
import json
import os
from pathlib import Path
from uuid import UUID


class StagedObjects:
    def __init__(self, path):
        self.path = Path(path).resolve()
        if not self.path.is_file():
            raise RuntimeError("External staged-object registry not provisioned")

    def register(self, subject_id, key, *, tenant_id):
        subject_id = str(UUID(str(subject_id)))
        tenant_id = str(UUID(str(tenant_id)))
        if not key or len(key) > 1024 or "\n" in key:
            raise ValueError("Invalid staged key")
        allowed = (f"packages/{tenant_id}/{subject_id}/", f"quarantine/{tenant_id}/")
        if not key.startswith(allowed):
            raise ValueError("Staged key outside subject scope")
        record = {
            "subject_id": subject_id,
            "key": key,
            "staged_at": datetime.now(timezone.utc).isoformat(),
        }
        fd = os.open(self.path, os.O_APPEND | os.O_WRONLY)
        try:
            data = (json.dumps(record) + "\n").encode()
            if os.write(fd, data) != len(data):
                raise RuntimeError("Incomplete staging registry write")
            os.fsync(fd)
        finally:
            os.close(fd)

    def cleanup(self, storage, ledger, referenced_keys, *, now=None):
        now = now or datetime.now(timezone.utc)
        referenced_keys = set(referenced_keys)
        removed = 0
        for line in self.path.read_text(encoding="utf-8").splitlines():
            record = json.loads(line)
            expired = datetime.fromisoformat(record["staged_at"]) + timedelta(hours=24) <= now
            if record["key"] not in referenced_keys and (
                ledger.contains(record["subject_id"]) or expired
            ):
                storage.delete(record["key"])
                removed += 1
        return removed

    def sweep_packages(self, storage, ledger, scopes, referenced_keys, *, now=None):
        """Recover handler-return/cancel crash windows in explicit subject scopes."""
        now = now or datetime.now(timezone.utc)
        referenced_keys = set(referenced_keys)
        removed = 0
        for tenant_id, subject_id in scopes:
            tenant_id, subject_id = str(UUID(str(tenant_id))), str(UUID(str(subject_id)))
            prefix = f"packages/{tenant_id}/{subject_id}/"
            paginator = storage.client.get_paginator("list_objects_v2")
            for page in paginator.paginate(Bucket=storage.bucket, Prefix=prefix):
                for item in page.get("Contents", []):
                    key = item["Key"]
                    if not key.startswith(prefix):
                        raise RuntimeError("S3 response outside subject prefix")
                    expired = item["LastModified"] + timedelta(hours=24) <= now
                    if key not in referenced_keys and (ledger.contains(subject_id) or expired):
                        storage.delete(key)
                        removed += 1
        return removed
