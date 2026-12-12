"""Activity provenance on agent tasks: last mode and grouping scope (item 79).

``platform_agent_tasks`` gains ``last_mode`` (chat/build/teach) and ``scope`` (the
course/lesson/block/enrollment ids a run belongs to, copied from its inputs at start).
The activity history API filters and groups sessions by these without joining the event
log per row; the start mode stays derivable from the task type, so ``last_mode`` only
needs to move when a run switches mode mid-turn. Both columns are nullable: rows written
before this migration carry neither and read back through the task-type map, exactly as
the API derives them. No user data beyond ids already on the row, so no
deletion-inventory entry. Every step is guarded, so a second run is harmless.
"""

from alembic import op
import sqlalchemy as sa
from sqlalchemy.dialects import postgresql

revision = "0047_agent_task_activity"
down_revision = "0046_provider_model_flags"
branch_labels = None
depends_on = None

TASKS = "platform_agent_tasks"


def _columns(bind, table):
    return {column["name"] for column in sa.inspect(bind).get_columns(table)}


def upgrade():
    bind = op.get_bind()
    columns = _columns(bind, TASKS)
    if "last_mode" not in columns:
        op.add_column(TASKS, sa.Column("last_mode", sa.String(16), nullable=True))
    if "scope" not in columns:
        op.add_column(
            TASKS, sa.Column("scope", postgresql.JSONB(astext_type=sa.Text()), nullable=True)
        )


def downgrade():
    bind = op.get_bind()
    columns = _columns(bind, TASKS)
    for name in ("scope", "last_mode"):
        if name in columns:
            op.drop_column(TASKS, name)
