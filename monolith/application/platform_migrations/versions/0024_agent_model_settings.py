"""Provider, model, key and price configuration for the agent (BYOK).

``platform_agent_model_settings`` holds at most one row per member (``scope='user'``) and one
per tenant (``scope='workspace'``). ``platform_agent_model_prices`` holds the USD price per
million tokens for a provider/model pair. No key material appears in either table in clear:
``key_ciphertext`` is sealed by ``agent/keyvault.py``.

The settings tables are read and written while the agent is off, so that a user can configure
before enablement. Neither table grants anything: authorization, the off switch and the budgets
are still enforced per request.

Downgrade drops both tables, which removes every stored key (they cannot be recovered).
"""

from alembic import op
import sqlalchemy as sa

revision = "0024_agent_model_settings"
down_revision = "0023_memory_notes"
branch_labels = None
depends_on = None

SETTINGS = "platform_agent_model_settings"
PRICES = "platform_agent_model_prices"


def _has(bind, table):
    return sa.inspect(bind).has_table(table)


def upgrade():
    bind = op.get_bind()
    if not _has(bind, SETTINGS):
        op.create_table(
            SETTINGS,
            sa.Column("id", sa.Uuid(), primary_key=True),
            sa.Column("tenant_id", sa.Uuid(), sa.ForeignKey("platform_tenants.id"), nullable=False),
            sa.Column("user_id", sa.Uuid(), sa.ForeignKey("platform_users.id"), nullable=True),
            sa.Column("scope", sa.String(10), nullable=False),
            sa.Column("provider", sa.String(40), nullable=True),
            sa.Column("model", sa.String(200), nullable=True),
            sa.Column("base_url", sa.String(500), nullable=True),
            sa.Column("key_ciphertext", sa.String(2000), nullable=True),
            sa.Column("key_last4", sa.String(4), nullable=True),
            sa.Column("key_updated_at", sa.DateTime(timezone=True), nullable=True),
            sa.Column("updated_by", sa.Uuid(), nullable=True),
            sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
            sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
            sa.CheckConstraint(
                "scope IN ('user', 'workspace')", name="ck_agent_model_settings_scope"
            ),
            sa.CheckConstraint(
                "(scope = 'user' AND user_id IS NOT NULL) OR (scope = 'workspace' AND user_id IS NULL)",
                name="ck_agent_model_settings_owner",
            ),
        )
        op.create_index(
            "ix_agent_model_settings_tenant_user",
            SETTINGS,
            ["tenant_id", "user_id", "scope"],
        )
        # Partial unique indexes: one user row per member, one workspace row per tenant. A plain
        # unique constraint would not bind the workspace rows, because their user_id is NULL.
        op.execute(
            f"CREATE UNIQUE INDEX uq_agent_model_settings_user ON {SETTINGS} (tenant_id, user_id, scope) "
            "WHERE scope = 'user'"
        )
        op.execute(
            f"CREATE UNIQUE INDEX uq_agent_model_settings_workspace ON {SETTINGS} (tenant_id, scope) "
            "WHERE scope = 'workspace'"
        )
    if not _has(bind, PRICES):
        op.create_table(
            PRICES,
            sa.Column("provider", sa.String(40), primary_key=True),
            sa.Column("model", sa.String(200), primary_key=True),
            sa.Column("in_per_mtok", sa.Numeric(12, 6), nullable=False),
            sa.Column("out_per_mtok", sa.Numeric(12, 6), nullable=False),
            sa.Column("updated_by", sa.Uuid(), nullable=True),
            sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
            sa.CheckConstraint(
                "in_per_mtok >= 0 AND out_per_mtok >= 0",
                name="ck_agent_model_prices_non_negative",
            ),
        )


def downgrade():
    bind = op.get_bind()
    if _has(bind, PRICES):
        op.drop_table(PRICES)
    if _has(bind, SETTINGS):
        op.drop_table(SETTINGS)
