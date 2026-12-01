"""Persist the tutor's own-account backend choice (0.0.8 slice 2a).

``platform_agent_model_settings`` gains the three columns the settings PUT
validates against live detection: the kind of tutor backend ('cli' or null for
the API provider default), the detected tool's id, and the model that tool
itself reported. Provider stays the default: every existing row is already
correct with the columns null, so no row is rewritten.

Downgrade drops the columns; a saved choice is lost with them, which is why the
forward recovery is to choose the backend again in Settings, not to restore
data. The turn path does not read these columns yet (turn routing is the next
slice), so adding or dropping them changes no turn behaviour.
"""

from alembic import op
import sqlalchemy as sa

revision = "0035_tutor_backend"
down_revision = "0034_local_owner"
branch_labels = None
depends_on = None

TABLE = "platform_agent_model_settings"
COLUMNS = ("tutor_backend_kind", "tutor_backend_id", "tutor_backend_model")
CONSTRAINT = "ck_agent_model_settings_tutor_backend"


def _columns(bind):
    return {column["name"] for column in sa.inspect(bind).get_columns(TABLE)}


def upgrade():
    bind = op.get_bind()
    if not sa.inspect(bind).has_table(TABLE):
        return
    existing = _columns(bind)
    column_types = {
        "tutor_backend_kind": sa.String(length=10),
        "tutor_backend_id": sa.String(length=20),
        "tutor_backend_model": sa.String(length=200),
    }
    for name, column_type in column_types.items():
        if name not in existing:
            op.add_column(TABLE, sa.Column(name, column_type, nullable=True))
    if CONSTRAINT not in {
        constraint["name"] for constraint in sa.inspect(bind).get_check_constraints(TABLE)
    }:
        op.create_check_constraint(
            CONSTRAINT,
            TABLE,
            "(tutor_backend_kind IS NULL AND tutor_backend_id IS NULL AND tutor_backend_model IS NULL) "
            "OR (tutor_backend_kind = 'cli' AND tutor_backend_id IS NOT NULL)",
        )


def downgrade():
    bind = op.get_bind()
    if not sa.inspect(bind).has_table(TABLE):
        return
    existing = _columns(bind)
    if CONSTRAINT in {
        constraint["name"] for constraint in sa.inspect(bind).get_check_constraints(TABLE)
    }:
        op.drop_constraint(CONSTRAINT, TABLE)
    for name in reversed(COLUMNS):
        if name in existing:
            op.drop_column(TABLE, name)
