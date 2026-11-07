from datetime import datetime
from uuid import UUID, uuid4

from sqlalchemy import CheckConstraint, DateTime, ForeignKey, String, Uuid, event
from sqlalchemy.orm import Mapped, mapped_column

from mytutoros.platform.database import Base
from mytutoros.platform.identity.models import utcnow


class ModerationReport(Base):
    __tablename__ = "platform_moderation_reports"
    __table_args__ = (
        CheckConstraint("state IN ('open','dismissed','actioned')", name="moderation_report_state"),
    )
    id: Mapped[UUID] = mapped_column(Uuid, primary_key=True, default=uuid4)
    listing_id: Mapped[UUID] = mapped_column(ForeignKey("platform_catalog_listings.id"))
    reporter_id: Mapped[UUID] = mapped_column(ForeignKey("platform_users.id"))
    tenant_id: Mapped[UUID] = mapped_column(Uuid)
    reason: Mapped[str] = mapped_column(String(40))
    description: Mapped[str] = mapped_column(String(2000))
    state: Mapped[str] = mapped_column(String(20), default="open")
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)


class ModerationAudit(Base):
    __tablename__ = "platform_moderation_audit"
    id: Mapped[UUID] = mapped_column(Uuid, primary_key=True, default=uuid4)
    listing_id: Mapped[UUID] = mapped_column(ForeignKey("platform_catalog_listings.id"))
    actor_id: Mapped[UUID] = mapped_column(Uuid)
    action: Mapped[str] = mapped_column(String(40))
    reason: Mapped[str] = mapped_column(String(2000))
    previous_state: Mapped[str] = mapped_column(String(20))
    new_state: Mapped[str] = mapped_column(String(20))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)


def _reject_audit_update(mapper, connection, target):
    raise ValueError("Moderation audit events are immutable")


event.listen(ModerationAudit, "before_update", _reject_audit_update)
