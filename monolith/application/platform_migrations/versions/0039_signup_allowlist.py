"""The invite-only sign-up allowlist: one row per invited address.

``PLATFORM_SIGNUP_MODE=invite_only`` refuses a new account unless a row here carries the
address, so "invited" is a product fact rather than a private list outside the product
(the gap named in ``docs/operations/launch/WEEK_ONE_METRICS.md`` §7). ``consumed_at`` and
``consumed_user_id`` are stamped when the invited address becomes an account, which is what
makes "signed up" a product fact too. ``added_by`` and ``consumed_user_id`` keep attribution
through the user tombstone, like the operator-curated catalog tables; the row itself is
deleted with the account it invited, so a deleted address is not left standing as an open
door (see ``operations/service.py``).

The gate and the operator surface live in ``mytutoros.platform.identity.allowlist``; this
migration only changes storage. Downgrade drops the table: removing the gate must remove
the list, and the rows are reproducible from the private invite list.
"""

from alembic import op
import sqlalchemy as sa

revision = "0039_signup_allowlist"
down_revision = "0038_agent_backend_prefs"
branch_labels = None
depends_on = None

TABLE = "platform_signup_allowlist"


def _has(bind):
    return sa.inspect(bind).has_table(TABLE)


def upgrade():
    bind = op.get_bind()
    if _has(bind):
        return
    op.create_table(
        TABLE,
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column("email", sa.String(320), nullable=False),
        sa.Column("note", sa.String(280), nullable=True),
        sa.Column("added_by", sa.Uuid(), sa.ForeignKey("platform_users.id"), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("consumed_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("consumed_user_id", sa.Uuid(), sa.ForeignKey("platform_users.id"), nullable=True),
        sa.UniqueConstraint("email", name="uq_signup_allowlist_email"),
    )


def downgrade():
    bind = op.get_bind()
    if _has(bind):
        op.drop_table(TABLE)
