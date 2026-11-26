"""Owner removal of a course: an archive window on the draft and a durable removal audit.

``platform_courses.archived_at``/``archived_by`` carry the soft-delete window: a course with a
published release or an enrollment by another user is archived instead of deleted, so the release
snapshot a learner reads and their enrollment, progress and attempts keep their parent row. An
unpublished draft nobody else enrolled in is deleted outright and never sets these columns.

``platform_course_audit`` is one append-only row per removal (actor, course, ``mode`` and counts).
It holds no course content and no foreign key to ``platform_courses``, because the hard-delete mode
removes the course row and the audit row must outlive it.

No index is added on ``archived_at``: every listing that filters on it already narrows by
``owner_id`` or ``tenant_id`` first, and those columns are indexed.

Downgrade drops the audit table and both columns. Archived rows are kept: their release snapshots
and enrollments are still valid, so nothing has to be restored beyond the column.
"""

from alembic import op
import sqlalchemy as sa
from sqlalchemy.dialects import postgresql

revision = "0030_course_removal"
down_revision = "0029_agent_navigation_events"
branch_labels = None
depends_on = None

COURSES = "platform_courses"
AUDIT = "platform_course_audit"


def _has(bind, table):
    return sa.inspect(bind).has_table(table)


def _columns(bind, table):
    return {column["name"] for column in sa.inspect(bind).get_columns(table)}


def upgrade():
    bind = op.get_bind()
    if _has(bind, COURSES):
        present = _columns(bind, COURSES)
        if "archived_at" not in present:
            op.add_column(COURSES, sa.Column("archived_at", sa.DateTime(timezone=True)))
        if "archived_by" not in present:
            op.add_column(COURSES, sa.Column("archived_by", sa.Uuid()))
    if _has(bind, AUDIT):
        return
    op.create_table(
        AUDIT,
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column("tenant_id", sa.Uuid(), nullable=False),
        sa.Column("actor_id", sa.Uuid(), nullable=False),
        sa.Column("course_id", sa.Uuid(), nullable=False),
        sa.Column("action", sa.String(length=40), nullable=False),
        sa.Column("mode", sa.String(length=20), nullable=False),
        sa.Column("detail", postgresql.JSONB(), nullable=False),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            server_default=sa.func.now(),
            nullable=False,
        ),
        sa.CheckConstraint("mode IN ('archived','deleted')", name="course_audit_mode"),
    )
    op.create_index("ix_platform_course_audit_tenant_id", AUDIT, ["tenant_id"])
    op.create_index("ix_platform_course_audit_actor_id", AUDIT, ["actor_id"])
    op.create_index("ix_platform_course_audit_course_id", AUDIT, ["course_id"])


def downgrade():
    bind = op.get_bind()
    if _has(bind, AUDIT):
        op.drop_index("ix_platform_course_audit_course_id", table_name=AUDIT)
        op.drop_index("ix_platform_course_audit_actor_id", table_name=AUDIT)
        op.drop_index("ix_platform_course_audit_tenant_id", table_name=AUDIT)
        op.drop_table(AUDIT)
    if _has(bind, COURSES):
        present = _columns(bind, COURSES)
        if "archived_by" in present:
            op.drop_column(COURSES, "archived_by")
        if "archived_at" in present:
            op.drop_column(COURSES, "archived_at")
