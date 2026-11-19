"""Optional assistance results correlated with foundation durable jobs."""

from alembic import op

revision = "0006_agent"
down_revision = "0005_planner"
branch_labels = None
depends_on = None


def upgrade():
    from mytutoros.platform.agent.models import AgentTask

    AgentTask.__table__.create(op.get_bind())


def downgrade():
    from mytutoros.platform.agent.models import AgentTask

    AgentTask.__table__.drop(op.get_bind())
