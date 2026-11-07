from datetime import datetime, timedelta, timezone
import os
from uuid import uuid4

import pytest

from mytutoros.platform.assets.storage import S3Storage
from mytutoros.platform.config import PlatformSettings
from mytutoros.platform.operations.ledger import DeletionLedger
from mytutoros.platform.operations.staging import StagedObjects


def test_real_s3_staging_retention_cancel_and_subject_boundaries(tmp_path):
    if not os.environ.get("PLATFORM_S3_ENDPOINT_URL"):
        pytest.skip("Real S3 required")
    tenant, subject, other = uuid4(), uuid4(), uuid4()
    path = tmp_path / "staged"
    path.touch()
    staged = StagedObjects(path)
    ledger_path = tmp_path / "ledger"
    ledger_path.touch()
    ledger = DeletionLedger(ledger_path)
    storage = S3Storage(PlatformSettings())
    key = f"packages/{tenant}/{subject}/{uuid4()}.coursepkg"
    other_key = f"packages/{tenant}/{other}/{uuid4()}.coursepkg"
    quarantine = f"quarantine/{tenant}/{uuid4()}"
    try:
        with pytest.raises(ValueError):
            staged.register(subject, other_key, tenant_id=tenant)
        staged.register(subject, key, tenant_id=tenant)
        staged.register(subject, quarantine, tenant_id=tenant)
        for item in (key, other_key, quarantine):
            storage.put(item, b"synthetic-private", "application/octet-stream")
        assert staged.cleanup(storage, ledger, set()) == 0
        future = datetime.now(timezone.utc) + timedelta(hours=25)
        assert staged.cleanup(storage, ledger, {key}, now=future) == 1
        # Cancellation after handler return: no staging record is necessary for
        # an exact explicit subject-prefix sweep, but other subjects survive.
        assert staged.sweep_packages(storage, ledger, [(tenant, subject)], set(), now=future) == 1
        assert storage.read(other_key).read() == b"synthetic-private"
    finally:
        for item in (key, other_key, quarantine):
            storage.delete(item)


def test_cancelled_package_result_does_not_protect_staged_object(pg_factory):
    from sqlalchemy import text

    from mytutoros.platform.operations.service import referenced_object_keys

    with pg_factory() as session, session.begin():
        session.execute(
            text("CREATE TABLE platform_package_results (job_id uuid, object_key text)")
        )
        subject, tenant, job = uuid4(), uuid4(), uuid4()
        from mytutoros.platform.identity.models import Tenant, User
        from mytutoros.platform.jobs.models import Job

        session.add_all(
            [
                User(
                    id=subject,
                    email=f"{subject}@test.invalid",
                    display_name="Synthetic",
                    password_hash="unused",
                ),
                Tenant(id=tenant, name="Synthetic", kind="personal"),
            ]
        )
        session.flush()
        session.add(
            Job(
                id=job,
                tenant_id=tenant,
                actor_id=subject,
                session_id=uuid4(),
                kind="package.export",
                resource_kind="release",
                resource_id=uuid4(),
                resource_tenant_id=tenant,
                idempotency_key="fixture",
                request_digest="0" * 64,
                state="cancelled",
            )
        )
        session.flush()
        key = f"packages/{tenant}/{subject}/{job}.coursepkg"
        session.execute(
            text("INSERT INTO platform_package_results VALUES (:job, :key)"),
            {"job": job, "key": key},
        )
        assert key not in referenced_object_keys(session)
