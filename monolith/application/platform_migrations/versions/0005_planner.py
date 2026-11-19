"""Learner-owned goals, proposals, mastery evidence and controlled memory."""

from alembic import op

revision = "0005_planner"
down_revision = "0004_sharing"
branch_labels = None
depends_on = None


def domain_tables():
    from mytutoros.platform.mastery.models import Evidence
    from mytutoros.platform.memory.models import MemoryFact, MemoryPreference
    from mytutoros.platform.planner.models import Goal, LearningPlan, LearningProfile, PlanCommand

    return [
        x.__table__
        for x in (
            Goal,
            LearningProfile,
            LearningPlan,
            PlanCommand,
            MemoryPreference,
            MemoryFact,
            Evidence,
        )
    ]


def upgrade():
    for table in domain_tables():
        table.create(op.get_bind())


def downgrade():
    for table in reversed(domain_tables()):
        table.drop(op.get_bind())
