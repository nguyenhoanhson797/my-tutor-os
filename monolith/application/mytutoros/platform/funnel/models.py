from datetime import datetime
from uuid import UUID, uuid4

from sqlalchemy import CheckConstraint, DateTime, ForeignKey, String
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import Mapped, mapped_column

from mytutoros.platform.database import Base
from mytutoros.platform.identity.models import utcnow


class FunnelEvent(Base):
    """One page-level event. Append-only: nothing updates or deletes a row in place.

    ``user_id`` is nullable because the funnel starts before any account exists — the
    signup screen is exactly where drop-off matters. ``event_type`` is pinned by the
    CHECK to the names in ``funnel.service.FUNNEL_EVENT_TYPES``.
    """

    __tablename__ = "platform_funnel_events"
    __table_args__ = (CheckConstraint("event_type IN ('page_view')", name="ck_funnel_events_type"),)
    id: Mapped[UUID] = mapped_column(primary_key=True, default=uuid4)
    occurred_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, index=True
    )
    user_id: Mapped[UUID | None] = mapped_column(ForeignKey("platform_users.id"), index=True)
    visit_id: Mapped[str | None] = mapped_column(String(64), index=True)
    screen: Mapped[str] = mapped_column(String(120))
    event_type: Mapped[str] = mapped_column(String(40))
    props: Mapped[dict] = mapped_column(JSONB, default=dict)
