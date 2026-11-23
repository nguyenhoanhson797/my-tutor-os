"""Coordinated offline backup/restore. No automatic maintenance exit."""

import argparse
import os

from mytutoros.platform.assets.storage import S3Storage
from mytutoros.platform.config import PlatformSettings
from mytutoros.platform.operations.backup import OfflineBackup
from mytutoros.platform.operations.ledger import DeletionLedger
from mytutoros.platform.operations.stores import PostgresSnapshot, S3Snapshot, WorkspaceSnapshot
from scripts.platform.lifecycle import main as reconcile


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("operation", choices=["backup", "restore"])
    parser.add_argument("snapshot")
    args = parser.parse_args()
    settings = PlatformSettings()
    runner = OfflineBackup(
        DeletionLedger(os.environ["PLATFORM_DELETION_LEDGER_PATH"]),
        PostgresSnapshot(settings.database_url),
        WorkspaceSnapshot(os.environ["PLATFORM_AGENT_STATE_ROOT"]),
        S3Snapshot(S3Storage(settings)),
        lambda: (
            os.environ.get("PLATFORM_MAINTENANCE") == "true"
            and os.environ.get("PLATFORM_WORKERS_STOPPED") == "true"
        ),
    )
    if args.operation == "backup":
        runner.snapshot(args.snapshot)
    else:
        # Redis transports IDs only; it cannot revive work after PG ledger purge.
        # Deployment must discard/rebuild its isolated cache namespace offline.
        def caches():
            if os.environ.get("PLATFORM_CACHES_DISCARDED") != "true":
                raise RuntimeError("Explicit cache discard evidence required")

        runner.restore(args.snapshot, lambda ledger: reconcile(), caches)
    print("Operation completed; access remains offline")


if __name__ == "__main__":
    main()
