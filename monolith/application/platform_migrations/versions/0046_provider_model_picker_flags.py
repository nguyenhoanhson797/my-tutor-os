"""Per-model favourite and hidden flags on a provider profile's models.

``platform_provider_models`` gains ``favourite`` and ``hidden``, both booleans defaulting to
false, so every model saved before this migration stays visible and unordered, exactly as
before. ``favourite`` pins a model to the top of its owner's chat picker, within its profile;
``hidden`` removes a model from the picker for new picks. Neither flag touches credential or
billing resolution: a conversation already pinned to a hidden model keeps running, and the
saved tutor default still resolves (and stays listed, labelled hidden) when it names one.

Every step is guarded, so a second run is harmless. Downgrade drops both columns, and with
them the record of which models were pinned or hidden; a downgrade is for a rollback, not a
routine step.
"""

from alembic import op
import sqlalchemy as sa

revision = "0046_provider_model_flags"
down_revision = "0045_rate_limit_windows"
branch_labels = None
depends_on = None

MODELS = "platform_provider_models"


def _columns(bind, table):
    return {column["name"] for column in sa.inspect(bind).get_columns(table)}


def upgrade():
    bind = op.get_bind()
    columns = _columns(bind, MODELS)
    for name in ("favourite", "hidden"):
        if name not in columns:
            op.add_column(
                MODELS,
                sa.Column(name, sa.Boolean(), nullable=False, server_default=sa.false()),
            )


def downgrade():
    bind = op.get_bind()
    columns = _columns(bind, MODELS)
    for name in ("hidden", "favourite"):
        if name in columns:
            op.drop_column(MODELS, name)
