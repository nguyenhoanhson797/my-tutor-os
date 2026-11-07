"""Bounded orphan cleanup for registered exact keys and PG subject scopes."""

from sqlalchemy import select

from mytutoros.platform.assets.storage import S3Storage
from mytutoros.platform.config import PlatformSettings
from mytutoros.platform.database import make_engine, make_session_factory
from mytutoros.platform.operations.ledger import DeletionLedger
from mytutoros.platform.operations.service import referenced_object_keys, tables
from mytutoros.platform.operations.staging import StagedObjects


def main():
    settings = PlatformSettings()
    ledger = DeletionLedger(settings.deletion_ledger_path)
    ledger.require_ready()
    staged = StagedObjects(settings.staged_objects_path)
    storage = S3Storage(settings)
    factory = make_session_factory(make_engine(settings.database_url))
    with factory() as session:
        inventory = tables(session)
        references = referenced_object_keys(session)
        memberships = inventory["platform_memberships"]
        scopes = list(session.execute(select(memberships.c.tenant_id, memberships.c.user_id)))
        removed = staged.cleanup(storage, ledger, references)
        removed += staged.sweep_packages(storage, ledger, scopes, references)
    print({"removed_orphan_objects": removed})


if __name__ == "__main__":
    main()
