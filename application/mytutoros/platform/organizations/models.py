from datetime import datetime
from uuid import UUID, uuid4

from sqlalchemy import DateTime, ForeignKey, String, UniqueConstraint
from sqlalchemy.orm import Mapped, mapped_column

from mytutoros.platform.database import Base
from mytutoros.platform.identity.models import utcnow


class Invitation(Base):
    __tablename__ = "platform_organization_invitations"
    id: Mapped[UUID] = mapped_column(primary_key=True, default=uuid4)
    tenant_id: Mapped[UUID] = mapped_column(ForeignKey("platform_tenants.id"))
    invited_by: Mapped[UUID] = mapped_column(ForeignKey("platform_users.id"))
    email: Mapped[str] = mapped_column(String(320))
    role: Mapped[str] = mapped_column(String(20))
    token_digest: Mapped[str] = mapped_column(String(64), unique=True)
    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    accepted_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    revoked_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))


class Group(Base):
    __tablename__ = "platform_organization_groups"
    id: Mapped[UUID] = mapped_column(primary_key=True, default=uuid4)
    tenant_id: Mapped[UUID] = mapped_column(ForeignKey("platform_tenants.id"), index=True)
    name: Mapped[str] = mapped_column(String(120))


class GroupMember(Base):
    __tablename__ = "platform_organization_group_members"
    __table_args__ = (UniqueConstraint("group_id", "user_id"),)
    id: Mapped[UUID] = mapped_column(primary_key=True, default=uuid4)
    group_id: Mapped[UUID] = mapped_column(ForeignKey("platform_organization_groups.id"))
    user_id: Mapped[UUID] = mapped_column(ForeignKey("platform_users.id"))
    revoked_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))


class LinkRedemption(Base):
    __tablename__ = "platform_share_link_redemptions"
    __table_args__ = (UniqueConstraint("grant_id", "user_id"),)
    id: Mapped[UUID] = mapped_column(primary_key=True, default=uuid4)
    grant_id: Mapped[UUID] = mapped_column(ForeignKey("platform_course_grants.id"))
    user_id: Mapped[UUID] = mapped_column(ForeignKey("platform_users.id"))


class LibraryItem(Base):
    __tablename__ = "platform_organization_library"
    __table_args__ = (UniqueConstraint("tenant_id", "release_id"),)
    id: Mapped[UUID] = mapped_column(primary_key=True, default=uuid4)
    tenant_id: Mapped[UUID] = mapped_column(ForeignKey("platform_tenants.id"), index=True)
    release_id: Mapped[UUID] = mapped_column(ForeignKey("platform_course_releases.id"))
    added_by: Mapped[UUID] = mapped_column(ForeignKey("platform_users.id"))


class Assignment(Base):
    __tablename__ = "platform_organization_assignments"
    id: Mapped[UUID] = mapped_column(primary_key=True, default=uuid4)
    tenant_id: Mapped[UUID] = mapped_column(ForeignKey("platform_tenants.id"), index=True)
    release_id: Mapped[UUID] = mapped_column(ForeignKey("platform_course_releases.id"))
    learner_id: Mapped[UUID] = mapped_column(ForeignKey("platform_users.id"))
    assigned_by: Mapped[UUID] = mapped_column(ForeignKey("platform_users.id"))
    due_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)
