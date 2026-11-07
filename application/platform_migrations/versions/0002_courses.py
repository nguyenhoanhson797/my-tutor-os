"""Course drafts, immutable reader snapshots and protected grading keys."""

from alembic import op
import sqlalchemy as sa
from sqlalchemy.dialects import postgresql

revision = "0002_courses"
down_revision = "0001_platform"
branch_labels = None
depends_on = None


def upgrade():
    uuid = postgresql.UUID(as_uuid=True)
    op.create_table(
        "platform_courses",
        sa.Column("id", uuid, primary_key=True),
        sa.Column("tenant_id", uuid, nullable=False),
        sa.Column("owner_id", uuid, nullable=False),
        sa.Column("revision", sa.Integer(), nullable=False),
        sa.Column("title", sa.String(1000), nullable=False),
        sa.Column("description", sa.String(20000), nullable=False),
        sa.Column("content", postgresql.JSONB(), nullable=False),
        sa.Column("imported", sa.Boolean(), nullable=False, server_default=sa.false()),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.CheckConstraint("revision > 0", name="positive_revision"),
    )
    op.create_index("ix_platform_courses_tenant_id", "platform_courses", ["tenant_id"])
    op.create_index("ix_platform_courses_owner_id", "platform_courses", ["owner_id"])
    op.create_table(
        "platform_course_releases",
        sa.Column("id", uuid, primary_key=True),
        sa.Column("course_id", uuid, sa.ForeignKey("platform_courses.id"), nullable=False),
        sa.Column("tenant_id", uuid, nullable=False),
        sa.Column("owner_id", uuid, nullable=False),
        sa.Column("release_number", sa.Integer(), nullable=False),
        sa.Column("draft_revision", sa.Integer(), nullable=False),
        sa.Column("content_hash", sa.String(64), nullable=False),
        sa.Column("snapshot", postgresql.JSONB(), nullable=False),
        sa.Column("published_at", sa.DateTime(timezone=True), nullable=False),
        sa.UniqueConstraint("course_id", "release_number", name="uq_course_release_number"),
        sa.UniqueConstraint("course_id", "draft_revision", name="uq_course_release_revision"),
        sa.CheckConstraint("release_number > 0", name="positive_release_number"),
    )
    op.create_index(
        "ix_platform_course_releases_course_id", "platform_course_releases", ["course_id"]
    )
    op.create_index(
        "ix_platform_course_releases_tenant_id", "platform_course_releases", ["tenant_id"]
    )
    op.create_table(
        "platform_release_answers",
        sa.Column("id", uuid, primary_key=True),
        sa.Column(
            "release_id",
            uuid,
            sa.ForeignKey("platform_course_releases.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("lesson_id", uuid, nullable=False),
        sa.Column("block_id", uuid, nullable=False),
        sa.Column("protected_data", postgresql.JSONB(), nullable=False),
        sa.UniqueConstraint("release_id", "block_id"),
    )
    op.create_index(
        "ix_platform_release_answers_release_id", "platform_release_answers", ["release_id"]
    )
    op.execute(
        "CREATE FUNCTION platform_reject_release_update() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'Published content is immutable'; END $$"
    )
    for table in ("platform_course_releases", "platform_release_answers"):
        op.execute(
            f"CREATE TRIGGER immutable_release BEFORE UPDATE ON {table} FOR EACH ROW EXECUTE FUNCTION platform_reject_release_update()"
        )


def downgrade():
    op.drop_table("platform_release_answers")
    op.drop_table("platform_course_releases")
    op.execute("DROP FUNCTION platform_reject_release_update()")
    op.drop_table("platform_courses")
