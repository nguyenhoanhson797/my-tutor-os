"""Lifecycle access to SDK-derived subject roots, never caller-supplied paths."""

import json
from pathlib import Path
import shutil
from uuid import UUID

from mytutoros.platform.operations.inventory import redact
from mytutoros.platform.operations.projection import sqlite_export


class WorkspaceLifecycle:
    def __init__(self, root):
        self.root = Path(root).resolve()

    def subject_roots(self, subject_id):
        from mytutoros.platform.agent.adapters import subject_roots

        return subject_roots(self.root, UUID(str(subject_id)))

    def _validate(self, path, subject_id):
        path = Path(path)
        resolved = path.resolve()
        if (
            path.is_symlink()
            or not resolved.is_relative_to(self.root)
            or resolved == self.root
            or resolved.name != UUID(str(subject_id)).hex
        ):
            raise RuntimeError("Unsafe SDK workspace mapping")
        for item in resolved.rglob("*"):
            if item.is_symlink():
                raise RuntimeError("Symlink in SDK workspace")
        return resolved

    def export_subject(self, subject_id):
        result = []
        for root in self.subject_roots(subject_id):
            root = self._validate(root, subject_id)
            files = []
            for file in root.rglob("*.json"):
                relative = file.relative_to(root)
                # Settings/provider configurations contain credentials even when
                # their keys are unknown. Never export those directories.
                if any(
                    part.casefold() in {"settings", "config", "providers"}
                    for part in relative.parts
                ):
                    continue
                files.append(
                    {
                        "path": relative.as_posix(),
                        "data": redact(json.loads(file.read_text(encoding="utf-8"))),
                    }
                )
            # SQLite/raw binary state requires an explicit safe projection,
            # rather than exporting session/provider secrets by accident.
            databases = [
                file for file in root.rglob("*") if file.suffix in {".sqlite", ".sqlite3", ".db"}
            ]
            durable = [
                {"path": file.relative_to(root).as_posix(), "records": sqlite_export(file)}
                for file in databases
            ]
            result.append(
                {
                    "scope": root.relative_to(self.root).as_posix(),
                    "files": files,
                    "durable": durable,
                }
            )
        return result

    def purge_subject(self, subject_id):
        for path in self.subject_roots(subject_id):
            root = self._validate(path, subject_id)
            if root.exists():
                shutil.rmtree(root)


class DisposableCaches:
    """Only usable when deployment confirms Redis carries IDs, never authority."""

    def purge_subject(self, subject_id):
        # Every cache read/worker execution reauthorizes against PG + ledger.
        # Rebuild drops all caches on restore; no private content is cached here.
        return None
