from datetime import datetime, timezone
from uuid import UUID, uuid4

from sqlalchemy import (
    CheckConstraint,
    DateTime,
    ForeignKey,
    Integer,
    String,
    UniqueConstraint,
    event,
)
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.dialects.postgresql import UUID as PGUUID
from sqlalchemy.orm import Mapped, mapped_column

from mytutoros.platform.database import Base


def utcnow():
    return datetime.now(timezone.utc)


class CourseDraft(Base):
    __tablename__ = "platform_courses"
    __table_args__ = (
        CheckConstraint("revision > 0", name="positive_revision"),
        CheckConstraint("level IN ('beginner','intermediate','advanced')", name="course_level"),
        CheckConstraint("visibility IN ('private','unlisted','public')", name="course_visibility"),
    )
    id: Mapped[UUID] = mapped_column(PGUUID(as_uuid=True), primary_key=True, default=uuid4)
    tenant_id: Mapped[UUID] = mapped_column(PGUUID(as_uuid=True), index=True)
    owner_id: Mapped[UUID] = mapped_column(PGUUID(as_uuid=True), index=True)
    revision: Mapped[int] = mapped_column(Integer, default=1)
    title: Mapped[str] = mapped_column(String(1000))
    description: Mapped[str] = mapped_column(String(20000), default="")
    topic: Mapped[str] = mapped_column(String(60), default="")
    level: Mapped[str] = mapped_column(String(20), default="beginner")
    language: Mapped[str] = mapped_column(String(20), default="en")
    visibility: Mapped[str] = mapped_column(String(20), default="private")
    cover_asset_id: Mapped[UUID | None] = mapped_column(PGUUID(as_uuid=True), default=None)
    content: Mapped[dict] = mapped_column(JSONB)
    imported: Mapped[bool] = mapped_column(default=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)


class CourseRelease(Base):
    __tablename__ = "platform_course_releases"
    __table_args__ = (
        UniqueConstraint("course_id", "release_number", name="uq_course_release_number"),
        UniqueConstraint("course_id", "draft_revision", name="uq_course_release_revision"),
        CheckConstraint("release_number > 0", name="positive_release_number"),
    )
    id: Mapped[UUID] = mapped_column(PGUUID(as_uuid=True), primary_key=True, default=uuid4)
    course_id: Mapped[UUID] = mapped_column(ForeignKey("platform_courses.id"), index=True)
    tenant_id: Mapped[UUID] = mapped_column(PGUUID(as_uuid=True), index=True)
    owner_id: Mapped[UUID] = mapped_column(PGUUID(as_uuid=True))
    release_number: Mapped[int] = mapped_column(Integer)
    draft_revision: Mapped[int] = mapped_column(Integer)
    content_hash: Mapped[str] = mapped_column(String(64))
    snapshot: Mapped[dict] = mapped_column(JSONB)
    published_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)


class ReleaseAnswer(Base):
    __tablename__ = "platform_release_answers"
    __table_args__ = (UniqueConstraint("release_id", "block_id"),)
    id: Mapped[UUID] = mapped_column(PGUUID(as_uuid=True), primary_key=True, default=uuid4)
    release_id: Mapped[UUID] = mapped_column(
        ForeignKey("platform_course_releases.id", ondelete="CASCADE"), index=True
    )
    lesson_id: Mapped[UUID] = mapped_column(PGUUID(as_uuid=True))
    block_id: Mapped[UUID] = mapped_column(PGUUID(as_uuid=True))
    protected_data: Mapped[dict] = mapped_column(JSONB)


def _reject_update(mapper, connection, target):
    raise ValueError("Published release content is immutable")


event.listen(CourseRelease, "before_update", _reject_update)
event.listen(ReleaseAnswer, "before_update", _reject_update)
