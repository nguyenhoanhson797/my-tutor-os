from datetime import datetime
from uuid import UUID, uuid4

from sqlalchemy import (
    CheckConstraint,
    DateTime,
    ForeignKey,
    Integer,
    String,
    UniqueConstraint,
    Uuid,
)
from sqlalchemy.orm import Mapped, mapped_column

from mytutoros.platform.database import Base
from mytutoros.platform.identity.models import utcnow


class LearningPath(Base):
    """An ordered, publishable set of course releases owned by one author."""

    __tablename__ = "platform_learning_paths"
    __table_args__ = (
        CheckConstraint("revision > 0", name="path_positive_revision"),
        CheckConstraint("level IN ('beginner','intermediate','advanced')", name="path_level"),
        CheckConstraint("visibility IN ('private','unlisted','public')", name="path_visibility"),
    )
    id: Mapped[UUID] = mapped_column(Uuid, primary_key=True, default=uuid4)
    tenant_id: Mapped[UUID] = mapped_column(Uuid, index=True)
    owner_id: Mapped[UUID] = mapped_column(ForeignKey("platform_users.id"), index=True)
    title: Mapped[str] = mapped_column(String(200))
    description: Mapped[str] = mapped_column(String(20000), default="")
    cover_asset_id: Mapped[UUID | None] = mapped_column(Uuid, nullable=True)
    topic: Mapped[str] = mapped_column(String(80), default="")
    level: Mapped[str] = mapped_column(String(20), default="beginner")
    visibility: Mapped[str] = mapped_column(String(20), default="private")
    revision: Mapped[int] = mapped_column(Integer, default=1)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)


class LearningPathItem(Base):
    __tablename__ = "platform_learning_path_items"
    __table_args__ = (
        UniqueConstraint("path_id", "position", name="uq_path_item_position"),
        UniqueConstraint("path_id", "release_id", name="uq_path_item_release"),
        CheckConstraint("position >= 0", name="path_item_position"),
    )
    id: Mapped[UUID] = mapped_column(Uuid, primary_key=True, default=uuid4)
    path_id: Mapped[UUID] = mapped_column(
        ForeignKey("platform_learning_paths.id", ondelete="CASCADE"), index=True
    )
    position: Mapped[int] = mapped_column(Integer)
    release_id: Mapped[UUID] = mapped_column(ForeignKey("platform_course_releases.id"))
    note: Mapped[str | None] = mapped_column(String(500), nullable=True)


class LearningPathFollow(Base):
    __tablename__ = "platform_learning_path_follows"
    __table_args__ = (UniqueConstraint("path_id", "user_id"),)
    id: Mapped[UUID] = mapped_column(Uuid, primary_key=True, default=uuid4)
    path_id: Mapped[UUID] = mapped_column(
        ForeignKey("platform_learning_paths.id", ondelete="CASCADE"), index=True
    )
    tenant_id: Mapped[UUID] = mapped_column(Uuid, index=True)
    user_id: Mapped[UUID] = mapped_column(ForeignKey("platform_users.id"), index=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)
