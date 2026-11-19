import os
from pathlib import Path
import shutil
from uuid import uuid4

import pytest
from sqlalchemy.engine import make_url

from mytutoros.platform.assets.storage import S3Storage
from mytutoros.platform.config import PlatformSettings
from mytutoros.platform.identity.models import User
from mytutoros.platform.identity.service import signup
from mytutoros.platform.operations.backup import OfflineBackup
from mytutoros.platform.operations.ledger import DeletionLedger
from mytutoros.platform.operations.models import LifecycleState
from mytutoros.platform.operations.service import LifecycleCoordinator
from mytutoros.platform.operations.stores import PostgresSnapshot, S3Snapshot, WorkspaceSnapshot
from mytutoros.platform.operations.workspace import DisposableCaches, WorkspaceLifecycle


def test_real_pg_s3_workspace_snapshot_restores_deleted_subject_offline(pg_factory, tmp_path):
    if not os.environ.get("PLATFORM_S3_ENDPOINT_URL"):
        pytest.skip("Real S3-compatible service required")
    container = os.environ.get("PLATFORM_TEST_PG_CONTAINER")
    if not container:
        pytest.skip(
            "PLATFORM_TEST_PG_CONTAINER must name the Docker container that hosts "
            "PLATFORM_TEST_DATABASE_URL"
        )
    storage = S3Storage(PlatformSettings())
    prefix = "synthetic-restore-" + uuid4().hex + "/"
    key = prefix + "fixture.txt"
    ledger_path = tmp_path / "external-ledger"
    ledger_path.touch()
    ledger = DeletionLedger(ledger_path)
    root = tmp_path / "sdk"
    root.mkdir()
    with pg_factory() as session, session.begin():
        LifecycleState.__table__.create(session.connection(), checkfirst=True)
        user, tenant = signup(
            session, f"{uuid4()}@test.invalid", "synthetic-password-123", "Synthetic"
        )
        subject = user.id
        schema = session.connection().exec_driver_sql("SELECT current_schema()").scalar_one()
    scoped = root / tenant.id.hex / subject.hex
    scoped.mkdir(parents=True)
    (scoped / "note.json").write_text('{"text":"synthetic private note"}', encoding="utf-8")
    storage.put(key, b"synthetic asset", "text/plain")
    url = make_url(os.environ["PLATFORM_TEST_DATABASE_URL"]).set(host="127.0.0.1", port=5432)
    postgres = PostgresSnapshot(
        url,
        schema=schema,
        command_prefix=["docker", "exec", "-i", "-e", "PGPASSWORD", container],
    )
    backup = OfflineBackup(
        ledger, postgres, WorkspaceSnapshot(root), S3Snapshot(storage, prefix=prefix), lambda: True
    )
    service = LifecycleCoordinator(ledger, WorkspaceLifecycle(root), storage, DisposableCaches())
    try:
        backup.snapshot(tmp_path / "snapshot")
        ledger.append(subject)
        with pg_factory() as session, session.begin():
            service.reconcile_all(session)
        storage.delete(key)
        # Empty isolated generated destination only, never broad workspace cleanup.
        shutil.rmtree(root)

        def reconcile(external):
            assert external.contains(subject)
            with pg_factory() as session, session.begin():
                service.reconcile_all(session)
            # Synthetic object belongs to deleted fixture but wasn't a PG asset;
            # the external staged-object reconciler removes it by its exact key.
            storage.delete(key)

        result = backup.restore(tmp_path / "snapshot", reconcile, lambda: None)
        assert result["access_enabled"] is False
        assert not scoped.exists()
        with pg_factory() as session:
            restored = session.get(User, subject)
            assert restored.disabled and restored.deleted_at
        assert not list(S3Snapshot(storage, prefix=prefix)._objects())
    finally:
        storage.delete(key)  # Exact generated synthetic fixture key only.
