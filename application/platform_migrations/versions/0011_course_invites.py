"""Pending email invitations into private courses; only token digests are stored."""

from alembic import op
import sqlalchemy as sa
from sqlalchemy.dialects import postgresql

revision = "0011_course_invites"
down_revision = "0010_google_identity"
branch_labels = None
depends_on = None


def upgrade():
    op.create_table(
        "platform_course_invites",
        sa.Column("id", postgresql.UUID(as_uuid=True), primary_key=True),
        sa.Column(
            "course_id",
            postgresql.UUID(as_uuid=True),
            sa.ForeignKey("platform_courses.id"),
            nullable=False,
        ),
        sa.Column(
            "source_tenant_id",
            postgresql.UUID(as_uuid=True),
            sa.ForeignKey("platform_tenants.id"),
            nullable=False,
        ),
        sa.Column(
            "created_by",
            postgresql.UUID(as_uuid=True),
            sa.ForeignKey("platform_users.id"),
            nullable=False,
        ),
        sa.Column("invited_email", sa.String(320), nullable=False),
        sa.Column("token_digest", sa.String(64), nullable=True, unique=True),
        sa.Column("actions", postgresql.JSONB(), nullable=False),
        sa.Column("expires_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column(
            "accepted_by",
            postgresql.UUID(as_uuid=True),
            sa.ForeignKey("platform_users.id"),
            nullable=True,
        ),
        sa.Column("accepted_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("revoked_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
    )
    op.create_index(
        "ix_platform_course_invites_course_id", "platform_course_invites", ["course_id"]
    )


def downgrade():
    op.drop_index("ix_platform_course_invites_course_id", table_name="platform_course_invites")
    op.drop_table("platform_course_invites")
