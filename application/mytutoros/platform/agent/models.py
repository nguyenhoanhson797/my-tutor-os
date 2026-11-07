from datetime import datetime
from uuid import UUID, uuid4

from sqlalchemy import (
    CheckConstraint,
    DateTime,
    ForeignKey,
    Index,
    Integer,
    PrimaryKeyConstraint,
    String,
    UniqueConstraint,
)
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import Mapped, mapped_column

from mytutoros.platform.database import Base
from mytutoros.platform.identity.models import utcnow


class AgentTask(Base):
    __tablename__ = "platform_agent_tasks"
    __table_args__ = (
        UniqueConstraint("job_id"),
        Index("ix_platform_agent_tasks_user_created", "tenant_id", "user_id", "created_at"),
    )
    id: Mapped[UUID] = mapped_column(primary_key=True, default=uuid4)
    tenant_id: Mapped[UUID] = mapped_column(ForeignKey("platform_tenants.id"), index=True)
    user_id: Mapped[UUID] = mapped_column(ForeignKey("platform_users.id"), index=True)
    job_id: Mapped[UUID] = mapped_column(ForeignKey("platform_jobs.id"), index=True)
    task_type: Mapped[str] = mapped_column(String(30))
    inputs: Mapped[dict] = mapped_column(JSONB)
    output: Mapped[dict | None] = mapped_column(JSONB)
    usage: Mapped[dict | None] = mapped_column(JSONB)
    provenance: Mapped[dict | None] = mapped_column(JSONB)
    # Plain column, no foreign key: tasks are created standalone in tests and the
    # conversation row is ensured in the same transaction by start_task. Legacy rows
    # carry the id only in inputs; migration 0020 backfills the column from there.
    conversation_id: Mapped[UUID | None] = mapped_column(nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)


class AgentConversation(Base):
    """One builder conversation: the ordered set of a person's tasks that share an id.

    The primary key includes the owner on purpose: the identifier is client-visible and
    every conversation query is scoped to one person, so the same identifier used by
    another account names a different conversation, exactly as the task-input queries
    always behaved.
    """

    __tablename__ = "platform_agent_conversations"
    __table_args__ = (
        PrimaryKeyConstraint("id", "tenant_id", "user_id"),
        Index(
            "ix_platform_agent_conversations_owner_kind",
            "tenant_id",
            "user_id",
            "kind",
            "created_at",
        ),
    )
    id: Mapped[UUID] = mapped_column()
    tenant_id: Mapped[UUID] = mapped_column(ForeignKey("platform_tenants.id"))
    user_id: Mapped[UUID] = mapped_column(ForeignKey("platform_users.id"))
    # The surface that owns the conversation, such as "home" for the learner landing chat.
    # Null for conversations created before the column existed.
    kind: Mapped[str | None] = mapped_column(String(20), nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)


class DraftProposal(Base):
    """Staged draft operations from one write task, applied only after an explicit accept.

    The proposal's durable identity is the task that produced it: the primary key is that
    task's id, which is the id the API lists and resolves. ``ops`` holds the staged draft
    operations; ``accepted_op_indexes`` records the selection an accept applied.

    ``id``/``task_id`` carry no foreign key, like ``CatalogListing.path_id``: account
    deletion removes proposals with their tasks before the tasks themselves, and the
    task table is created standalone in tests. ``author_id`` and ``course_id`` keep
    theirs, so the deletion inventory still reaches this table through the author.
    """

    __tablename__ = "platform_draft_proposals"
    __table_args__ = (
        CheckConstraint(
            "status IN ('pending','accepted','partially_accepted','discarded','stale')",
            name="draft_proposal_status",
        ),
    )
    id: Mapped[UUID] = mapped_column(primary_key=True)
    task_id: Mapped[UUID] = mapped_column(index=True)
    tenant_id: Mapped[UUID] = mapped_column(ForeignKey("platform_tenants.id"))
    course_id: Mapped[UUID] = mapped_column(ForeignKey("platform_courses.id"), index=True)
    author_id: Mapped[UUID] = mapped_column(ForeignKey("platform_users.id"))
    base_revision: Mapped[int] = mapped_column(Integer)
    ops: Mapped[list] = mapped_column(JSONB)
    summary: Mapped[str] = mapped_column(String(2000), default="")
    status: Mapped[str] = mapped_column(String(20), default="pending")
    accepted_op_indexes: Mapped[list | None] = mapped_column(JSONB, nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)
