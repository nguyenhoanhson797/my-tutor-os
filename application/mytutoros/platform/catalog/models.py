from datetime import datetime
from uuid import UUID, uuid4

from sqlalchemy import (
    Boolean,
    CheckConstraint,
    DateTime,
    Float,
    ForeignKey,
    Index,
    Integer,
    String,
    UniqueConstraint,
    Uuid,
)
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import Mapped, mapped_column

from mytutoros.platform.database import Base
from mytutoros.platform.identity.models import utcnow


class CatalogListing(Base):
    __tablename__ = "platform_catalog_listings"
    __table_args__ = (
        UniqueConstraint("release_id"),
        UniqueConstraint("path_id"),
        CheckConstraint(
            "state IN ('pending','approved','rejected','suspended','appealed','removed')",
            name="catalog_listing_state",
        ),
        CheckConstraint("kind IN ('course','path')", name="catalog_listing_kind"),
        Index("ix_platform_catalog_listings_tenant_created", "tenant_id", "created_at"),
        Index("ix_platform_catalog_listings_creator_created", "creator_id", "created_at"),
    )
    id: Mapped[UUID] = mapped_column(Uuid, primary_key=True, default=uuid4)
    # Exactly one of release_id and path_id is set. Services enforce the pairing and the kind.
    release_id: Mapped[UUID | None] = mapped_column(ForeignKey("platform_course_releases.id"))
    path_id: Mapped[UUID | None] = mapped_column(Uuid, nullable=True)
    kind: Mapped[str] = mapped_column(String(10), default="course", server_default="course")
    tenant_id: Mapped[UUID] = mapped_column(Uuid, index=True)
    creator_id: Mapped[UUID] = mapped_column(ForeignKey("platform_users.id"), index=True)
    title: Mapped[str] = mapped_column(String(1000))
    description: Mapped[str] = mapped_column(String(20000))
    category: Mapped[str] = mapped_column(String(80))
    language: Mapped[str] = mapped_column(String(20))
    topic: Mapped[str | None] = mapped_column(String(80))
    level: Mapped[str | None] = mapped_column(String(20))
    duration_minutes: Mapped[int | None] = mapped_column(Integer)
    cover_url: Mapped[str | None] = mapped_column(String(500))
    module_count: Mapped[int] = mapped_column(Integer, default=0)
    lesson_count: Mapped[int] = mapped_column(Integer, default=0)
    assessment_count: Mapped[int] = mapped_column(Integer, default=0)
    rating_avg: Mapped[float | None] = mapped_column(Float)
    rating_count: Mapped[int] = mapped_column(Integer, default=0)
    state: Mapped[str] = mapped_column(String(20), default="pending", index=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)


class CatalogReview(Base):
    __tablename__ = "platform_catalog_reviews"
    __table_args__ = (
        UniqueConstraint("listing_id", "reviewer_id"),
        CheckConstraint("rating >= 1 AND rating <= 5", name="catalog_review_rating"),
    )
    id: Mapped[UUID] = mapped_column(Uuid, primary_key=True, default=uuid4)
    listing_id: Mapped[UUID] = mapped_column(
        ForeignKey("platform_catalog_listings.id", ondelete="CASCADE")
    )
    reviewer_id: Mapped[UUID] = mapped_column(ForeignKey("platform_users.id"))
    enrollment_id: Mapped[UUID] = mapped_column(ForeignKey("platform_learning_enrollments.id"))
    rating: Mapped[int] = mapped_column(Integer)
    text: Mapped[str] = mapped_column(String(2000))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)


class FeaturedListing(Base):
    """An operator-curated, globally ordered shortcut to an approved listing."""

    __tablename__ = "platform_catalog_featured"
    __table_args__ = (UniqueConstraint("listing_id"),)
    id: Mapped[UUID] = mapped_column(Uuid, primary_key=True, default=uuid4)
    listing_id: Mapped[UUID] = mapped_column(
        ForeignKey("platform_catalog_listings.id", ondelete="CASCADE"), index=True
    )
    position: Mapped[int] = mapped_column(Integer, default=0, index=True)
    created_by: Mapped[UUID] = mapped_column(ForeignKey("platform_users.id"))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)


class CatalogCollection(Base):
    """An operator-curated, publishable group of approved listings."""

    __tablename__ = "platform_catalog_collections"
    __table_args__ = (
        UniqueConstraint("slug"),
        CheckConstraint("position >= 0", name="catalog_collection_position"),
    )
    id: Mapped[UUID] = mapped_column(Uuid, primary_key=True, default=uuid4)
    slug: Mapped[str] = mapped_column(String(80))
    title: Mapped[str] = mapped_column(String(200))
    description: Mapped[str] = mapped_column(String(5000), default="")
    cover_url: Mapped[str | None] = mapped_column(String(500))
    published: Mapped[bool] = mapped_column(Boolean, default=False, index=True)
    position: Mapped[int] = mapped_column(Integer, default=0, index=True)
    created_by: Mapped[UUID] = mapped_column(ForeignKey("platform_users.id"))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)


class CatalogCollectionItem(Base):
    __tablename__ = "platform_catalog_collection_items"
    __table_args__ = (
        UniqueConstraint("collection_id", "listing_id", name="uq_collection_item_listing"),
        UniqueConstraint("collection_id", "position", name="uq_collection_item_position"),
    )
    id: Mapped[UUID] = mapped_column(Uuid, primary_key=True, default=uuid4)
    collection_id: Mapped[UUID] = mapped_column(
        ForeignKey("platform_catalog_collections.id", ondelete="CASCADE"), index=True
    )
    listing_id: Mapped[UUID] = mapped_column(
        ForeignKey("platform_catalog_listings.id", ondelete="CASCADE")
    )
    position: Mapped[int] = mapped_column(Integer)


class OrganizationProfile(Base):
    """Public profile for an organization tenant. One row per tenant."""

    __tablename__ = "platform_organization_profiles"
    __table_args__ = (UniqueConstraint("tenant_id"), UniqueConstraint("slug"))
    id: Mapped[UUID] = mapped_column(Uuid, primary_key=True, default=uuid4)
    tenant_id: Mapped[UUID] = mapped_column(
        ForeignKey("platform_tenants.id", ondelete="CASCADE"), index=True
    )
    slug: Mapped[str] = mapped_column(String(80))
    display_name: Mapped[str] = mapped_column(String(120))
    description: Mapped[str] = mapped_column(String(5000), default="")
    website_url: Mapped[str | None] = mapped_column(String(500))
    published: Mapped[bool] = mapped_column(Boolean, default=False, index=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)


class CatalogCurationAudit(Base):
    """One durable row per operator curation write. Not tied to a single listing."""

    __tablename__ = "platform_catalog_curation_audit"
    id: Mapped[UUID] = mapped_column(Uuid, primary_key=True, default=uuid4)
    actor_id: Mapped[UUID] = mapped_column(ForeignKey("platform_users.id"), index=True)
    action: Mapped[str] = mapped_column(String(40))
    entity_kind: Mapped[str] = mapped_column(String(20))
    entity_id: Mapped[UUID | None] = mapped_column(Uuid, nullable=True)
    detail: Mapped[dict] = mapped_column(JSONB, default=dict)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)
