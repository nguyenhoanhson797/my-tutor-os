from datetime import datetime, timezone
from uuid import UUID, uuid4

from sqlalchemy import (
    CheckConstraint,
    DateTime,
    Float,
    ForeignKey,
    Index,
    Integer,
    String,
    UniqueConstraint,
    Uuid,
    event,
)
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import Mapped, mapped_column

from mytutoros.platform.database import Base


def utcnow():
    return datetime.now(timezone.utc)


class Enrollment(Base):
    __tablename__ = "platform_learning_enrollments"
    __table_args__ = (UniqueConstraint("tenant_id", "learner_id", "release_id"),)
    id: Mapped[UUID] = mapped_column(Uuid, primary_key=True, default=uuid4)
    tenant_id: Mapped[UUID] = mapped_column(Uuid, index=True)
    learner_id: Mapped[UUID] = mapped_column(Uuid, index=True)
    course_id: Mapped[UUID] = mapped_column(Uuid)
    release_id: Mapped[UUID] = mapped_column(Uuid, ForeignKey("platform_course_releases.id"))
    status: Mapped[str] = mapped_column(String(20), default="active")
    resume_lesson_id: Mapped[UUID | None] = mapped_column(Uuid, nullable=True)
    completed_lesson_ids: Mapped[list] = mapped_column(JSONB, default=list)
    progress_percent: Mapped[float] = mapped_column(Float, default=0)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)


class LessonProgress(Base):
    __tablename__ = "platform_learning_progress"
    __table_args__ = (UniqueConstraint("enrollment_id", "release_id", "lesson_id"),)
    id: Mapped[UUID] = mapped_column(Uuid, primary_key=True, default=uuid4)
    enrollment_id: Mapped[UUID] = mapped_column(
        Uuid, ForeignKey("platform_learning_enrollments.id", ondelete="CASCADE")
    )
    release_id: Mapped[UUID] = mapped_column(Uuid)
    lesson_id: Mapped[UUID] = mapped_column(Uuid)
    completed_block_ids: Mapped[list] = mapped_column(JSONB, default=list)
    practice_state: Mapped[dict] = mapped_column(JSONB, default=dict)
    resume_block_id: Mapped[UUID | None] = mapped_column(Uuid, nullable=True)
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, onupdate=utcnow
    )


class Attempt(Base):
    __tablename__ = "platform_learning_attempts"
    __table_args__ = (
        UniqueConstraint("enrollment_id", "release_id", "block_id", "attempt_number"),
    )
    id: Mapped[UUID] = mapped_column(Uuid, primary_key=True, default=uuid4)
    enrollment_id: Mapped[UUID] = mapped_column(
        Uuid, ForeignKey("platform_learning_enrollments.id", ondelete="CASCADE")
    )
    release_id: Mapped[UUID] = mapped_column(Uuid)
    lesson_id: Mapped[UUID] = mapped_column(Uuid)
    block_id: Mapped[UUID] = mapped_column(Uuid)
    attempt_number: Mapped[int] = mapped_column(Integer)
    response: Mapped[dict] = mapped_column(JSONB)
    score: Mapped[float] = mapped_column(Float)
    max_score: Mapped[float] = mapped_column(Float)
    passed: Mapped[bool]
    feedback: Mapped[dict] = mapped_column(JSONB)
    submitted_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)


class LearnerQuiz(Base):
    """A quiz a learner was shown in chat: the card's questions and the server-side answer keys.

    The card the client receives is derived from ``questions`` with the key removed; grading reads
    the same row under the learner's own actor, so a quiz id can only name a quiz that actor was
    given. ``questions`` holds one dict per question: id, kind, prompt, options (choice only),
    source_block_id, and ``key`` (never sent to the client).
    """

    __tablename__ = "platform_learning_quizzes"
    id: Mapped[UUID] = mapped_column(Uuid, primary_key=True, default=uuid4)
    tenant_id: Mapped[UUID] = mapped_column(Uuid, index=True)
    learner_id: Mapped[UUID] = mapped_column(Uuid, index=True)
    enrollment_id: Mapped[UUID] = mapped_column(
        Uuid, ForeignKey("platform_learning_enrollments.id", ondelete="CASCADE"), index=True
    )
    release_id: Mapped[UUID] = mapped_column(Uuid)
    lesson_id: Mapped[UUID] = mapped_column(Uuid)
    lesson_title: Mapped[str] = mapped_column(String(400), default="")
    questions: Mapped[list] = mapped_column(JSONB, default=list)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)
    graded_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)


class PrivateNote(Base):
    __tablename__ = "platform_learning_notes"
    __table_args__ = (UniqueConstraint("enrollment_id", "release_id", "block_id"),)
    id: Mapped[UUID] = mapped_column(Uuid, primary_key=True, default=uuid4)
    enrollment_id: Mapped[UUID] = mapped_column(
        Uuid, ForeignKey("platform_learning_enrollments.id", ondelete="CASCADE")
    )
    release_id: Mapped[UUID] = mapped_column(Uuid)
    block_id: Mapped[UUID] = mapped_column(Uuid)
    content: Mapped[dict] = mapped_column(JSONB, default=dict)
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, onupdate=utcnow
    )


class LearningCommand(Base):
    __tablename__ = "platform_learning_commands"
    __table_args__ = (UniqueConstraint("tenant_id", "actor_id", "operation", "idempotency_key"),)
    id: Mapped[UUID] = mapped_column(Uuid, primary_key=True, default=uuid4)
    tenant_id: Mapped[UUID] = mapped_column(Uuid)
    actor_id: Mapped[UUID] = mapped_column(Uuid)
    operation: Mapped[str] = mapped_column(String(50))
    idempotency_key: Mapped[str] = mapped_column(String(200))
    request_digest: Mapped[str] = mapped_column(String(64))
    result: Mapped[dict] = mapped_column(JSONB)


class LearningActivity(Base):
    """One row per completed block or submitted attempt. Drives the streak and weekly return."""

    __tablename__ = "platform_learning_activity"
    __table_args__ = (
        CheckConstraint("kind IN ('block', 'attempt')", name="ck_platform_learning_activity_kind"),
        Index("ix_platform_learning_activity_learner_occurred", "learner_id", "occurred_at"),
    )
    id: Mapped[UUID] = mapped_column(Uuid, primary_key=True, default=uuid4)
    tenant_id: Mapped[UUID] = mapped_column(Uuid, index=True)
    learner_id: Mapped[UUID] = mapped_column(Uuid)
    enrollment_id: Mapped[UUID] = mapped_column(
        Uuid, ForeignKey("platform_learning_enrollments.id", ondelete="CASCADE")
    )
    kind: Mapped[str] = mapped_column(String(10))
    occurred_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)


def _reject_attempt_update(mapper, connection, target):
    raise ValueError("Learning attempts are immutable")


event.listen(Attempt, "before_update", _reject_attempt_update)
