"""Resource grants, organization libraries and course package results."""

from alembic import op

revision = "0004_sharing"
down_revision = "0003_learning"
branch_labels = None
depends_on = None


def upgrade():
    from mytutoros.platform.organizations.models import (
        Assignment,
        Group,
        GroupMember,
        Invitation,
        LibraryItem,
        LinkRedemption,
    )
    from mytutoros.platform.portability.models import ImportedAssetLicense, PackageResult
    from mytutoros.platform.sharing.models import CourseGrant

    for model in (
        CourseGrant,
        Invitation,
        Group,
        GroupMember,
        LinkRedemption,
        LibraryItem,
        Assignment,
        PackageResult,
        ImportedAssetLicense,
    ):
        model.__table__.create(op.get_bind(), checkfirst=False)


def downgrade():
    for name in (
        "platform_imported_asset_licenses",
        "platform_package_results",
        "platform_organization_assignments",
        "platform_organization_library",
        "platform_share_link_redemptions",
        "platform_organization_group_members",
        "platform_organization_groups",
        "platform_organization_invitations",
        "platform_course_grants",
    ):
        op.drop_table(name)
