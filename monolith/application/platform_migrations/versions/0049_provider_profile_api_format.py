"""The endpoint protocol a member's provider profile speaks (item 577).

``platform_provider_profiles`` gains ``api_format``: the protocol choice for the owner's own
endpoint, one of ``provider_registry.API_FORMAT_VALUES`` (``auto``, ``openai_chat``,
``openai_responses`` or ``anthropic``). It is the user-facing concept; the OpenAI ``wire_api``
a run uses is derived from it and never stored separately.

``auto`` is the default, so every profile saved before this migration resolves exactly as it
did. Downgrade drops the column, and with it the recorded choice; a downgrade is for a
rollback, not a routine step.
"""

from alembic import op
import sqlalchemy as sa

revision = "0049_provider_profile_api_format"
down_revision = "0048_agent_settings"
branch_labels = None
depends_on = None

PROFILES = "platform_provider_profiles"


def _columns(bind, table):
    return {column["name"] for column in sa.inspect(bind).get_columns(table)}


def upgrade():
    bind = op.get_bind()
    if "api_format" not in _columns(bind, PROFILES):
        op.add_column(
            PROFILES,
            sa.Column("api_format", sa.String(length=20), nullable=False, server_default="auto"),
        )


def downgrade():
    bind = op.get_bind()
    if "api_format" in _columns(bind, PROFILES):
        op.drop_column(PROFILES, "api_format")
