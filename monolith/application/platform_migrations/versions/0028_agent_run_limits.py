"""Configurable agent limits on the policy rows.

One nullable JSONB column joins ``platform_agent_policy_settings``: it holds only the fields a
row overrides (``{"max_output_tokens": 12000, "daily_tasks": 30}``). An absent name means "use the
next layer, then the built-in default" in ``run_limits.py``, so an empty column behaves exactly
like the old hardcoded numbers, and the credits/RPM family in the next PR needs no migration.

The rail is enforced in the service, not here: a value already above it is clamped on read, so an
older or hand-edited row cannot stop a run. Downgrade drops the column; the daily caps in the
same table are untouched.
"""

from alembic import op
import sqlalchemy as sa
from sqlalchemy.dialects import postgresql

revision = "0028_agent_run_limits"
down_revision = "0027_agent_stream_events"
branch_labels = None
depends_on = None

TABLE = "platform_agent_policy_settings"
COLUMN = "limits"


def _columns(bind):
    return {column["name"] for column in sa.inspect(bind).get_columns(TABLE)}


def upgrade():
    if COLUMN not in _columns(op.get_bind()):
        op.add_column(TABLE, sa.Column(COLUMN, postgresql.JSONB(), nullable=True))


def downgrade():
    if COLUMN in _columns(op.get_bind()):
        op.drop_column(TABLE, COLUMN)
