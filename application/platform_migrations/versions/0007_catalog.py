"""Curated release listings, verified reviews and moderation audit."""

from alembic import op

revision = "0007_catalog"
down_revision = "0006_agent"
branch_labels = None
depends_on = None


def upgrade():
    from mytutoros.platform.catalog.models import CatalogListing, CatalogReview
    from mytutoros.platform.moderation.models import ModerationAudit, ModerationReport

    for model in (CatalogListing, CatalogReview, ModerationReport, ModerationAudit):
        model.__table__.create(op.get_bind(), checkfirst=False)


def downgrade():
    for name in (
        "platform_moderation_audit",
        "platform_moderation_reports",
        "platform_catalog_reviews",
        "platform_catalog_listings",
    ):
        op.drop_table(name)
