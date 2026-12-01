"""Workspace skills: the tutor's per-workspace skill cards and their on/off switch.

``platform_agent_workspace_skills`` holds the cards a workspace added from a SKILL.md file.
The runtime reads only ``enabled`` rows into the mode skill index and ``skill.read``, so the
switch is honoured on the next turn. One row per name per workspace (unique index); a name
that a built-in mode card claims is refused by the service, not by this schema.

The rows are guidance the model is shown, never credentials: the body is course-adjacent
prose a workspace admin wrote. Downgrade drops the table, which deletes every workspace's
added skills - the files live with the uploader, so a re-add restores them.
"""

from alembic import op
import sqlalchemy as sa

revision = "0036_agent_workspace_skills"
down_revision = "0035_tutor_backend"
branch_labels = None
depends_on = None

SKILLS = "platform_agent_workspace_skills"


def _has(bind, table):
    return sa.inspect(bind).has_table(table)


def upgrade():
    bind = op.get_bind()
    if _has(bind, SKILLS):
        return
    op.create_table(
        SKILLS,
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column("tenant_id", sa.Uuid(), sa.ForeignKey("platform_tenants.id"), nullable=False),
        sa.Column("name", sa.String(40), nullable=False),
        sa.Column("description", sa.String(200), nullable=False),
        sa.Column("body", sa.String(4000), nullable=False),
        sa.Column("enabled", sa.Boolean(), nullable=False),
        sa.Column("added_by", sa.Uuid(), sa.ForeignKey("platform_users.id"), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.UniqueConstraint("tenant_id", "name", name="uq_agent_workspace_skill_name"),
    )
    op.create_index("ix_agent_workspace_skills_tenant_enabled", SKILLS, ["tenant_id", "enabled"])


def downgrade():
    bind = op.get_bind()
    if _has(bind, SKILLS):
        op.drop_table(SKILLS)
