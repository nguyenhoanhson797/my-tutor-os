"""Per-user agent keys, mode settings, sub-agents and skills (item 77, slice A).

Four new per-user tables, pure DDL, no data movement:

- ``platform_agent_agent_bindings`` binds an open key (``default``, ``main:<mode>``,
  ``sub:<slug>``; shape checked in ``run_models``, not by a DB constraint) to one of the
  owner's provider profiles. ``provider_id`` restricts profile deletion while bound.
- ``platform_agent_mode_settings`` is the user's guideline and typed config per mode;
  ``mode`` carries a check constraint for the three code-defined modes.
- ``platform_agent_subagents`` holds the canonical AGENT.md ``source_text`` (hashed in
  ``source_sha``) beside the validated projection columns written from the parse.
- ``platform_agent_skills`` holds SKILL.md-shaped cards (name/description/body).

Providers stay in ``platform_provider_profiles`` / ``platform_provider_models`` (0041):
the memo's ``platform_agent_providers`` names never landed on main, so the foreign keys
here reference the profile tables that exist. Legacy rows are untouched; retiring them is
a later slice. Every step is guarded, so a second run is harmless.
"""

from alembic import op
import sqlalchemy as sa
from sqlalchemy.dialects import postgresql

revision = "0048_agent_settings"
down_revision = "0047_agent_task_activity"
branch_labels = None
depends_on = None

BINDINGS = "platform_agent_agent_bindings"
MODE_SETTINGS = "platform_agent_mode_settings"
SUBAGENTS = "platform_agent_subagents"
SKILLS = "platform_agent_skills"
PROFILES = "platform_provider_profiles"


def _fk_profiles(name, *, nullable):
    return sa.Column(
        name,
        sa.Uuid(),
        sa.ForeignKey(f"{PROFILES}.id", ondelete="RESTRICT"),
        nullable=nullable,
    )


def upgrade():
    bind = op.get_bind()
    inspector = sa.inspect(bind)
    if not inspector.has_table(BINDINGS):
        op.create_table(
            BINDINGS,
            sa.Column("id", sa.Uuid(), primary_key=True),
            sa.Column("tenant_id", sa.Uuid(), sa.ForeignKey("platform_tenants.id"), nullable=False),
            sa.Column("user_id", sa.Uuid(), sa.ForeignKey("platform_users.id"), nullable=False),
            sa.Column("agent_key", sa.String(length=80), nullable=False),
            _fk_profiles("provider_id", nullable=False),
            sa.Column("model", sa.String(length=200), nullable=False),
            sa.Column(
                "params", postgresql.JSONB(), nullable=False, server_default=sa.text("'{}'")
            ),
            sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
            sa.UniqueConstraint(
                "tenant_id", "user_id", "agent_key", name="uq_agent_bindings_owner_key"
            ),
        )
    if not inspector.has_table(MODE_SETTINGS):
        op.create_table(
            MODE_SETTINGS,
            sa.Column("id", sa.Uuid(), primary_key=True),
            sa.Column("tenant_id", sa.Uuid(), sa.ForeignKey("platform_tenants.id"), nullable=False),
            sa.Column("user_id", sa.Uuid(), sa.ForeignKey("platform_users.id"), nullable=False),
            sa.Column("mode", sa.String(length=5), nullable=False),
            sa.Column(
                "guideline", sa.String(length=1400), nullable=False, server_default=sa.text("''")
            ),
            sa.Column(
                "config", postgresql.JSONB(), nullable=False, server_default=sa.text("'{}'")
            ),
            sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
            sa.UniqueConstraint(
                "tenant_id", "user_id", "mode", name="uq_agent_mode_settings_owner_mode"
            ),
            sa.CheckConstraint(
                "mode IN ('chat','build','teach')", name="ck_agent_mode_settings_mode"
            ),
        )
    if not inspector.has_table(SUBAGENTS):
        op.create_table(
            SUBAGENTS,
            sa.Column("id", sa.Uuid(), primary_key=True),
            sa.Column("tenant_id", sa.Uuid(), sa.ForeignKey("platform_tenants.id"), nullable=False),
            sa.Column("user_id", sa.Uuid(), sa.ForeignKey("platform_users.id"), nullable=False),
            sa.Column("source_text", sa.String(length=16000), nullable=False),
            sa.Column("source_sha", sa.String(length=64), nullable=False),
            sa.Column("name", sa.String(length=40), nullable=False),
            sa.Column("description", sa.String(length=200), nullable=False),
            sa.Column(
                "tools",
                postgresql.ARRAY(sa.Text()),
                nullable=False,
                server_default=sa.text("'{}'::text[]"),
            ),
            sa.Column(
                "skills",
                postgresql.ARRAY(sa.Text()),
                nullable=False,
                server_default=sa.text("'{}'::text[]"),
            ),
            sa.Column(
                "modes",
                postgresql.ARRAY(sa.Text()),
                nullable=False,
                server_default=sa.text("'{}'::text[]"),
            ),
            sa.Column(
                "budget", postgresql.JSONB(), nullable=False, server_default=sa.text("'{}'")
            ),
            _fk_profiles("provider_id", nullable=True),
            sa.Column(
                "enabled", sa.Boolean(), nullable=False, server_default=sa.text("true")
            ),
            sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
            sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
            sa.Index(
                "uq_agent_subagents_owner_name",
                sa.text("lower(name)"),
                "tenant_id",
                "user_id",
                unique=True,
            ),
        )
    if not inspector.has_table(SKILLS):
        op.create_table(
            SKILLS,
            sa.Column("id", sa.Uuid(), primary_key=True),
            sa.Column("tenant_id", sa.Uuid(), sa.ForeignKey("platform_tenants.id"), nullable=False),
            sa.Column("user_id", sa.Uuid(), sa.ForeignKey("platform_users.id"), nullable=False),
            sa.Column("name", sa.String(length=40), nullable=False),
            sa.Column("description", sa.String(length=120), nullable=False),
            sa.Column("body", sa.String(length=4000), nullable=False),
            sa.Column(
                "enabled", sa.Boolean(), nullable=False, server_default=sa.text("true")
            ),
            sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
            sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
            sa.Index(
                "uq_agent_skills_owner_name",
                sa.text("lower(name)"),
                "tenant_id",
                "user_id",
                unique=True,
            ),
        )


def downgrade():
    bind = op.get_bind()
    inspector = sa.inspect(bind)
    for table in (SKILLS, SUBAGENTS, MODE_SETTINGS, BINDINGS):
        if inspector.has_table(table):
            op.drop_table(table)
