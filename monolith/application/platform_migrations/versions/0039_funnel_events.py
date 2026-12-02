"""Page-level funnel events: the first-party record of which screen a visit reached.

``platform_funnel_events`` is the append-only table behind the wave-1 funnel read: the
steps the product already measures (signed up, verified, onboarded, enrolled) stay in their
own tables, and the drop-off question — the last screen a visit reached — is answered here.
One row per reported screen, ordered by arrival time; ``visit_id`` orders one visit's rows
without touching the auth session, and ``user_id`` rides along only when the request has a
session, so anonymous screens stay anonymous.

``event_type`` is pinned to ``funnel.service.FUNNEL_EVENT_TYPES`` by CHECK, the way 0029 and
0033 pin the agent event log; a new name arrives as a migration that widens both. The
validation and the write path live in ``mytutoros.platform.funnel.service``. Downgrade drops
the table: the rows are a week-one pilot instrument, not a record anyone depends on.
"""

from alembic import op
import sqlalchemy as sa
from sqlalchemy.dialects import postgresql

revision = "0039_funnel_events"
down_revision = "0038_signup_allowlist"
branch_labels = None
depends_on = None

TABLE = "platform_funnel_events"


def _has(bind):
    return sa.inspect(bind).has_table(TABLE)


def upgrade():
    bind = op.get_bind()
    if _has(bind):
        return
    op.create_table(
        TABLE,
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column("occurred_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("user_id", sa.Uuid(), sa.ForeignKey("platform_users.id"), nullable=True),
        sa.Column("visit_id", sa.String(64), nullable=True),
        sa.Column("screen", sa.String(120), nullable=False),
        sa.Column("event_type", sa.String(40), nullable=False),
        sa.Column("props", postgresql.JSONB(), nullable=False),
        sa.CheckConstraint("event_type IN ('page_view')", name="ck_funnel_events_type"),
    )
    op.create_index(f"ix_{TABLE}_occurred_at", TABLE, ["occurred_at"])
    op.create_index(f"ix_{TABLE}_user_id", TABLE, ["user_id"])
    op.create_index(f"ix_{TABLE}_visit_id", TABLE, ["visit_id"])


def downgrade():
    bind = op.get_bind()
    if _has(bind):
        op.drop_table(TABLE)
