"""Memory notes: L2 course notes and the consolidation ledger.

``platform_memory_notes`` holds one short note per learner per enrollment, written by the
consolidation job and editable by the learner. ``platform_memory_consolidations`` holds one
row per learner per day: it records what a run covered and doubles as the job's own budget
counter. Neither table references users or enrollments by foreign key; both are deleted with
the learner through the deletion inventory.

Each step is guarded, so a database that already has a table is left alone. Downgrade drops
both tables, which removes every note and ledger row.
"""

from alembic import op
import sqlalchemy as sa
from sqlalchemy.dialects import postgresql

revision = "0023_memory_notes"
down_revision = "0022_memory_l3"
branch_labels = None
depends_on = None

NOTES = "platform_memory_notes"
LEDGER = "platform_memory_consolidations"


def _has(bind, table):
    return sa.inspect(bind).has_table(table)


def upgrade():
    bind = op.get_bind()
    if not _has(bind, NOTES):
        op.create_table(
            NOTES,
            sa.Column("id", sa.Uuid(), primary_key=True),
            sa.Column("tenant_id", sa.Uuid(), nullable=False),
            sa.Column("user_id", sa.Uuid(), nullable=False),
            sa.Column("enrollment_id", sa.Uuid(), nullable=False),
            sa.Column("text", sa.String(2000), nullable=False),
            sa.Column("sources", postgresql.JSONB(), nullable=False),
            sa.Column("edited_by_user", sa.Boolean(), nullable=False),
            sa.Column("revision", sa.Integer(), nullable=False),
            sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
            sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
            sa.UniqueConstraint("tenant_id", "user_id", "enrollment_id"),
        )
        op.create_index(f"ix_{NOTES}_user_id", NOTES, ["user_id"])
    if not _has(bind, LEDGER):
        op.create_table(
            LEDGER,
            sa.Column("id", sa.Uuid(), primary_key=True),
            sa.Column("tenant_id", sa.Uuid(), nullable=False),
            sa.Column("user_id", sa.Uuid(), nullable=False),
            sa.Column("day", sa.Date(), nullable=False),
            sa.Column("state", sa.String(10), nullable=False),
            sa.Column("evidence_through", sa.DateTime(timezone=True), nullable=True),
            sa.Column("usage", postgresql.JSONB(), nullable=False),
            sa.Column("reason", sa.String(40), nullable=True),
            sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
            sa.UniqueConstraint("tenant_id", "user_id", "day"),
        )
        op.create_index(f"ix_{LEDGER}_user_id", LEDGER, ["user_id"])


def downgrade():
    bind = op.get_bind()
    for table in (LEDGER, NOTES):
        if _has(bind, table):
            op.drop_table(table)
