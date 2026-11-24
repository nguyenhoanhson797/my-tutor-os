"""Learner-view text of a published release, one row per block, ready for full-text search.

Rows are written by the ``course.release_published.v1`` consumer, never by a request. ``body``
is built from the release snapshot (which already has answer keys stripped) through a key
whitelist, so an answer or explanation cannot reach the index by accident. ``tsv`` is a stored
generated column, so the GIN index is maintained by PostgreSQL and never drifts.
"""

from datetime import datetime
from uuid import UUID, uuid4

from sqlalchemy import Computed, DateTime, Text, UniqueConstraint
from sqlalchemy.dialects.postgresql import TSVECTOR
from sqlalchemy.orm import Mapped, mapped_column

from mytutoros.platform.database import Base
from mytutoros.platform.identity.models import utcnow


class CourseSearchDocument(Base):
    __tablename__ = "platform_course_search_documents"
    __table_args__ = (
        UniqueConstraint("release_id", "block_id", name="uq_course_search_release_block"),
    )
    id: Mapped[UUID] = mapped_column(primary_key=True, default=uuid4)
    tenant_id: Mapped[UUID] = mapped_column(index=True)
    course_id: Mapped[UUID] = mapped_column(index=True)
    release_id: Mapped[UUID] = mapped_column(index=True)
    lesson_id: Mapped[UUID]
    block_id: Mapped[UUID]
    body: Mapped[str] = mapped_column(Text)
    tsv: Mapped[str] = mapped_column(
        TSVECTOR, Computed("to_tsvector('english', body)", persisted=True)
    )
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)
