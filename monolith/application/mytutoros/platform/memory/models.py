from datetime import date, datetime
from uuid import UUID, uuid4

from sqlalchemy import Date, DateTime, Integer, String, UniqueConstraint
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import Mapped, mapped_column

from mytutoros.platform.database import Base
from mytutoros.platform.identity.models import utcnow

CATEGORIES = ("profile", "preferences", "scope", "recent")
# "user" facts are what the learner stated; "noticed" facts the system saved on its own.
SOURCES = ("user", "noticed")
ONBOARDING_STATES = ("done", "skipped")


class MemoryPreference(Base):
    __tablename__ = "platform_memory_preferences"
    __table_args__ = (UniqueConstraint("tenant_id", "user_id"),)
    id: Mapped[UUID] = mapped_column(primary_key=True, default=uuid4)
    tenant_id: Mapped[UUID]
    user_id: Mapped[UUID]
    personalization: Mapped[bool] = mapped_column(default=True)
    # Null until the learner finishes or skips onboarding.
    onboarding_state: Mapped[str | None] = mapped_column(String(10), nullable=True)


class MemoryNote(Base):
    """One short note per learner per enrollment, written by the consolidation job (L2)."""

    __tablename__ = "platform_memory_notes"
    __table_args__ = (UniqueConstraint("tenant_id", "user_id", "enrollment_id"),)
    id: Mapped[UUID] = mapped_column(primary_key=True, default=uuid4)
    tenant_id: Mapped[UUID]
    user_id: Mapped[UUID] = mapped_column(index=True)
    # A plain id, like MemoryFact's owner ids: the note is deleted with the learner, not
    # with the enrollment it describes.
    enrollment_id: Mapped[UUID]
    text: Mapped[str] = mapped_column(String(2000))
    # The L1 rows the note was written from: a list of {"kind", "id"}.
    sources: Mapped[list] = mapped_column(JSONB)
    # A note the learner edited is never rewritten by the job.
    edited_by_user: Mapped[bool] = mapped_column(default=False)
    revision: Mapped[int] = mapped_column(Integer, default=1)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, onupdate=utcnow
    )


class MemoryConsolidation(Base):
    """One consolidation run per learner per day. The row is also the job's budget counter."""

    __tablename__ = "platform_memory_consolidations"
    __table_args__ = (UniqueConstraint("tenant_id", "user_id", "day"),)
    id: Mapped[UUID] = mapped_column(primary_key=True, default=uuid4)
    tenant_id: Mapped[UUID]
    user_id: Mapped[UUID] = mapped_column(index=True)
    day: Mapped[date] = mapped_column(Date)
    # queued, done, skipped or failed.
    state: Mapped[str] = mapped_column(String(10))
    # Newest evidence time this run covered; the next run starts after it.
    evidence_through: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    usage: Mapped[dict] = mapped_column(JSONB, default=dict)
    reason: Mapped[str | None] = mapped_column(String(40), nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)


class MemoryFact(Base):
    __tablename__ = "platform_memory_facts"
    id: Mapped[UUID] = mapped_column(primary_key=True, default=uuid4)
    tenant_id: Mapped[UUID] = mapped_column(index=True)
    user_id: Mapped[UUID] = mapped_column(index=True)
    category: Mapped[str] = mapped_column(String(30))
    source: Mapped[str] = mapped_column(String(10), default="user", server_default="user")
    text: Mapped[str] = mapped_column(String(2000))
    confidence: Mapped[float] = mapped_column(default=1.0)
    user_confirmed: Mapped[bool] = mapped_column(default=True)
    provenance: Mapped[dict] = mapped_column(JSONB)
    revision: Mapped[int] = mapped_column(Integer, default=1)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, onupdate=utcnow
    )
