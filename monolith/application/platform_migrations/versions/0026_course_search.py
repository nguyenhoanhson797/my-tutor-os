"""Course search documents: learner-view text of each published block, one row per block.

``body`` comes from the release snapshot, which already has answer keys stripped, and the writer
applies a key whitelist on top. ``tsv`` is a stored generated column, so the GIN index cannot
drift from the text it indexes.

Downgrade drops the table and both indexes; nothing else reads it.
"""

from alembic import op
import sqlalchemy as sa
from sqlalchemy.dialects import postgresql

revision = "0026_course_search"
down_revision = "0025_agent_policy_settings"
branch_labels = None
depends_on = None

TABLE = "platform_course_search_documents"


def _has(bind, table):
    return sa.inspect(bind).has_table(table)


def upgrade():
    bind = op.get_bind()
    if _has(bind, TABLE):
        return
    op.create_table(
        TABLE,
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column("tenant_id", sa.Uuid(), nullable=False),
        sa.Column("course_id", sa.Uuid(), nullable=False),
        sa.Column("release_id", sa.Uuid(), nullable=False),
        sa.Column("lesson_id", sa.Uuid(), nullable=False),
        sa.Column("block_id", sa.Uuid(), nullable=False),
        sa.Column("body", sa.Text(), nullable=False),
        sa.Column(
            "tsv",
            postgresql.TSVECTOR(),
            sa.Computed("to_tsvector('english', body)", persisted=True),
            nullable=False,
        ),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            server_default=sa.func.now(),
            nullable=False,
        ),
        sa.UniqueConstraint("release_id", "block_id", name="uq_course_search_release_block"),
    )
    op.create_index(
        "ix_course_search_tenant_course",
        TABLE,
        ["tenant_id", "course_id", "release_id"],
    )
    op.create_index(
        "ix_course_search_tsv",
        TABLE,
        ["tsv"],
        postgresql_using="gin",
    )


def downgrade():
    bind = op.get_bind()
    if not _has(bind, TABLE):
        return
    op.drop_index("ix_course_search_tsv", table_name=TABLE)
    op.drop_index("ix_course_search_tenant_course", table_name=TABLE)
    op.drop_table(TABLE)
