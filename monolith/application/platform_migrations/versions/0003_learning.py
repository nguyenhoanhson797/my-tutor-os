"""Private learning records and replay-safe commands."""

from alembic import op
import sqlalchemy as sa
from sqlalchemy.dialects.postgresql import JSONB

revision = "0003_learning"
down_revision = "0002_courses"
branch_labels = None
depends_on = None


def upgrade():
    def column(name, type_, nullable=False, **kwargs):
        return sa.Column(name, type_, nullable=nullable, **kwargs)

    def identity():
        return column("id", sa.Uuid(), primary_key=True)

    def enrollment_parent():
        return sa.Column(
            "enrollment_id",
            sa.Uuid(),
            sa.ForeignKey("platform_learning_enrollments.id", ondelete="CASCADE"),
            nullable=False,
        )

    op.create_table(
        "platform_learning_enrollments",
        identity(),
        column("tenant_id", sa.Uuid()),
        column("learner_id", sa.Uuid()),
        column("course_id", sa.Uuid()),
        sa.Column(
            "release_id", sa.Uuid(), sa.ForeignKey("platform_course_releases.id"), nullable=False
        ),
        column("status", sa.String(20)),
        column("resume_lesson_id", sa.Uuid(), nullable=True),
        column("completed_lesson_ids", JSONB()),
        column("progress_percent", sa.Float()),
        column("created_at", sa.DateTime(timezone=True)),
        sa.UniqueConstraint("tenant_id", "learner_id", "release_id"),
    )
    op.create_index(
        "ix_platform_learning_enrollments_tenant_id", "platform_learning_enrollments", ["tenant_id"]
    )
    op.create_index(
        "ix_platform_learning_enrollments_learner_id",
        "platform_learning_enrollments",
        ["learner_id"],
    )
    op.create_table(
        "platform_learning_progress",
        identity(),
        enrollment_parent(),
        column("release_id", sa.Uuid()),
        column("lesson_id", sa.Uuid()),
        column("completed_block_ids", JSONB()),
        column("resume_block_id", sa.Uuid(), nullable=True),
        column("updated_at", sa.DateTime(timezone=True)),
        sa.UniqueConstraint("enrollment_id", "release_id", "lesson_id"),
    )
    op.create_table(
        "platform_learning_attempts",
        identity(),
        enrollment_parent(),
        column("release_id", sa.Uuid()),
        column("lesson_id", sa.Uuid()),
        column("block_id", sa.Uuid()),
        column("attempt_number", sa.Integer()),
        column("response", JSONB()),
        column("score", sa.Float()),
        column("max_score", sa.Float()),
        column("passed", sa.Boolean()),
        column("feedback", JSONB()),
        column("submitted_at", sa.DateTime(timezone=True)),
        sa.UniqueConstraint("enrollment_id", "release_id", "block_id", "attempt_number"),
    )
    op.create_table(
        "platform_learning_notes",
        identity(),
        enrollment_parent(),
        column("release_id", sa.Uuid()),
        column("block_id", sa.Uuid()),
        column("content", JSONB()),
        column("updated_at", sa.DateTime(timezone=True)),
        sa.UniqueConstraint("enrollment_id", "release_id", "block_id"),
    )
    op.create_table(
        "platform_learning_commands",
        identity(),
        column("tenant_id", sa.Uuid()),
        column("actor_id", sa.Uuid()),
        column("operation", sa.String(50)),
        column("idempotency_key", sa.String(200)),
        column("request_digest", sa.String(64)),
        column("result", JSONB()),
        sa.UniqueConstraint("tenant_id", "actor_id", "operation", "idempotency_key"),
    )
    op.execute("""CREATE FUNCTION platform_learning_attempt_immutable() RETURNS trigger LANGUAGE plpgsql AS $$
        BEGIN RAISE EXCEPTION 'Learning attempts are immutable'; END $$""")
    op.execute(
        "CREATE TRIGGER platform_learning_attempt_immutable BEFORE UPDATE ON platform_learning_attempts FOR EACH ROW EXECUTE FUNCTION platform_learning_attempt_immutable()"
    )


def downgrade():
    op.execute("DROP TRIGGER platform_learning_attempt_immutable ON platform_learning_attempts")
    op.execute("DROP FUNCTION platform_learning_attempt_immutable()")
    for name in (
        "platform_learning_commands",
        "platform_learning_notes",
        "platform_learning_attempts",
        "platform_learning_progress",
        "platform_learning_enrollments",
    ):
        op.drop_table(name)
