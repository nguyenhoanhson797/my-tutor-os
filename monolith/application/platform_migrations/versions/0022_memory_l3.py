"""L3 memory: four categories, a source on every fact, and the onboarding state.

``platform_memory_facts.source`` is ``user`` (the learner stated it) or ``noticed`` (the
system saved it). Existing rows are all ``user``. Categories move from the three legacy
names to the four L3 names: ``preference`` to ``preferences``, ``user_fact`` to
``profile`` and ``temporary`` to ``recent``. ``platform_memory_preferences`` gains a
nullable ``onboarding_state``. Each step is guarded: a fresh chain creates both tables from
the live models, which already carry the columns, and the category remap then touches no
row.

Downgrade maps the categories back (``scope`` has no legacy name and becomes
``user_fact``), deletes ``noticed`` facts because the old schema cannot tell them from
confirmed ones, and drops both columns.
"""

from alembic import op
import sqlalchemy as sa

revision = "0022_memory_l3"
down_revision = "0021_home_conversations"
branch_labels = None
depends_on = None

FACTS = "platform_memory_facts"
PREFERENCES = "platform_memory_preferences"


def _columns(bind, table):
    return {column["name"] for column in sa.inspect(bind).get_columns(table)}


def upgrade():
    bind = op.get_bind()
    if "source" not in _columns(bind, FACTS):
        op.add_column(
            FACTS,
            sa.Column("source", sa.String(10), nullable=False, server_default="user"),
        )
    if "onboarding_state" not in _columns(bind, PREFERENCES):
        op.add_column(PREFERENCES, sa.Column("onboarding_state", sa.String(10), nullable=True))
    bind.execute(
        sa.text(
            f"""
            UPDATE {FACTS}
            SET category = CASE category
                WHEN 'preference' THEN 'preferences'
                WHEN 'user_fact' THEN 'profile'
                WHEN 'temporary' THEN 'recent'
            END
            WHERE category IN ('preference', 'user_fact', 'temporary')
            """
        )
    )


def downgrade():
    bind = op.get_bind()
    if "source" in _columns(bind, FACTS):
        bind.execute(sa.text(f"DELETE FROM {FACTS} WHERE source = 'noticed'"))
    bind.execute(
        sa.text(
            f"""
            UPDATE {FACTS}
            SET category = CASE category
                WHEN 'preferences' THEN 'preference'
                WHEN 'recent' THEN 'temporary'
                ELSE 'user_fact'
            END
            """
        )
    )
    if "source" in _columns(bind, FACTS):
        op.drop_column(FACTS, "source")
    if "onboarding_state" in _columns(bind, PREFERENCES):
        op.drop_column(PREFERENCES, "onboarding_state")
