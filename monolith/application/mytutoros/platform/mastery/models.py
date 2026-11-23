from datetime import datetime
from uuid import UUID, uuid4

from sqlalchemy import DateTime, String, UniqueConstraint
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import Mapped, mapped_column

from mytutoros.platform.database import Base
from mytutoros.platform.identity.models import utcnow


class Evidence(Base):
    __tablename__ = "platform_mastery_evidence"
    __table_args__ = (UniqueConstraint("event_id"),)
    id: Mapped[UUID] = mapped_column(primary_key=True, default=uuid4)
    tenant_id: Mapped[UUID] = mapped_column(index=True)
    user_id: Mapped[UUID] = mapped_column(index=True)
    event_id: Mapped[UUID]
    enrollment_id: Mapped[UUID]
    release_id: Mapped[UUID]
    lesson_id: Mapped[UUID]
    kind: Mapped[str] = mapped_column(String(30))
    source_id: Mapped[UUID]
    score: Mapped[float | None] = mapped_column(nullable=True)
    provenance: Mapped[dict] = mapped_column(JSONB)
    occurred_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)
