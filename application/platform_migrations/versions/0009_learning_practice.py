"""Persist private flashcard ratings after the frozen learning baseline."""

from alembic import op
import sqlalchemy as sa
from sqlalchemy.dialects.postgresql import JSONB

revision = "0009_learning_practice"
down_revision = "0008_operations"
branch_labels = None
depends_on = None


def upgrade():
    columns = {
        column["name"]
        for column in sa.inspect(op.get_bind()).get_columns("platform_learning_progress")
    }
    # Transitional installations may have used evolving ORM metadata in revision 0003.
    if "practice_state" not in columns:
        op.add_column(
            "platform_learning_progress",
            sa.Column(
                "practice_state", JSONB(), nullable=False, server_default=sa.text("'{}'::jsonb")
            ),
        )


def downgrade():
    # Reverting this feature explicitly removes ratings; earlier revisions cannot use them.
    op.drop_column("platform_learning_progress", "practice_state")
