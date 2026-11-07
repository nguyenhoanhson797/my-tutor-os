from datetime import datetime
from uuid import UUID, uuid4

from sqlalchemy import DateTime, ForeignKey, String
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import Mapped, mapped_column

from mytutoros.platform.database import Base
from mytutoros.platform.identity.models import utcnow


class PackageResult(Base):
    __tablename__ = "platform_package_results"
    id: Mapped[UUID] = mapped_column(primary_key=True, default=uuid4)
    job_id: Mapped[UUID] = mapped_column(ForeignKey("platform_jobs.id"), unique=True)
    tenant_id: Mapped[UUID] = mapped_column(ForeignKey("platform_tenants.id"))
    actor_id: Mapped[UUID] = mapped_column(ForeignKey("platform_users.id"))
    operation: Mapped[str] = mapped_column(String(20))
    source_id: Mapped[UUID] = mapped_column()
    object_key: Mapped[str | None] = mapped_column(String(256))
    report: Mapped[dict] = mapped_column(JSONB)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)


class ImportedAssetLicense(Base):
    __tablename__ = "platform_imported_asset_licenses"
    asset_id: Mapped[UUID] = mapped_column(ForeignKey("platform_assets.id"), primary_key=True)
    license: Mapped[dict] = mapped_column(JSONB)
    provenance: Mapped[dict] = mapped_column(JSONB)
