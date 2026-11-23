"""Learning paths and path listings on the catalog.

Paths are an ordered list of course releases. A catalog listing can now point at a course
release (``kind='course'``) or at a path (``kind='path'``); exactly one source column is set.

Downgrade removes path listings before restoring ``release_id`` NOT NULL. A path listing has
no release to downgrade to, so it and its moderation/curation references are deleted.
"""

from alembic import op
import sqlalchemy as sa

revision = "0019_learning_paths"
down_revision = "0018_catalog_curation"
branch_labels = None
depends_on = None

LISTINGS = "platform_catalog_listings"
KIND_CHECK = "kind IN ('course','path')"
DEPENDENTS = (
    "platform_catalog_collection_items",
    "platform_catalog_featured",
    "platform_moderation_reports",
    "platform_moderation_audit",
    "platform_catalog_reviews",
)


def _columns(bind):
    return {column["name"] for column in sa.inspect(bind).get_columns(LISTINGS)}


def _has_unique(bind, column):
    return any(
        constraint.get("column_names") == [column]
        for constraint in sa.inspect(bind).get_unique_constraints(LISTINGS)
    )


def _kind_check(bind):
    return next(
        (
            constraint["name"]
            for constraint in sa.inspect(bind).get_check_constraints(LISTINGS)
            if "kind" in (constraint.get("sqltext") or "").lower()
            and "course" in (constraint.get("sqltext") or "").lower()
        ),
        None,
    )


def upgrade():
    from mytutoros.platform.paths.models import (
        LearningPath,
        LearningPathFollow,
        LearningPathItem,
    )

    bind = op.get_bind()
    for model in (LearningPath, LearningPathItem, LearningPathFollow):
        model.__table__.create(bind, checkfirst=True)

    columns = _columns(bind)
    if "kind" not in columns:
        op.add_column(
            LISTINGS,
            sa.Column("kind", sa.String(10), nullable=False, server_default="course"),
        )
    if "path_id" not in columns:
        op.add_column(LISTINGS, sa.Column("path_id", sa.Uuid(), nullable=True))
    # Existing rows are course listings. A server default covers them; this is the explicit backfill.
    op.execute(f"UPDATE {LISTINGS} SET kind = 'course' WHERE kind IS NULL")
    op.alter_column(LISTINGS, "release_id", existing_type=sa.Uuid(), nullable=True)
    if not _has_unique(bind, "path_id"):
        op.create_unique_constraint("uq_platform_catalog_listings_path_id", LISTINGS, ["path_id"])
    if _kind_check(bind) is None:
        op.create_check_constraint("catalog_listing_kind", LISTINGS, KIND_CHECK)


def downgrade():
    from mytutoros.platform.paths.models import (
        LearningPath,
        LearningPathFollow,
        LearningPathItem,
    )

    bind = op.get_bind()
    # A path listing cannot survive the removal of path_id. Remove its dependent rows first.
    path_listing_ids = list(
        bind.execute(
            sa.text(f"SELECT id FROM {LISTINGS} WHERE kind = 'path' OR path_id IS NOT NULL")
        ).scalars()
    )
    if path_listing_ids:
        tables = set(sa.inspect(bind).get_table_names())
        for table in DEPENDENTS:
            if table in tables:
                bind.execute(
                    sa.text(f"DELETE FROM {table} WHERE listing_id IN :ids").bindparams(
                        sa.bindparam("ids", expanding=True)
                    ),
                    {"ids": path_listing_ids},
                )
        bind.execute(
            sa.text(f"DELETE FROM {LISTINGS} WHERE id IN :ids").bindparams(
                sa.bindparam("ids", expanding=True)
            ),
            {"ids": path_listing_ids},
        )
    # Any remaining null source row cannot satisfy NOT NULL.
    bind.execute(sa.text(f"DELETE FROM {LISTINGS} WHERE release_id IS NULL"))

    check = _kind_check(bind)
    if check is not None:
        # Raw SQL: op.drop_constraint would apply the metadata naming convention to this name a
        # second time and look for a doubled prefix.
        bind.execute(sa.text(f'ALTER TABLE "{LISTINGS}" DROP CONSTRAINT "{check}"'))
    if _has_unique(bind, "path_id"):
        unique = next(
            constraint["name"]
            for constraint in sa.inspect(bind).get_unique_constraints(LISTINGS)
            if constraint.get("column_names") == ["path_id"]
        )
        bind.execute(sa.text(f'ALTER TABLE "{LISTINGS}" DROP CONSTRAINT "{unique}"'))
    op.drop_column(LISTINGS, "path_id")
    op.drop_column(LISTINGS, "kind")
    op.alter_column(LISTINGS, "release_id", existing_type=sa.Uuid(), nullable=False)

    for model in (LearningPathFollow, LearningPathItem, LearningPath):
        model.__table__.drop(bind, checkfirst=True)
