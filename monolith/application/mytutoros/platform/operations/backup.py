"""Offline coordinated snapshots. Adapters must capture real stores, not mocks."""

from datetime import datetime, timedelta, timezone
import hashlib
import json
from pathlib import Path

from mytutoros.platform.operations.ledger import BACKUP_DAYS


class OfflineBackup:
    def __init__(self, ledger, postgres, workspace, objects, maintenance):
        self.ledger, self.postgres, self.workspace, self.objects, self.maintenance = (
            ledger,
            postgres,
            workspace,
            objects,
            maintenance,
        )

    def _offline(self):
        self.ledger.require_ready()
        if not self.maintenance():
            raise RuntimeError("All access and workers must be stopped")

    def snapshot(self, destination):
        self._offline()
        destination = Path(destination).resolve()
        # The deletion authority must never be packaged into a rollback snapshot.
        if self.ledger.path.is_relative_to(destination):
            raise RuntimeError("Ledger cannot be inside snapshot")
        destination.mkdir(parents=True, exist_ok=False)
        now = datetime.now(timezone.utc)
        manifest = {
            "version": 1,
            "created_at": now.isoformat(),
            "expires_at": (now + timedelta(days=BACKUP_DAYS)).isoformat(),
            "files": {},
        }
        for name, adapter in [
            ("postgresql", self.postgres),
            ("upstream", self.workspace),
            ("s3", self.objects),
        ]:
            self._offline()
            target = destination / name
            adapter.snapshot(target)
        for file in destination.rglob("*"):
            if file.is_symlink():
                raise RuntimeError("Unsafe snapshot symlink")
            if file.is_file():
                manifest["files"][file.relative_to(destination).as_posix()] = hashlib.sha256(
                    file.read_bytes()
                ).hexdigest()
        (destination / "manifest.json").write_text(json.dumps(manifest), encoding="utf-8")
        return manifest

    def restore(self, source, reconcile, discard_caches):
        self._offline()
        source = Path(source).resolve()
        if self.ledger.path.is_relative_to(source):
            raise RuntimeError("Ledger cannot be inside snapshot")
        manifest = json.loads((source / "manifest.json").read_text(encoding="utf-8"))
        if manifest["version"] != 1 or datetime.fromisoformat(
            manifest["expires_at"]
        ) < datetime.now(timezone.utc):
            raise RuntimeError("Expired or unsupported snapshot")
        actual = {
            file.relative_to(source).as_posix()
            for file in source.rglob("*")
            if file.is_file() and file.name != "manifest.json"
        }
        if actual != set(manifest["files"]):
            raise RuntimeError("Snapshot inventory mismatch")
        for name, digest in manifest["files"].items():
            file = source / name
            if (
                file.is_symlink()
                or not file.resolve().is_relative_to(source)
                or hashlib.sha256(file.read_bytes()).hexdigest() != digest
            ):
                raise RuntimeError("Snapshot integrity failure")
        for name, adapter in [
            ("postgresql", self.postgres),
            ("upstream", self.workspace),
            ("s3", self.objects),
        ]:
            self._offline()
            adapter.restore(source / name)
        # Never restore queue delivery state. Ledger applies before ANY cache
        # rebuild or enabling workers. Failure deliberately leaves offline mode.
        reconcile(self.ledger)
        discard_caches()
        self._offline()
        return {"status": "restored_offline", "access_enabled": False}
