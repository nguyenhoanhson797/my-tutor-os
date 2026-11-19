"""Read-only dependency check with no secrets or exception content in output."""

import os

from sqlalchemy import text

from mytutoros.platform.assets.storage import S3Storage
from mytutoros.platform.config import PlatformSettings
from mytutoros.platform.database import make_engine
from mytutoros.platform.operations.ledger import DeletionLedger


def main():
    results = {}
    settings = PlatformSettings()

    def postgres():
        with make_engine(settings.database_url).connect() as connection:
            connection.execute(text("SELECT 1"))

    def s3():
        storage = S3Storage(settings)
        storage.client.head_bucket(Bucket=storage.bucket)

    def ledger():
        DeletionLedger(os.environ["PLATFORM_DELETION_LEDGER_PATH"]).require_ready()

    for name, check in [("postgresql", postgres), ("s3", s3), ("ledger", ledger)]:
        try:
            check()
            results[name] = "ready"
        except Exception:
            results[name] = "unavailable"
    print(results)
    if "unavailable" in results.values():
        raise SystemExit(1)


if __name__ == "__main__":
    main()
