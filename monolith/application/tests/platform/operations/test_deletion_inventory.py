"""Account deletion reaches agent events and locks the user row before memberships."""

from datetime import timedelta
import importlib
from pathlib import Path
import pkgutil
from uuid import uuid4

import pytest
from sqlalchemy import event, select

import mytutoros.platform as platform_package
from mytutoros.platform.agent.events import AgentEvent
from mytutoros.platform.agent.models import (
    AgentModelSettings,
    AgentPolicySettings,
    AgentSettingsAudit,
    AgentTask,
    ProviderModel,
    ProviderProfile,
)
from mytutoros.platform.context import ActorContext
from mytutoros.platform.courses.models import CourseDraft, CourseRelease
from mytutoros.platform.database import Base
from mytutoros.platform.identity.models import ExternalIdentity, User, utcnow
from mytutoros.platform.identity.service import signup
from mytutoros.platform.jobs.models import Job
from mytutoros.platform.memory.models import MemoryConsolidation, MemoryNote
from mytutoros.platform.operations.instruction import classify_instruction
from mytutoros.platform.operations.inventory import (
    DIRECT,
    ENROLLMENT_CHILDREN,
    EXEMPT,
    PENDING_DECISION,
    RECONCILED,
    TASK_CHILDREN,
)
from mytutoros.platform.operations.ledger import DeletionLedger
from mytutoros.platform.operations.models import InstructionDisposition, LifecycleState
from mytutoros.platform.operations.service import LifecycleCoordinator
from mytutoros.platform.operations.workspace import DisposableCaches, WorkspaceLifecycle
from mytutoros.platform.search.models import CourseSearchDocument
from mytutoros.platform.sharing.models import CourseInvite
from mytutoros.platform.ui.models import UiPreference


class _Storage:
    def delete(self, key):
        raise AssertionError("No synthetic assets exist")


def _coordinator(tmp_path):
    path = tmp_path / "external-ledger.jsonl"
    path.touch()
    return LifecycleCoordinator(
        DeletionLedger(path),
        WorkspaceLifecycle(tmp_path / "upstream"),
        _Storage(),
        DisposableCaches(),
    )


def _subject_with_agent_event(pg_factory):
    with pg_factory() as session, session.begin():
        LifecycleState.__table__.create(session.connection(), checkfirst=True)
        AgentTask.__table__.create(session.connection(), checkfirst=True)
        AgentEvent.__table__.create(session.connection(), checkfirst=True)
        user, tenant = signup(session, "events@test.invalid", "synthetic-password-123", "Synthetic")
        job = Job(
            tenant_id=tenant.id,
            actor_id=user.id,
            session_id=uuid4(),
            kind="agent.tutor",
            resource_kind="agent_task",
            resource_id=uuid4(),
            resource_tenant_id=tenant.id,
            idempotency_key=uuid4().hex,
            request_digest="0" * 64,
        )
        session.add(job)
        session.flush()
        task = AgentTask(
            tenant_id=tenant.id,
            user_id=user.id,
            job_id=job.id,
            task_type="tutor",
            inputs={},
        )
        session.add(task)
        session.flush()
        session.add(AgentEvent(task_id=task.id, seq=1, type="status", payload={}))
        session.flush()
        return ActorContext(user.id, tenant.id, uuid4(), frozenset({"owner"}))


def test_deleting_subject_with_agent_events_removes_them(pg_factory, tmp_path):
    service = _coordinator(tmp_path)
    actor = _subject_with_agent_event(pg_factory)
    with pg_factory() as session, session.begin():
        service.delete(session, actor)
    with pg_factory() as session:
        assert session.scalars(select(AgentEvent)).all() == []
        assert session.scalars(select(AgentTask)).all() == []


def test_deleting_subject_removes_memory_notes_and_consolidation_rows(pg_factory, tmp_path):
    service = _coordinator(tmp_path)
    actor = _subject_with_agent_event(pg_factory)
    other = uuid4()
    with pg_factory() as session, session.begin():
        MemoryNote.__table__.create(session.connection(), checkfirst=True)
        MemoryConsolidation.__table__.create(session.connection(), checkfirst=True)
        for owner in (actor.user_id, other):
            session.add(
                MemoryNote(
                    tenant_id=actor.tenant_id,
                    user_id=owner,
                    enrollment_id=uuid4(),
                    text="A note",
                    sources=[],
                )
            )
            session.add(
                MemoryConsolidation(
                    tenant_id=actor.tenant_id, user_id=owner, day=utcnow().date(), state="done"
                )
            )
    with pg_factory() as session, session.begin():
        service.delete(session, actor)
    with pg_factory() as session:
        assert [row.user_id for row in session.scalars(select(MemoryNote))] == [other]
        assert [row.user_id for row in session.scalars(select(MemoryConsolidation))] == [other]


def test_user_row_is_locked_before_membership_rows(pg_factory, tmp_path):
    service = _coordinator(tmp_path)
    actor = _subject_with_agent_event(pg_factory)
    statements = []

    def record(conn, cursor, statement, parameters, context, executemany):
        statements.append(statement)

    with pg_factory() as session:
        engine = session.get_bind()
        event.listen(engine, "before_cursor_execute", record)
        try:
            service.delete(session, actor)
        finally:
            event.remove(engine, "before_cursor_execute", record)
            session.rollback()
    locks = [
        " ".join(statement.split()) for statement in statements if "FOR UPDATE" in statement.upper()
    ]
    user_lock = next((i for i, sql in enumerate(locks) if "FROM platform_users" in sql), None)
    membership_lock = next(
        (i for i, sql in enumerate(locks) if "FROM platform_memberships" in sql), None
    )
    assert user_lock is not None and membership_lock is not None, locks
    assert user_lock < membership_lock, locks


def _signed_up(pg_factory, email):
    with pg_factory() as session, session.begin():
        LifecycleState.__table__.create(session.connection(), checkfirst=True)
        user, tenant = signup(session, email, "synthetic-password-123", "Synthetic")
        return ActorContext(user.id, tenant.id, uuid4(), frozenset({"owner"}))


def test_deleting_member_whose_tutor_is_their_profile_removes_the_profile_and_its_models(
    pg_factory, tmp_path
):
    # The settings row names the member's profile as the tutor choice, so the profile delete
    # must run after the settings row is gone; otherwise the FK refuses the whole deletion.
    service = _coordinator(tmp_path)
    actor = _signed_up(pg_factory, "profile-tutor@test.invalid")
    with pg_factory() as session, session.begin():
        for model in (
            ProviderProfile,
            ProviderModel,
            AgentModelSettings,
            AgentPolicySettings,
            AgentSettingsAudit,
        ):
            model.__table__.create(session.connection(), checkfirst=True)
        profile = ProviderProfile(
            tenant_id=actor.tenant_id,
            user_id=actor.user_id,
            name="Synthetic provider",
        )
        session.add(profile)
        session.flush()
        session.add(
            ProviderModel(profile_id=profile.id, model_id="synthetic-model", multimodal=False)
        )
        session.add(
            AgentModelSettings(
                tenant_id=actor.tenant_id,
                user_id=actor.user_id,
                scope="user",
                tutor_backend_kind="profile",
                tutor_backend_profile_id=profile.id,
                tutor_backend_model="synthetic-model",
            )
        )
    with pg_factory() as session, session.begin():
        service.delete(session, actor)
    with pg_factory() as session:
        assert session.scalars(select(ProviderProfile)).all() == []
        assert session.scalars(select(ProviderModel)).all() == []
        assert session.scalars(select(AgentModelSettings)).all() == []


def test_deleting_subject_removes_linked_external_identities(pg_factory, tmp_path):
    service = _coordinator(tmp_path)
    actor = _signed_up(pg_factory, "linked@test.invalid")
    with pg_factory() as session, session.begin():
        ExternalIdentity.__table__.create(session.connection(), checkfirst=True)
        session.add(
            ExternalIdentity(
                user_id=actor.user_id,
                provider="google",
                subject=uuid4().hex,
                email_at_link="linked@test.invalid",
            )
        )
    with pg_factory() as session, session.begin():
        service.delete(session, actor)
    with pg_factory() as session:
        remaining = session.scalars(
            select(ExternalIdentity).where(ExternalIdentity.user_id == actor.user_id)
        ).all()
        assert remaining == []


def test_deleting_subject_removes_invites_they_sent_or_received(pg_factory, tmp_path):
    service = _coordinator(tmp_path)
    actor = _signed_up(pg_factory, "inviter@test.invalid")
    with pg_factory() as session, session.begin():
        CourseDraft.__table__.create(session.connection(), checkfirst=True)
        CourseInvite.__table__.create(session.connection(), checkfirst=True)
        other, _ = signup(session, "other@test.invalid", "synthetic-password-123", "Other")
        course = CourseDraft(
            tenant_id=actor.tenant_id,
            owner_id=actor.user_id,
            title="Synthetic",
            content={"modules": []},
        )
        session.add(course)
        session.flush()
        shared = {
            "course_id": course.id,
            "source_tenant_id": actor.tenant_id,
            "actions": ["read"],
            "expires_at": utcnow() + timedelta(days=1),
        }
        session.add_all(
            [
                CourseInvite(created_by=actor.user_id, invited_email="a@test.invalid", **shared),
                CourseInvite(created_by=other.id, invited_email="inviter@test.invalid", **shared),
                CourseInvite(created_by=other.id, invited_email="unrelated@test.invalid", **shared),
            ]
        )
    with pg_factory() as session, session.begin():
        service.delete(session, actor)
    with pg_factory() as session:
        remaining = [invite.invited_email for invite in session.scalars(select(CourseInvite))]
        assert remaining == ["unrelated@test.invalid"]


def test_deleting_member_removes_their_agent_key_and_settings_and_keeps_the_rest(
    pg_factory, tmp_path
):
    service = _coordinator(tmp_path)
    actor = _signed_up(pg_factory, "settings-subject@test.invalid")
    with pg_factory() as session, session.begin():
        for model in (
            ProviderProfile,
            AgentModelSettings,
            AgentPolicySettings,
            AgentSettingsAudit,
        ):
            model.__table__.create(session.connection(), checkfirst=True)
        other, other_tenant = signup(
            session, "settings-other@test.invalid", "synthetic-password-123", "Other"
        )
        other_id, other_tenant_id = other.id, other_tenant.id
        session.add_all(
            [
                # The subject's own key (sealed ciphertext and last4), provider choice and limits.
                AgentModelSettings(
                    tenant_id=actor.tenant_id,
                    user_id=actor.user_id,
                    scope="user",
                    provider="openai",
                    model="synthetic-model",
                    key_ciphertext="SUBJECT-CIPHERTEXT",
                    key_last4="0001",
                ),
                AgentPolicySettings(
                    tenant_id=actor.tenant_id,
                    user_id=actor.user_id,
                    scope="user",
                    limits={"max_output_tokens": 1000},
                ),
                # Audit rows. The member's own user-scope row is erased; the member's workspace and
                # tenant rows (as an admin) and another member's rows all stay.
                AgentSettingsAudit(
                    tenant_id=actor.tenant_id,
                    actor_id=actor.user_id,
                    action="key_saved",
                    scope="user",
                    provider="openai",
                    changed_fields=["provider"],
                ),
                AgentSettingsAudit(
                    tenant_id=actor.tenant_id,
                    actor_id=actor.user_id,
                    action="key_saved",
                    scope="workspace",
                    provider="openai",
                    changed_fields=["api_key"],
                ),
                AgentSettingsAudit(
                    tenant_id=actor.tenant_id,
                    actor_id=actor.user_id,
                    action="limits_saved",
                    scope="tenant",
                    changed_fields=["limits.daily_tasks.tenant"],
                ),
                AgentSettingsAudit(
                    tenant_id=other_tenant_id,
                    actor_id=other_id,
                    action="key_saved",
                    scope="user",
                    provider="openai",
                    changed_fields=["api_key"],
                ),
                AgentSettingsAudit(
                    tenant_id=other_tenant_id,
                    actor_id=other_id,
                    action="settings_saved",
                    scope="workspace",
                    changed_fields=["model"],
                ),
                # Another member's own key and limits must survive the subject's deletion.
                AgentModelSettings(
                    tenant_id=other_tenant_id,
                    user_id=other_id,
                    scope="user",
                    provider="openai",
                    key_ciphertext="OTHER-CIPHERTEXT",
                    key_last4="0002",
                ),
                AgentPolicySettings(
                    tenant_id=other_tenant_id,
                    user_id=other_id,
                    scope="user",
                    limits={"daily_tasks": 5},
                ),
                # Workspace rows belong to the workspace, not to the member who saved them.
                AgentModelSettings(
                    tenant_id=actor.tenant_id,
                    user_id=None,
                    scope="workspace",
                    provider="openai",
                    key_ciphertext="WORKSPACE-CIPHERTEXT",
                    key_last4="0003",
                ),
                AgentPolicySettings(
                    tenant_id=actor.tenant_id,
                    user_id=None,
                    scope="tenant",
                    daily_tokens=100000,
                ),
            ]
        )
    with pg_factory() as session, session.begin():
        service.delete(session, actor)
    with pg_factory() as session:
        keys = {
            (row.scope, row.key_ciphertext)
            for row in session.scalars(select(AgentModelSettings)).all()
        }
        # The subject's ciphertext and last4 are gone; the other member's and the workspace's remain.
        assert keys == {("user", "OTHER-CIPHERTEXT"), ("workspace", "WORKSPACE-CIPHERTEXT")}
        policies = {
            (row.scope, row.user_id) for row in session.scalars(select(AgentPolicySettings))
        }
        assert policies == {("user", other_id), ("tenant", None)}
        # Only the member's own user-scope audit row is erased. Their workspace and tenant rows and
        # the other member's rows stay, and each survivor keeps its actor through the tombstone.
        audit = sorted(
            (row.actor_id, row.scope) for row in session.scalars(select(AgentSettingsAudit))
        )
        assert audit == sorted(
            [
                (actor.user_id, "tenant"),
                (actor.user_id, "workspace"),
                (other_id, "user"),
                (other_id, "workspace"),
            ]
        )


def test_audit_rows_still_refuse_orm_update_and_delete(pg_factory):
    # The erasure is the only exception: every other ORM write to the audit table still raises.
    actor = _signed_up(pg_factory, "audit-guard@test.invalid")
    with pg_factory() as session, session.begin():
        AgentSettingsAudit.__table__.create(session.connection(), checkfirst=True)
        session.add(
            AgentSettingsAudit(
                tenant_id=actor.tenant_id,
                actor_id=actor.user_id,
                action="key_saved",
                scope="user",
                changed_fields=["api_key"],
            )
        )
    with pg_factory() as session:
        session.scalar(select(AgentSettingsAudit)).scope = "tenant"
        with pytest.raises(ValueError, match="immutable"):
            session.flush()
    with pg_factory() as session:
        session.delete(session.scalar(select(AgentSettingsAudit)))
        with pytest.raises(ValueError, match="immutable"):
            session.flush()


def test_deleting_subject_replaces_email_with_placeholder(pg_factory, tmp_path):
    service = _coordinator(tmp_path)
    email = "tombstone@test.invalid"
    actor = _signed_up(pg_factory, email)
    with pg_factory() as session, session.begin():
        service.delete(session, actor)
    with pg_factory() as session:
        assert session.get(User, actor.user_id).email == f"deleted-{actor.user_id}@invalid.local"
        assert session.scalars(select(User).where(User.email == email)).all() == []


PERSON_COLUMNS = frozenset(
    {
        "user_id",
        "actor_id",
        "learner_id",
        "owner_id",
        "reviewer_id",
        "subject_id",
        "reporter_id",
        "creator_id",
        "author_id",
        "invited_by",
        "added_by",
        "created_by",
        "assigned_by",
        "updated_by",
        "archived_by",
        "accepted_by",
        "consumed_user_id",
        "resource_owner_id",
    }
)


def _platform_metadata():
    for module in pkgutil.walk_packages(platform_package.__path__, "mytutoros.platform."):
        importlib.import_module(module.name)
    return Base.metadata


def test_every_table_referencing_a_user_is_reconciled_or_listed():
    metadata = _platform_metadata()
    parents = {
        table.name: {foreign_key.column.table.name for foreign_key in table.foreign_keys}
        for table in metadata.sorted_tables
    }
    # A person can be referenced by a foreign key or by a plain column that names them. Both count:
    # a column such as subject_id or reviewer_id has no foreign key, so it was invisible here.
    named = {
        table.name
        for table in metadata.sorted_tables
        if any(column.name in PERSON_COLUMNS for column in table.columns)
    }
    # Tables that reference users, directly or through another such table.
    reached = {"platform_users"} | named
    changed = True
    while changed:
        changed = False
        for name, references in parents.items():
            if name not in reached and references & reached:
                reached.add(name)
                changed = True
    reached.discard("platform_users")
    listed = set(DIRECT) | set(ENROLLMENT_CHILDREN) | set(TASK_CHILDREN) | set(RECONCILED)
    unlisted = reached - listed - set(EXEMPT) - set(PENDING_DECISION)
    assert sorted(unlisted) == [], "Add to deletion or to EXEMPT/PENDING_DECISION with a reason"
    stale = (set(EXEMPT) | set(PENDING_DECISION)) - reached
    assert sorted(stale) == [], "Remove names that no longer reference users"


def test_deleted_owner_keeps_unresolved_disposition_and_nulls_reviewer(pg_factory, tmp_path):
    # An unresolved quarantine must keep its subject link: classify_instruction and guard_release
    # read the row, and the reviewer of a finished review stops being an identity once deleted.
    service = _coordinator(tmp_path)
    owner = _signed_up(pg_factory, "quarantine-owner@test.invalid")
    reviewer = _signed_up(pg_factory, "quarantine-reviewer@test.invalid")
    with pg_factory() as session, session.begin():
        InstructionDisposition.__table__.create(session.connection(), checkfirst=True)
        pending, retained = uuid4(), uuid4()
        session.add_all(
            [
                InstructionDisposition(release_id=pending, subject_id=owner.user_id),
                InstructionDisposition(
                    release_id=retained,
                    subject_id=owner.user_id,
                    state="retained_instruction",
                    reviewer_id=reviewer.user_id,
                    reason_code="instruction_no_personal_data",
                ),
            ]
        )
    with pg_factory() as session, session.begin():
        service.delete(session, reviewer)
    with pg_factory() as session:
        kept = session.get(InstructionDisposition, pending)
        assert kept is not None and kept.subject_id == owner.user_id
        assert kept.state == "pending_review"


def test_deleted_reviewer_identity_is_nulled_on_terminal_disposition(pg_factory, tmp_path):
    service = _coordinator(tmp_path)
    reviewer = _signed_up(pg_factory, "reviewer-gone@test.invalid")
    release_id = uuid4()
    with pg_factory() as session, session.begin():
        InstructionDisposition.__table__.create(session.connection(), checkfirst=True)
        session.add(
            InstructionDisposition(
                release_id=release_id,
                subject_id=uuid4(),
                state="retained_instruction",
                reviewer_id=reviewer.user_id,
                reason_code="instruction_no_personal_data",
            )
        )
    with pg_factory() as session, session.begin():
        service.delete(session, reviewer)
    with pg_factory() as session:
        assert session.get(InstructionDisposition, release_id).reviewer_id is None


def test_owner_deletion_purges_search_documents_but_keeps_quarantined_release(pg_factory, tmp_path):
    service = _coordinator(tmp_path)
    owner = _signed_up(pg_factory, "search-quarantine-owner@test.invalid")
    with pg_factory() as session, session.begin():
        for model in (CourseDraft, CourseRelease, CourseSearchDocument):
            model.__table__.create(session.connection(), checkfirst=True)
        draft = CourseDraft(
            tenant_id=owner.tenant_id,
            owner_id=owner.user_id,
            title="Synthetic",
            content={"modules": []},
        )
        session.add(draft)
        session.flush()
        release = CourseRelease(
            course_id=draft.id,
            tenant_id=owner.tenant_id,
            owner_id=owner.user_id,
            release_number=1,
            draft_revision=1,
            content_hash="0" * 64,
            snapshot={"modules": []},
        )
        session.add(release)
        session.flush()
        session.add(
            CourseSearchDocument(
                tenant_id=owner.tenant_id,
                course_id=draft.id,
                release_id=release.id,
                lesson_id=uuid4(),
                block_id=uuid4(),
                body="quarantined passage",
            )
        )
        release_id = release.id
    with pg_factory() as session, session.begin():
        service.delete(session, owner)
    with pg_factory() as session:
        assert session.get(CourseRelease, release_id) is not None
        assert (
            session.scalar(
                select(CourseSearchDocument).where(CourseSearchDocument.release_id == release_id)
            )
            is None
        )


def test_terminal_disposition_drops_subject_link(pg_factory):
    # A classified row keeps its decision but must not keep the link to the person who owned it.
    owner = _signed_up(pg_factory, "terminal-owner@test.invalid")
    operator = ActorContext(
        owner.user_id,
        owner.tenant_id,
        uuid4(),
        frozenset(),
        frozenset({"platform.operator"}),
    )
    release_id = uuid4()
    with pg_factory() as session, session.begin():
        InstructionDisposition.__table__.create(session.connection(), checkfirst=True)
        session.add(InstructionDisposition(release_id=release_id, subject_id=owner.user_id))
    with pg_factory() as session, session.begin():
        classify_instruction(session, operator, release_id, "takedown")
    with pg_factory() as session:
        row = session.get(InstructionDisposition, release_id)
        assert row.state == "takedown"
        assert row.subject_id != owner.user_id


def test_deleting_member_removes_ui_preferences(pg_factory, tmp_path):
    service = _coordinator(tmp_path)
    actor = _signed_up(pg_factory, "ui-prefs@test.invalid")
    other = _signed_up(pg_factory, "ui-prefs-other@test.invalid")
    with pg_factory() as session, session.begin():
        UiPreference.__table__.create(session.connection(), checkfirst=True)
        session.add_all(
            [
                UiPreference(user_id=actor.user_id, theme="dark"),
                UiPreference(user_id=other.user_id, theme="light"),
            ]
        )
    with pg_factory() as session, session.begin():
        service.delete(session, actor)
    with pg_factory() as session:
        remaining = [row.user_id for row in session.scalars(select(UiPreference))]
        assert remaining == [other.user_id]


def test_only_account_deletion_erases_audit_rows():
    # account-deletion call are the only places it may appear.
    root = Path(platform_package.__file__).parent
    referenced = sorted(
        path.relative_to(root).as_posix()
        for path in root.rglob("*.py")
        if "erase_member_audit_rows(" in path.read_text(encoding="utf-8")
    )
    assert referenced == ["agent/models.py", "operations/service.py"]
