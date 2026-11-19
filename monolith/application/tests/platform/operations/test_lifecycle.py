"""Deletion rollback and credential disclosure are lasting security invariants."""

import json
import logging
from uuid import uuid4

import pytest
from sqlalchemy import select, text

from mytutoros.platform.context import ActorContext
from mytutoros.platform.errors import PlatformError
from mytutoros.platform.identity.models import AuthSession, Membership, Tenant, User
from mytutoros.platform.identity.service import create_session, signup
from mytutoros.platform.operations.ledger import DeletionLedger
from mytutoros.platform.operations.models import LifecycleState
from mytutoros.platform.operations.safety import ContentFreeFilter, rate_limit
from mytutoros.platform.operations.service import LifecycleCoordinator, confirm, export_postgres
from mytutoros.platform.operations.workspace import DisposableCaches, WorkspaceLifecycle


def ledger_at(tmp_path):
    path = tmp_path / "external-ledger.jsonl"
    path.touch()
    return DeletionLedger(path)


def test_ledger_missing_corrupt_and_empty(tmp_path):
    ledger = DeletionLedger(tmp_path / "missing")
    with pytest.raises(RuntimeError):
        ledger.require_ready()
    ledger = ledger_at(tmp_path)
    ledger.require_ready()
    subject = uuid4()
    ledger.append(subject)
    ledger.append(subject, completed={"upstream"})
    assert ledger.contains(subject)
    assert ledger.records()[str(subject)]["stores"] == ["upstream"]
    assert set(ledger.records()[str(subject)]) == {"subject_id", "deleted_at", "stores"}
    ledger.path.write_text("invalid", encoding="utf-8")
    with pytest.raises(ValueError):
        ledger.require_ready()


def test_account_export_confirmation_and_subject_isolation(pg_factory):
    with pg_factory() as session, session.begin():
        user, tenant = signup(
            session, "synthetic@test.invalid", "synthetic-password-123", "Synthetic"
        )
        other, _ = signup(session, "other@test.invalid", "other-password-123", "Other")
        actor = ActorContext(user.id, tenant.id, uuid4(), frozenset({"owner"}))
        with pytest.raises(PlatformError):
            confirm(session, actor, "wrong")
        confirm(session, actor, "synthetic-password-123")
        result = export_postgres(session, actor)
        encoded = json.dumps(result)
        assert "password_hash" not in encoded and other.email not in encoded
        assert result["user"]["email"] == user.email


def test_deleted_subject_rollback_keeps_external_suppression(pg_factory, tmp_path):
    ledger = ledger_at(tmp_path)

    class Storage:
        def delete(self, key):
            raise AssertionError("No synthetic assets exist")

    service = LifecycleCoordinator(
        ledger, WorkspaceLifecycle(tmp_path / "upstream"), Storage(), DisposableCaches()
    )
    with pg_factory() as session, session.begin():
        LifecycleState.__table__.create(session.connection(), checkfirst=True)
        user, tenant = signup(session, "delete@test.invalid", "synthetic-password-123", "Synthetic")
        auth, _ = create_session(session, user, tenant)
        actor = ActorContext(user.id, tenant.id, auth.id, frozenset({"owner"}))
    with pg_factory() as session:
        service.delete(session, actor)
        session.rollback()  # Simulate failure after durable ledger write.
    assert ledger.contains(actor.user_id)
    with pg_factory() as session, session.begin():
        assert session.get(User, actor.user_id).deleted_at is None
        service.reconcile_all(session)
    with pg_factory() as session:
        user = session.get(User, actor.user_id)
        assert user.disabled and user.deleted_at and user.password_hash == "!deleted"
        assert session.get(AuthSession, actor.session_id).revoked_at


def test_content_free_log_filter():
    record = logging.LogRecord(
        "test",
        40,
        "",
        1,
        "password=%s /private?secret=x",
        ("secret",),
        (ValueError, ValueError("private"), None),
    )
    ContentFreeFilter().filter(record)
    assert record.getMessage() == "platform_event" and record.exc_info is None


def test_shared_rate_limit_commits_denied_counter(pg_factory):
    with pg_factory() as session, session.begin():
        session.execute(
            text(
                "CREATE TABLE IF NOT EXISTS platform_rate_buckets (key varchar(64) PRIMARY KEY, bucket bigint NOT NULL, count integer NOT NULL)"
            )
        )
    rate_limit(pg_factory, "synthetic", "account_export", limit=1)
    with pytest.raises(PlatformError) as error:
        rate_limit(pg_factory, "synthetic", "account_export", limit=1)
    assert error.value.code == "rate_limited"
    with pg_factory() as session:
        assert session.execute(text("SELECT count FROM platform_rate_buckets")).scalar_one() == 2
