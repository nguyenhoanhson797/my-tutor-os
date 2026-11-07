from datetime import datetime
from uuid import UUID, uuid4

from sqlalchemy import CheckConstraint, DateTime, ForeignKey, String
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import Mapped, mapped_column

from mytutoros.platform.database import Base
from mytutoros.platform.identity.models import utcnow


class CourseGrant(Base):
    __tablename__ = "platform_course_grants"
    __table_args__ = (
        CheckConstraint(
            "scope IN ('user','organization','group','unlisted','public')", name="grant_scope"
        ),
    )
    id: Mapped[UUID] = mapped_column(primary_key=True, default=uuid4)
    course_id: Mapped[UUID] = mapped_column(ForeignKey("platform_courses.id"), index=True)
    source_tenant_id: Mapped[UUID] = mapped_column(ForeignKey("platform_tenants.id"))
    created_by: Mapped[UUID] = mapped_column(ForeignKey("platform_users.id"))
    scope: Mapped[str] = mapped_column(String(20))
    target_id: Mapped[UUID | None] = mapped_column()
    token_digest: Mapped[str | None] = mapped_column(String(64), unique=True)
    actions: Mapped[list] = mapped_column(JSONB)
    expires_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    revoked_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)


class CourseInvite(Base):
    __tablename__ = "platform_course_invites"
    id: Mapped[UUID] = mapped_column(primary_key=True, default=uuid4)
    course_id: Mapped[UUID] = mapped_column(ForeignKey("platform_courses.id"), index=True)
    source_tenant_id: Mapped[UUID] = mapped_column(ForeignKey("platform_tenants.id"))
    created_by: Mapped[UUID] = mapped_column(ForeignKey("platform_users.id"))
    invited_email: Mapped[str] = mapped_column(String(320))
    token_digest: Mapped[str | None] = mapped_column(String(64), unique=True)
    actions: Mapped[list] = mapped_column(JSONB)
    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    accepted_by: Mapped[UUID | None] = mapped_column(ForeignKey("platform_users.id"))
    accepted_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    revoked_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)
