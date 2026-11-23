"""Offline deletion reconciliation, invoked with maintenance mode enabled."""

import os

from sqlalchemy import select

from mytutoros.platform.assets.storage import S3Storage
from mytutoros.platform.config import PlatformSettings
from mytutoros.platform.database import make_engine, make_session_factory
from mytutoros.platform.operations.ledger import DeletionLedger
from mytutoros.platform.operations.service import (
    LifecycleCoordinator,
    referenced_object_keys,
    tables,
)
from mytutoros.platform.operations.staging import StagedObjects
from mytutoros.platform.operations.workspace import DisposableCaches, WorkspaceLifecycle


def main():
    if os.environ.get("PLATFORM_MAINTENANCE") != "true":
        raise RuntimeError("Offline maintenance required")
    ledger = DeletionLedger(os.environ["PLATFORM_DELETION_LEDGER_PATH"])
    ledger.require_ready()
    settings = PlatformSettings()
    service = LifecycleCoordinator(
        ledger,
        WorkspaceLifecycle(os.environ["PLATFORM_AGENT_STATE_ROOT"]),
        S3Storage(settings),
        DisposableCaches(),
    )
    factory = make_session_factory(make_engine(settings.database_url))
    staged = StagedObjects(os.environ["PLATFORM_STAGED_OBJECTS_PATH"])
    for subject in ledger.records():
        with factory() as session, session.begin():
            inventory = tables(session)
            memberships = inventory["platform_memberships"]
            scopes = [
                (tenant, subject)
                for tenant in session.scalars(
                    select(memberships.c.tenant_id).where(memberships.c.user_id == subject)
                )
            ]
            service.reconcile_subject(session, subject)
        with factory() as session:
            references = referenced_object_keys(session)
            staged.cleanup(service.storage, ledger, references)
            staged.sweep_packages(service.storage, ledger, scopes, references)
        ledger.append(subject, completed={"postgresql"})
    print("Deletion reconciliation completed; maintenance remains enabled")


if __name__ == "__main__":
    main()
