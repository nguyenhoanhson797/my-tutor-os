"""Editable ceilings and the settings audit trail.

``platform_agent_policy_settings`` carries the caps the settings screen edits (global, per tenant,
per member) and the platform-wide ``allow_platform_key`` flag. A missing row means "fall back to
the layer below, then the environment", so the table can be empty without changing today's caps.

``platform_agent_settings_audit`` is append-only: action, actor, scope, provider, model and the
names of changed fields. It never stores a key or a ``last4``.

Downgrade drops both tables. It does not touch provider keys or prices (migration 0024).
"""

from alembic import op
import sqlalchemy as sa
from sqlalchemy.dialects import postgresql

revision = "0025_agent_policy_settings"
down_revision = "0024_agent_model_settings"
branch_labels = None
depends_on = None

POLICY = "platform_agent_policy_settings"
AUDIT = "platform_agent_settings_audit"


def _has(bind, table):
    return sa.inspect(bind).has_table(table)


def upgrade():
    bind = op.get_bind()
    if not _has(bind, POLICY):
        op.create_table(
            POLICY,
            sa.Column("id", sa.Uuid(), primary_key=True),
            sa.Column("tenant_id", sa.Uuid(), sa.ForeignKey("platform_tenants.id"), nullable=True),
            sa.Column("user_id", sa.Uuid(), sa.ForeignKey("platform_users.id"), nullable=True),
            sa.Column("scope", sa.String(10), nullable=False),
            sa.Column("daily_usd", sa.Numeric(12, 6), nullable=True),
            sa.Column("monthly_usd", sa.Numeric(12, 6), nullable=True),
            sa.Column("daily_tokens", sa.Integer(), nullable=True),
            sa.Column("allow_platform_key", sa.Boolean(), nullable=True),
            sa.Column("updated_by", sa.Uuid(), nullable=True),
            sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
            sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
            sa.CheckConstraint(
                "scope IN ('global', 'tenant', 'user')", name="ck_agent_policy_settings_scope"
            ),
            sa.CheckConstraint(
                "(scope = 'global' AND tenant_id IS NULL AND user_id IS NULL) "
                "OR (scope = 'tenant' AND tenant_id IS NOT NULL AND user_id IS NULL) "
                "OR (scope = 'user' AND tenant_id IS NOT NULL AND user_id IS NOT NULL)",
                name="ck_agent_policy_settings_owner",
            ),
            sa.CheckConstraint(
                "daily_usd IS NULL OR daily_usd >= 0",
                name="ck_agent_policy_settings_daily_usd",
            ),
            sa.CheckConstraint(
                "monthly_usd IS NULL OR monthly_usd >= 0",
                name="ck_agent_policy_settings_monthly_usd",
            ),
            sa.CheckConstraint(
                "daily_tokens IS NULL OR daily_tokens >= 0",
                name="ck_agent_policy_settings_daily_tokens",
            ),
        )
        op.create_index(
            "ix_agent_policy_settings_tenant_user",
            POLICY,
            ["tenant_id", "user_id", "scope"],
        )
        # One row per scope: a race cannot create two global rows or two tenant rows.
        op.execute(
            f"CREATE UNIQUE INDEX uq_agent_policy_settings_global ON {POLICY} (scope) "
            "WHERE scope = 'global'"
        )
        op.execute(
            f"CREATE UNIQUE INDEX uq_agent_policy_settings_tenant ON {POLICY} (tenant_id, scope) "
            "WHERE scope = 'tenant'"
        )
        op.execute(
            f"CREATE UNIQUE INDEX uq_agent_policy_settings_user ON {POLICY} (tenant_id, user_id, scope) "
            "WHERE scope = 'user'"
        )
    if not _has(bind, AUDIT):
        op.create_table(
            AUDIT,
            sa.Column("id", sa.Uuid(), primary_key=True),
            sa.Column("tenant_id", sa.Uuid(), sa.ForeignKey("platform_tenants.id"), nullable=False),
            sa.Column("actor_id", sa.Uuid(), sa.ForeignKey("platform_users.id"), nullable=False),
            sa.Column("actor_role", sa.String(24), nullable=False),
            sa.Column("action", sa.String(32), nullable=False),
            sa.Column("scope", sa.String(16), nullable=False),
            sa.Column("provider", sa.String(64), nullable=True),
            sa.Column("model", sa.String(200), nullable=True),
            sa.Column("changed_fields", postgresql.JSONB(), nullable=False),
            sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
            sa.CheckConstraint(
                "action IN "
                "('settings_saved','key_saved','key_rotated','key_deleted','limits_saved')",
                name="ck_agent_settings_audit_action",
            ),
            sa.CheckConstraint(
                "scope IN ('user','workspace','tenant','global')",
                name="ck_agent_settings_audit_scope",
            ),
        )
        op.create_index(
            "ix_agent_settings_audit_tenant_created",
            AUDIT,
            ["tenant_id", "created_at"],
        )
        op.create_index(
            "ix_agent_settings_audit_actor_created",
            AUDIT,
            ["actor_id", "created_at"],
        )


def downgrade():
    bind = op.get_bind()
    if _has(bind, AUDIT):
        op.drop_table(AUDIT)
    if _has(bind, POLICY):
        op.drop_table(POLICY)
