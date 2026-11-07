"""Catalog listing fields for the anonymous marketplace, and the removed state."""

from alembic import op
import sqlalchemy as sa

revision = "0017_catalog_listing_fields"  # alembic_version.version_num is varchar(32)
down_revision = "0016_learner_activity"
branch_labels = None
depends_on = None

TABLE = "platform_catalog_listings"
STATES_BEFORE = ("pending", "approved", "rejected", "suspended", "appealed")
STATES_AFTER = STATES_BEFORE + ("removed",)
COUNTERS = ("module_count", "lesson_count", "assessment_count", "rating_count")


def _state_check(states):
    return "state IN (" + ",".join(f"'{state}'" for state in states) + ")"


def _new_columns():
    columns = [
        sa.Column("topic", sa.String(80), nullable=True),
        sa.Column("level", sa.String(20), nullable=True),
        sa.Column("duration_minutes", sa.Integer(), nullable=True),
        sa.Column("cover_url", sa.String(500), nullable=True),
        sa.Column("rating_avg", sa.Float(), nullable=True),
    ]
    columns += [
        sa.Column(name, sa.Integer(), nullable=False, server_default="0") for name in COUNTERS
    ]
    return columns


def upgrade():
    # Migration 0007 builds this table from the live model, so on a fresh chain the columns can
    # already exist. Add only the missing ones.
    present = {column["name"] for column in sa.inspect(op.get_bind()).get_columns(TABLE)}
    op.drop_constraint("catalog_listing_state", TABLE, type_="check")
    op.create_check_constraint("catalog_listing_state", TABLE, _state_check(STATES_AFTER))
    for column in _new_columns():
        if column.name not in present:
            op.add_column(TABLE, column)


def downgrade():
    for name in COUNTERS:
        op.drop_column(TABLE, name)
    op.drop_column(TABLE, "rating_avg")
    op.drop_column(TABLE, "cover_url")
    op.drop_column(TABLE, "duration_minutes")
    op.drop_column(TABLE, "level")
    op.drop_column(TABLE, "topic")
    # Removed listings cannot keep a state the older constraint refuses. Suspend them instead.
    op.execute(f"UPDATE {TABLE} SET state = 'suspended' WHERE state = 'removed'")
    op.drop_constraint("catalog_listing_state", TABLE, type_="check")
    op.create_check_constraint("catalog_listing_state", TABLE, _state_check(STATES_BEFORE))
