"""Home conversations: a kind column on platform_agent_conversations, with its owner index.

``kind`` names the surface that owns a conversation ("home" for the learner landing
chat). Rows created before this revision keep a null kind, which the home list never
returns. Both steps are guarded: a fresh chain creates the conversation table from the
live model, which already carries the column and the index.

Downgrade drops the index and the column. No conversation or task row is removed.
"""

from alembic import op
import sqlalchemy as sa

revision = "0021_home_conversations"
down_revision = "0020_draft_proposals"
branch_labels = None
depends_on = None

CONVERSATIONS = "platform_agent_conversations"
OWNER_KIND_INDEX = "ix_platform_agent_conversations_owner_kind"


def _columns(bind, table):
    return {column["name"] for column in sa.inspect(bind).get_columns(table)}


def _indexes(bind, table):
    return {index["name"] for index in sa.inspect(bind).get_indexes(table)}


def upgrade():
    bind = op.get_bind()
    if "kind" not in _columns(bind, CONVERSATIONS):
        op.add_column(CONVERSATIONS, sa.Column("kind", sa.String(20), nullable=True))
    if OWNER_KIND_INDEX not in _indexes(bind, CONVERSATIONS):
        op.create_index(
            OWNER_KIND_INDEX,
            CONVERSATIONS,
            ["tenant_id", "user_id", "kind", "created_at"],
        )


def downgrade():
    bind = op.get_bind()
    if OWNER_KIND_INDEX in _indexes(bind, CONVERSATIONS):
        op.drop_index(OWNER_KIND_INDEX, table_name=CONVERSATIONS)
    if "kind" in _columns(bind, CONVERSATIONS):
        op.drop_column(CONVERSATIONS, "kind")
