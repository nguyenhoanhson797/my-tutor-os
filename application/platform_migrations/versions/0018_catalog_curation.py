"""Featured listings, curated collections and organization public profiles.

The curation tables carry no tenant column for featured items or collections because the
marketplace is global. Organization profiles are keyed to an organization tenant and are only
public while ``published``.
"""

from alembic import op

revision = "0018_catalog_curation"
down_revision = "0017_catalog_listing_fields"
branch_labels = None
depends_on = None


def upgrade():
    from mytutoros.platform.catalog.models import (
        CatalogCollection,
        CatalogCollectionItem,
        CatalogCurationAudit,
        FeaturedListing,
        OrganizationProfile,
    )

    for model in (
        OrganizationProfile,
        FeaturedListing,
        CatalogCollection,
        CatalogCollectionItem,
        CatalogCurationAudit,
    ):
        model.__table__.create(op.get_bind(), checkfirst=True)


def downgrade():
    from mytutoros.platform.catalog.models import (
        CatalogCollection,
        CatalogCollectionItem,
        CatalogCurationAudit,
        FeaturedListing,
        OrganizationProfile,
    )

    for model in (
        CatalogCurationAudit,
        CatalogCollectionItem,
        CatalogCollection,
        FeaturedListing,
        OrganizationProfile,
    ):
        model.__table__.drop(op.get_bind(), checkfirst=True)
