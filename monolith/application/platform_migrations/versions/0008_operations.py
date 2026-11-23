"""Account deletion progress; authoritative ledger remains outside snapshots."""

from alembic import op
import sqlalchemy as sa
from sqlalchemy.dialects import postgresql

revision = "0008_operations"
down_revision = "0007_catalog"
branch_labels = None
depends_on = None


def upgrade():
    op.create_table(
        "platform_lifecycle_state",
        sa.Column("subject_id", postgresql.UUID(as_uuid=True), primary_key=True),
        sa.Column("state", sa.String(30), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
    )
    op.create_table(
        "platform_rate_buckets",
        sa.Column("key", sa.String(64), primary_key=True),
        sa.Column("bucket", sa.BigInteger(), nullable=False),
        sa.Column("count", sa.Integer(), nullable=False),
    )
    op.create_table(
        "platform_instruction_dispositions",
        sa.Column("release_id", postgresql.UUID(as_uuid=True), primary_key=True),
        sa.Column("subject_id", postgresql.UUID(as_uuid=True), nullable=False),
        sa.Column("state", sa.String(30), nullable=False),
        sa.Column("reviewer_id", postgresql.UUID(as_uuid=True), nullable=True),
        sa.Column("reviewed_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("reason_code", sa.String(40), nullable=False),
    )
    op.create_index(
        "ix_platform_instruction_dispositions_subject_id",
        "platform_instruction_dispositions",
        ["subject_id"],
    )


def downgrade():
    op.drop_table("platform_instruction_dispositions")
    op.drop_table("platform_rate_buckets")
    op.drop_table("platform_lifecycle_state")
