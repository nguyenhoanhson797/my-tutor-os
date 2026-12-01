"""Layered spend caps: member-default scope and monthly token caps.

``platform_agent_policy_settings`` gains the ``member_default`` scope (a workspace's policy for
members who set nothing of their own) and a ``monthly_tokens`` column, so every spend layer
carries daily and monthly values for USD and tokens. The ``scope`` column widens from 10 to 16
characters to hold the new name.

The per-layer model, resolution and enforcement live in
``mytutoros.platform.agent.spend_limits``; this migration only changes storage. Rows are
optional at every layer, so an untouched table keeps today's env-only caps.

Downgrade deletes ``member_default`` rows (they are policy, and removing them reverts members
to inherit), drops ``monthly_tokens`` and restores the previous constraints. The other rows are
kept: their columns all still exist on the way down.
"""

from alembic import op
import sqlalchemy as sa

revision = "0037_agent_spend_limits"
down_revision = "0036_agent_workspace_skills"
branch_labels = None
depends_on = None

POLICY = "platform_agent_policy_settings"
SCOPE_CHECK = "ck_agent_policy_settings_scope"
OWNER_CHECK = "ck_agent_policy_settings_owner"
MONTHLY_TOKENS_CHECK = "ck_agent_policy_settings_monthly_tokens"


def upgrade():
    op.alter_column(POLICY, "scope", existing_type=sa.String(10), type_=sa.String(16))
    op.add_column(POLICY, sa.Column("monthly_tokens", sa.Integer(), nullable=True))
    op.create_check_constraint(
        MONTHLY_TOKENS_CHECK,
        POLICY,
        "monthly_tokens IS NULL OR monthly_tokens >= 0",
    )
    # The scope and owner checks name the allowed values, so they are replaced, not widened.
    op.drop_constraint(SCOPE_CHECK, POLICY, type_="check")
    op.create_check_constraint(
        SCOPE_CHECK,
        POLICY,
        "scope IN ('global', 'tenant', 'user', 'member_default')",
    )
    op.drop_constraint(OWNER_CHECK, POLICY, type_="check")
    op.create_check_constraint(
        OWNER_CHECK,
        POLICY,
        "(scope = 'global' AND tenant_id IS NULL AND user_id IS NULL) "
        "OR (scope = 'tenant' AND tenant_id IS NOT NULL AND user_id IS NULL) "
        "OR (scope = 'user' AND tenant_id IS NOT NULL AND user_id IS NOT NULL) "
        "OR (scope = 'member_default' AND tenant_id IS NOT NULL AND user_id IS NULL)",
    )
    # One member-default row per workspace, matching the global/tenant/user uniqueness.
    op.execute(
        f"CREATE UNIQUE INDEX uq_agent_policy_settings_member_default ON {POLICY} (tenant_id) "
        "WHERE scope = 'member_default'"
    )


def downgrade():
    op.execute(f"DELETE FROM {POLICY} WHERE scope = 'member_default'")
    op.execute("DROP INDEX IF EXISTS uq_agent_policy_settings_member_default")
    op.drop_constraint(SCOPE_CHECK, POLICY, type_="check")
    op.create_check_constraint(
        SCOPE_CHECK,
        POLICY,
        "scope IN ('global', 'tenant', 'user')",
    )
    op.drop_constraint(OWNER_CHECK, POLICY, type_="check")
    op.create_check_constraint(
        OWNER_CHECK,
        POLICY,
        "(scope = 'global' AND tenant_id IS NULL AND user_id IS NULL) "
        "OR (scope = 'tenant' AND tenant_id IS NOT NULL AND user_id IS NULL) "
        "OR (scope = 'user' AND tenant_id IS NOT NULL AND user_id IS NOT NULL)",
    )
    op.drop_constraint(MONTHLY_TOKENS_CHECK, POLICY, type_="check")
    op.drop_column(POLICY, "monthly_tokens")
    op.alter_column(POLICY, "scope", existing_type=sa.String(16), type_=sa.String(10))
