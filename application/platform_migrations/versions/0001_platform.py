"""Canonical identity, assets, jobs and outbox foundation."""

from alembic import op

from mytutoros.platform.models import FOUNDATION_TABLES

revision = "0001_platform"
down_revision = None
branch_labels = None
depends_on = None


def upgrade():
    bind = op.get_bind()
    for table in FOUNDATION_TABLES:
        table.create(bind)


def downgrade():
    bind = op.get_bind()
    for table in reversed(FOUNDATION_TABLES):
        table.drop(bind)
