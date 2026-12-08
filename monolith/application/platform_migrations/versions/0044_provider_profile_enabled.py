"""Per-provider enable flag on a member's own provider profile.

``platform_provider_profiles`` gains ``enabled``, a boolean that defaults to true, so every
profile saved before this migration stays usable. A disabled profile keeps its models and its
sealed key, but the chat model list leaves it out and a turn never resolves through it.

Every step is guarded, so a second run is harmless. Downgrade drops the column, and with it
the record of which profiles were switched off; a downgrade is for a rollback, not a routine step.
"""

from alembic import op
import sqlalchemy as sa

revision = "0044_provider_profile_enabled"
down_revision = "0043_rights_request_lifecycle"
branch_labels = None
depends_on = None

PROFILES = "platform_provider_profiles"


def _columns(bind, table):
    return {column["name"] for column in sa.inspect(bind).get_columns(table)}


def upgrade():
    bind = op.get_bind()
    if "enabled" not in _columns(bind, PROFILES):
        op.add_column(
            PROFILES,
            sa.Column("enabled", sa.Boolean(), nullable=False, server_default=sa.true()),
        )


def downgrade():
    bind = op.get_bind()
    if "enabled" in _columns(bind, PROFILES):
        op.drop_column(PROFILES, "enabled")
