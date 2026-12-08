"""Operator lifecycle for a data-subject request: acknowledgement, completion and outcome.

``platform_rights_requests`` gains three nullable columns. ``acknowledged_at`` is when the
operator confirmed receipt to the person (the two-working-day clock in Decree 356/2025 Art. 5).
``completed_at`` and ``outcome`` close the request: the outcome is one of ``completed``,
``refused``, ``partially_completed`` or ``withdrawn_by_person``. A request with no
``completed_at`` is open; the operator list shows only those.

Every step is guarded, so a second run is harmless. Downgrade drops the three columns and
with them the record of when each request was acknowledged and closed, which is the only
evidence of that handling; a downgrade is for a rollback, not a routine step.
"""

from alembic import op
import sqlalchemy as sa

revision = "0043_rights_request_lifecycle"
down_revision = "0042_consent_and_rights"
branch_labels = None
depends_on = None

RIGHTS = "platform_rights_requests"


def _columns(bind, table):
    return {column["name"] for column in sa.inspect(bind).get_columns(table)}


def upgrade():
    bind = op.get_bind()
    present = _columns(bind, RIGHTS)
    if "acknowledged_at" not in present:
        op.add_column(
            RIGHTS, sa.Column("acknowledged_at", sa.DateTime(timezone=True), nullable=True)
        )
    if "completed_at" not in present:
        op.add_column(RIGHTS, sa.Column("completed_at", sa.DateTime(timezone=True), nullable=True))
    if "outcome" not in present:
        op.add_column(RIGHTS, sa.Column("outcome", sa.String(40), nullable=True))


def downgrade():
    bind = op.get_bind()
    present = _columns(bind, RIGHTS)
    for name in ("outcome", "completed_at", "acknowledged_at"):
        if name in present:
            op.drop_column(RIGHTS, name)
