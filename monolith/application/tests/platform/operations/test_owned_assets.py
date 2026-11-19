from datetime import date, timedelta
import os
from uuid import uuid4

import pytest
from sqlalchemy import func, select

from mytutoros.platform.assets.models import Asset
from mytutoros.platform.assets.storage import S3Storage
from mytutoros.platform.config import PlatformSettings
from mytutoros.platform.context import ActorContext
from mytutoros.platform.identity.models import Tenant, User
from mytutoros.platform.identity.service import signup
from mytutoros.platform.mastery.models import Evidence
from mytutoros.platform.memory.models import MemoryFact, MemoryPreference
from mytutoros.platform.operations.ledger import DeletionLedger
from mytutoros.platform.operations.models import LifecycleState
from mytutoros.platform.operations.service import LifecycleCoordinator
from mytutoros.platform.operations.workspace import DisposableCaches, WorkspaceLifecycle
from mytutoros.platform.planner.models import Goal, LearningPlan, LearningProfile, PlanCommand


def test_real_pg_s3_subject_purge_preserves_other_subject_and_org_instruction(pg_factory, tmp_path):
    if not os.environ.get("PLATFORM_S3_ENDPOINT_URL"):
        pytest.skip("Real S3 required")
    storage = S3Storage(PlatformSettings())
    ledger_path = tmp_path / "ledger"
    ledger_path.touch()
    service = LifecycleCoordinator(
        DeletionLedger(ledger_path),
        WorkspaceLifecycle(tmp_path / "sdk"),
        storage,
        DisposableCaches(),
    )
    models = [
        Goal,
        LearningProfile,
        LearningPlan,
        PlanCommand,
        MemoryPreference,
        MemoryFact,
        Evidence,
    ]
    keys = []
    try:
        with pg_factory() as session, session.begin():
            for model in [LifecycleState, *models]:
                model.__table__.create(session.connection(), checkfirst=True)
            user, tenant = signup(
                session, f"{uuid4()}@test.invalid", "synthetic-password-123", "Synthetic"
            )
            other, other_tenant = signup(
                session, f"{uuid4()}@test.invalid", "synthetic-password-123", "Other"
            )
            org = Tenant(name="Synthetic organization", kind="organization")
            session.add(org)
            session.flush()
            subject, peer = user.id, other.id
            for owner, scope in [(subject, tenant.id), (peer, other_tenant.id)]:
                goal_id = uuid4()
                session.add_all(
                    [
                        Goal(
                            id=goal_id,
                            tenant_id=scope,
                            user_id=owner,
                            enrollment_id=uuid4(),
                            title="Synthetic",
                            target_date=date.today(),
                        ),
                        LearningProfile(tenant_id=scope, user_id=owner),
                        LearningPlan(
                            tenant_id=scope,
                            user_id=owner,
                            goal_id=goal_id,
                            goal_revision=1,
                            schedule={},
                        ),
                        PlanCommand(
                            tenant_id=scope,
                            user_id=owner,
                            operation="synthetic",
                            idempotency_key="fixture",
                            request_digest="0" * 64,
                            result={},
                        ),
                        MemoryPreference(tenant_id=scope, user_id=owner),
                        MemoryFact(
                            tenant_id=scope,
                            user_id=owner,
                            category="preference",
                            text="Synthetic private fact",
                            provenance={},
                        ),
                        Evidence(
                            tenant_id=scope,
                            user_id=owner,
                            event_id=uuid4(),
                            enrollment_id=uuid4(),
                            release_id=uuid4(),
                            lesson_id=uuid4(),
                            kind="attempt",
                            source_id=uuid4(),
                            provenance={},
                        ),
                    ]
                )
            assets = []
            for owner, scope in [(subject, tenant.id), (peer, other_tenant.id), (subject, org.id)]:
                key = f"quarantine/{scope}/{uuid4()}"
                keys.append(key)
                storage.put(key, b"synthetic-private", "text/plain")
                asset = Asset(
                    tenant_id=scope,
                    owner_id=owner,
                    object_key=key,
                    filename="fixture.txt",
                    mime_type="text/plain",
                    size_bytes=17,
                    sha256="0" * 64,
                    status="approved",
                )
                session.add(asset)
                session.flush()
                assets.append(asset.id)
            actor = ActorContext(subject, tenant.id, uuid4(), frozenset({"owner"}))
        with pg_factory() as session, session.begin():
            service.delete(session, actor)
        with pg_factory() as session:
            assert session.get(Asset, assets[0]) is None
            assert session.get(Asset, assets[1]) and session.get(Asset, assets[2])
            for model in models:
                assert (
                    session.scalar(
                        select(func.count()).select_from(model).where(model.user_id == subject)
                    )
                    == 0
                )
                assert (
                    session.scalar(
                        select(func.count()).select_from(model).where(model.user_id == peer)
                    )
                    == 1
                )
        assert storage.read(keys[1]).read() == b"synthetic-private"
        assert storage.read(keys[2]).read() == b"synthetic-private"
        with pytest.raises(storage.client.exceptions.NoSuchKey):
            storage.read(keys[0])
    finally:
        for key in keys:
            storage.delete(key)
