"""Learner activity log for streaks, and per-user notifications."""

from alembic import op

revision = "0016_learner_activity"  # alembic_version.version_num is varchar(32)
# Revisions 0014 and 0015 are not in this branch; 0013 is the current head.
down_revision = "0013_agent_events"
branch_labels = None
depends_on = None


def upgrade():
    from mytutoros.platform.learning.models import LearningActivity
    from mytutoros.platform.notifications.models import Notification

    LearningActivity.__table__.create(op.get_bind())
    Notification.__table__.create(op.get_bind())


def downgrade():
    from mytutoros.platform.learning.models import LearningActivity
    from mytutoros.platform.notifications.models import Notification

    Notification.__table__.drop(op.get_bind())
    LearningActivity.__table__.drop(op.get_bind())
