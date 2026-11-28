"""Account-scoped shell preferences: theme, mode, languages and code blocks.

The legacy settings service kept these in the caller's interface.json; the
product API had no home for them, so a signed-in member's choices stayed on the
device. One row per account lets them follow the person instead.

Columns are nullable because "the account never chose" is a real state: the
client keeps the value the browser already has rather than being forced to a
default. Downgrade drops the table; nothing else references it.
"""

from alembic import op
import sqlalchemy as sa

revision = "0032_ui_preferences"
down_revision = "0031_agent_quiz"
branch_labels = None
depends_on = None

TABLE = "platform_ui_preferences"


def _has(bind):
    return sa.inspect(bind).has_table(TABLE)


def upgrade():
    bind = op.get_bind()
    if _has(bind):
        return
    op.create_table(
        TABLE,
        sa.Column("user_id", sa.Uuid(), primary_key=True),
        sa.Column("theme", sa.String(64), nullable=True),
        sa.Column("color_mode", sa.String(16), nullable=True),
        sa.Column("language", sa.String(16), nullable=True),
        sa.Column("response_language", sa.String(16), nullable=True),
        sa.Column("code_block_theme", sa.String(64), nullable=True),
        sa.Column("code_block_show_line_numbers", sa.Boolean(), nullable=True),
        sa.Column("code_block_wrap_long_lines", sa.Boolean(), nullable=True),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
    )


def downgrade():
    bind = op.get_bind()
    if _has(bind):
        op.drop_table(TABLE)
