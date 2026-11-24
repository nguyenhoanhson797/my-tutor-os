"""Allow the navigation and memory event types on the agent event log.

``navigate`` (an ``app.open`` button) and ``remembered`` (the facts a turn kept) join the allowed
``type`` values. The log stays append-only and seq ordered; only the CHECK list grows, and existing
rows are untouched.

Like 0027, the step looks the constraint up by what it says rather than by name, and replaces it
only when it is missing the new types. Downgrade removes the two new event types first, because the
narrower constraint cannot hold them.
"""

from alembic import op
import sqlalchemy as sa

revision = "0029_agent_navigation_events"
down_revision = "0028_agent_run_limits"
branch_labels = None
depends_on = None

TABLE = "platform_agent_events"
FALLBACK_NAME = "ck_platform_agent_events_ck_platform_agent_events_type"
PREVIOUS_TYPES = (
    "status",
    "content",
    "tool_call",
    "tool_result",
    "ask_user",
    "proposal",
    "error",
    "done",
    "thinking",
    "content_delta",
)
NEW_TYPES = ("navigate", "remembered")


def _type_constraint(bind):
    for constraint in sa.inspect(bind).get_check_constraints(TABLE):
        text = constraint.get("sqltext") or ""
        if "'tool_call'" in text and "type" in text:
            return constraint["name"] or FALLBACK_NAME, text
    return None, ""


def _quote(name):
    return '"' + name.replace('"', '""') + '"'


def _replace(types):
    """Swap the ``type`` CHECK for one that allows exactly ``types``.

    The name comes from the database and is used as it is, quoted, in plain SQL: passing it to
    ``op.drop_constraint`` would run it through the metadata naming convention a second time.
    """
    bind = op.get_bind()
    if not sa.inspect(bind).has_table(TABLE):
        return
    name, text = _type_constraint(bind)
    if name is not None and all(f"'{kind}'" in text for kind in types):
        if ("'navigate'" in text) == ("navigate" in types):
            return  # Already the shape this step wants.
    if name is not None:
        op.execute(f"ALTER TABLE {TABLE} DROP CONSTRAINT {_quote(name)}")
    quoted = ", ".join(f"'{kind}'" for kind in types)
    op.execute(
        f"ALTER TABLE {TABLE} ADD CONSTRAINT {_quote(name or FALLBACK_NAME)} "
        f"CHECK (type IN ({quoted}))"
    )


def upgrade():
    _replace((*PREVIOUS_TYPES, *NEW_TYPES))


def downgrade():
    bind = op.get_bind()
    if sa.inspect(bind).has_table(TABLE):
        quoted = ", ".join(f"'{kind}'" for kind in NEW_TYPES)
        op.execute(f"DELETE FROM {TABLE} WHERE type IN ({quoted})")
    _replace(PREVIOUS_TYPES)
