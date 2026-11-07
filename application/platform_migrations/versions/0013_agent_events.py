"""Ordered, append-only agent task events read through a seq cursor."""

from alembic import op

revision = "0013_agent_events"
down_revision = "0012_authoring_metadata"
branch_labels = None
depends_on = None


def upgrade():
    from mytutoros.platform.agent.events import AgentEvent

    AgentEvent.__table__.create(op.get_bind())


def downgrade():
    from mytutoros.platform.agent.events import AgentEvent

    AgentEvent.__table__.drop(op.get_bind())
