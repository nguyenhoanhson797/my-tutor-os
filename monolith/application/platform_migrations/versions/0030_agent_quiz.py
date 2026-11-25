"""Add the chat quiz table, and allow the ``quiz`` card event on the agent event log.

``platform_learning_quizzes`` keeps a quiz a learner was shown in chat: the card's questions and
the answer keys, which the client never receives. ``quiz`` joins the allowed ``type`` values of
``platform_agent_events`` so a tool can emit the card on the task stream.

Like 0029, the event-type step looks the constraint up by what it says rather than by name.
"""

from alembic import op
import sqlalchemy as sa
from sqlalchemy.dialects.postgresql import JSONB

revision = "0030_agent_quiz"
down_revision = "0029_agent_navigation_events"
branch_labels = None
depends_on = None

TABLE = "platform_agent_events"
FALLBACK_NAME = "ck_platform_agent_events_ck_platform_agent_events_type"
PREVIOUS_TYPES = (
    "status",
    "content",
    "tool_call",
    "tool_result",
    "ask_user",
    "proposal",
    "error",
    "done",
    "thinking",
    "content_delta",
    "navigate",
    "remembered",
)
NEW_TYPES = ("quiz", "quiz_result")


def _type_constraint(bind):
    for constraint in sa.inspect(bind).get_check_constraints(TABLE):
        text = constraint.get("sqltext") or ""
        if "'tool_call'" in text and "type" in text:
            return constraint["name"] or FALLBACK_NAME, text
    return None, ""


def _quote(name):
    return '"' + name.replace('"', '""') + '"'


def _replace(types):
    bind = op.get_bind()
    if not sa.inspect(bind).has_table(TABLE):
        return
    name, text = _type_constraint(bind)
    if name is not None and all(f"'{kind}'" in text for kind in types):
        if all((f"'{kind}'" in text) == (kind in types) for kind in ("quiz", "quiz_result")):
            return
    if name is not None:
        op.execute(f"ALTER TABLE {TABLE} DROP CONSTRAINT {_quote(name)}")
    quoted = ", ".join(f"'{kind}'" for kind in types)
    op.execute(
        f"ALTER TABLE {TABLE} ADD CONSTRAINT {_quote(name or FALLBACK_NAME)} "
        f"CHECK (type IN ({quoted}))"
    )


def upgrade():
    _replace((*PREVIOUS_TYPES, *NEW_TYPES))
    op.create_table(
        "platform_learning_quizzes",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column("tenant_id", sa.Uuid(), nullable=False),
        sa.Column("learner_id", sa.Uuid(), nullable=False),
        sa.Column(
            "enrollment_id",
            sa.Uuid(),
            sa.ForeignKey("platform_learning_enrollments.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("release_id", sa.Uuid(), nullable=False),
        sa.Column("lesson_id", sa.Uuid(), nullable=False),
        sa.Column("lesson_title", sa.String(400), nullable=False, server_default=""),
        sa.Column("questions", JSONB(), nullable=False, server_default="[]"),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("graded_at", sa.DateTime(timezone=True), nullable=True),
    )
    op.create_index(
        "ix_platform_learning_quizzes_tenant_id", "platform_learning_quizzes", ["tenant_id"]
    )
    op.create_index(
        "ix_platform_learning_quizzes_learner_id", "platform_learning_quizzes", ["learner_id"]
    )
    op.create_index(
        "ix_platform_learning_quizzes_enrollment_id",
        "platform_learning_quizzes",
        ["enrollment_id"],
    )


def downgrade():
    op.drop_table("platform_learning_quizzes")
    _replace(PREVIOUS_TYPES)
