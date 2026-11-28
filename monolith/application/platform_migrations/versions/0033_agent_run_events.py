"""Run envelope, per-call model usage, inputs and sub-agent spans on the agent event log.

The activity drawer needs four things the log does not carry today:

* a run envelope - ``run.started`` / ``run.finished`` around a task, with the engine, the
  model, the billing line and the resolved limits, so a run row exists in event order
  instead of being derived from the task row;
* ``model.call`` - one event per model call with the tokens and the cost the tracing
  client already parses, so the drawer shows a generation where Langfuse shows one;
* ``input`` - the user message, the context entries and the memory reads, one type with a
  ``kind`` discriminator;
* ``agent.started`` / ``agent.finished`` - sub-agent spans, which need somewhere to put a
  span identity, hence the two new nullable columns.

Both columns are nullable and unused by existing rows, so the change is additive: no data
rewrite, no backfill, and every event written before this migration reads back unchanged.
Downgrade drops the columns and restores the exact 14-type CHECK that 0031 left behind, so
a downgrade is a real reversal and not a no-op.

Like 0029 and 0031, the constraint is found by what it says rather than by name, because
the name depends on how it was created.
"""

from alembic import op
import sqlalchemy as sa

revision = "0033_agent_run_events"
down_revision = "0032_ui_preferences"
branch_labels = None
depends_on = None

TABLE = "platform_agent_events"
FALLBACK_NAME = "ck_platform_agent_events_type"
# What 0031 and the quiz work left on the table, in the order 0027 wrote them.
PREVIOUS_TYPES = (
    "status",
    "content",
    "tool_call",
    "tool_result",
    "thinking",
    "content_delta",
    "ask_user",
    "proposal",
    "navigate",
    "remembered",
    "error",
    "done",
    "quiz",
    "quiz_result",
)
# The run envelope, one event per model call, the inputs, and the sub-agent span pair.
NEW_TYPES = (
    "run.started",
    "run.finished",
    "model.call",
    "input",
    "agent.started",
    "agent.finished",
)
MARKERS = ("run.started", "model.call", "agent.finished")


def _type_constraint(bind):
    for constraint in sa.inspect(bind).get_check_constraints(TABLE):
        text = constraint.get("sqltext") or ""
        if "'tool_call'" in text and "type" in text:
            return constraint["name"] or FALLBACK_NAME, text
    return None, ""


def _quote(name):
    return '"' + name.replace('"', '""') + '"'


def _replace(types):
    """Rewrite the type CHECK to exactly ``types``. Safe to run twice."""
    bind = op.get_bind()
    if not sa.inspect(bind).has_table(TABLE):
        return
    name, text = _type_constraint(bind)
    if name is not None and all((f"'{kind}'" in text) == (kind in types) for kind in MARKERS):
        # The constraint already allows exactly this set for the markers we can distinguish,
        # so a second upgrade or downgrade leaves it alone.
        return
    if name is not None:
        op.execute(f"ALTER TABLE {TABLE} DROP CONSTRAINT {_quote(name)}")
    quoted = ", ".join(f"'{kind}'" for kind in types)
    op.execute(
        f"ALTER TABLE {TABLE} ADD CONSTRAINT {_quote(name or FALLBACK_NAME)} "
        f"CHECK (type IN ({quoted}))"
    )


def upgrade():
    _replace((*PREVIOUS_TYPES, *NEW_TYPES))
    bind = op.get_bind()
    if not sa.inspect(bind).has_table(TABLE):
        return
    columns = {column["name"] for column in sa.inspect(bind).get_columns(TABLE)}
    if "span_id" not in columns:
        op.add_column(TABLE, sa.Column("span_id", sa.Uuid(), nullable=True))
    if "parent_span_id" not in columns:
        op.add_column(TABLE, sa.Column("parent_span_id", sa.Uuid(), nullable=True))
    op.create_index(
        "ix_platform_agent_events_task_span",
        TABLE,
        ["task_id", "span_id"],
        unique=False,
        if_not_exists=True,
    )


def downgrade():
    bind = op.get_bind()
    if sa.inspect(bind).has_table(TABLE):
        op.drop_index(
            "ix_platform_agent_events_task_span", table_name=TABLE, if_exists=True
        )
        columns = {column["name"] for column in sa.inspect(bind).get_columns(TABLE)}
        if "parent_span_id" in columns:
            op.drop_column(TABLE, "parent_span_id")
        if "span_id" in columns:
            op.drop_column(TABLE, "span_id")
    _replace(PREVIOUS_TYPES)
