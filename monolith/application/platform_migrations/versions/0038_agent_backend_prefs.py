"""Per-engine preferences for the AI & Models page (0.0.8 slice 2c).

``platform_agent_backend_prefs`` stores, per owner and engine, the two fields the
first slice of the page writes: whether the engine is offered in the tutor
backend picker (``enabled``, default true) and the display name the owner gave
it (``display_name``, null keeps the detection label). ``backend_id`` is a
detected probe id (``claude``) or the literal ``"provider"`` for the API
provider row.

A missing row means the defaults, so no existing behaviour changes: every
engine stays listed exactly as detection reports it, and no tutor backend
choice is touched. Downgrade drops the table; the owner's toggles and names go
with it, and the recovery is to set them again in Settings.
"""

from alembic import op
import sqlalchemy as sa

revision = "0038_agent_backend_prefs"
down_revision = "0037_agent_spend_limits"
branch_labels = None
depends_on = None

TABLE = "platform_agent_backend_prefs"


def upgrade():
    bind = op.get_bind()
    if sa.inspect(bind).has_table(TABLE):
        return
    op.create_table(
        TABLE,
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column("tenant_id", sa.Uuid(), sa.ForeignKey("platform_tenants.id"), nullable=False),
        sa.Column("user_id", sa.Uuid(), sa.ForeignKey("platform_users.id"), nullable=False),
        sa.Column("backend_id", sa.String(length=40), nullable=False),
        sa.Column("enabled", sa.Boolean(), nullable=False, server_default=sa.true()),
        sa.Column("display_name", sa.String(length=80), nullable=True),
        sa.Column("updated_by", sa.Uuid(), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.UniqueConstraint(
            "tenant_id",
            "user_id",
            "backend_id",
            name="uq_agent_backend_prefs_owner_backend",
        ),
    )


def downgrade():
    bind = op.get_bind()
    if not sa.inspect(bind).has_table(TABLE):
        return
    op.drop_table(TABLE)
