"""Mark the one passwordless owner a desktop install creates for itself.

A local install must open without a sign-in wall: ``MYTUTOROS_DESKTOP_LOCAL_AUTH=1``
lets the first session read create one account and personal workspace (see
``mytutoros/platform/identity/local_owner.py``). The column is what makes that account
explicit instead of a magic email, and what a later Google/email link can target.

Every existing row is a real account, so the default is false and no row is rewritten.
Downgrade drops the column; the owner row itself remains, which is why the forward
recovery is to re-add the column, not to delete the account.
"""

from alembic import op
import sqlalchemy as sa

revision = "0034_local_owner"
down_revision = "0033_agent_run_events"
branch_labels = None
depends_on = None

TABLE = "platform_users"
COLUMN = "is_local_owner"


def _columns(bind):
    return {column["name"] for column in sa.inspect(bind).get_columns(TABLE)}


def upgrade():
    bind = op.get_bind()
    if not sa.inspect(bind).has_table(TABLE):
        return
    if COLUMN not in _columns(bind):
        op.add_column(
            TABLE,
            sa.Column(COLUMN, sa.Boolean(), nullable=False, server_default=sa.false()),
        )


def downgrade():
    bind = op.get_bind()
    if sa.inspect(bind).has_table(TABLE) and COLUMN in _columns(bind):
        op.drop_column(TABLE, COLUMN)
