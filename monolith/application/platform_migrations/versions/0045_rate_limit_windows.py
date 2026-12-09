"""Rate-limit windows and sign-in locks kept in PostgreSQL.

``platform_rate_limits`` holds one row per fixed window or lock. ``key_hash`` is the SHA-256
hex digest of the limiter key (``KEY_PREFIX`` plus a name that can carry a client address or an
e-mail), so the table never stores either. ``hits`` is the count inside the window and
``expires_at`` the end of it, set by the first hit and never moved by later ones. The
``expires_at`` index serves the pruning query that deletes expired rows in small batches.

This is the free profile's default rate-limit store when no ``PLATFORM_REDIS_URL`` is set
(``mytutoros/platform/ratelimit_store.py``). Every row is disposable: an expired row behaves
as absent, so losing the table only resets windows and locks.

Every step is guarded, so a second run is harmless. Downgrade drops the table, which resets
every active limit and every sign-in lock; the Redis limiter does not need it.
"""

from alembic import op
import sqlalchemy as sa

revision = "0045_rate_limit_windows"
down_revision = "0044_provider_profile_enabled"
branch_labels = None
depends_on = None

TABLE = "platform_rate_limits"
EXPIRY_INDEX = "ix_platform_rate_limits_expires_at"


def _indexes(bind, table):
    return {index["name"] for index in sa.inspect(bind).get_indexes(table)}


def upgrade():
    bind = op.get_bind()
    if not sa.inspect(bind).has_table(TABLE):
        op.create_table(
            TABLE,
            sa.Column("key_hash", sa.String(64), nullable=False),
            sa.Column("hits", sa.Integer(), nullable=False),
            sa.Column("expires_at", sa.DateTime(timezone=True), nullable=False),
            sa.PrimaryKeyConstraint("key_hash", name="pk_platform_rate_limits"),
        )
    if EXPIRY_INDEX not in _indexes(bind, TABLE):
        op.create_index(EXPIRY_INDEX, TABLE, ["expires_at"])


def downgrade():
    bind = op.get_bind()
    if sa.inspect(bind).has_table(TABLE):
        op.drop_table(TABLE)
