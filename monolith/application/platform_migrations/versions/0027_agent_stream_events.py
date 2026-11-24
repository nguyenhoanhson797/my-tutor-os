"""Allow the live-narration event types on the agent event log.

``thinking`` and ``content_delta`` join the allowed ``type`` values, so a run can stream its
reasoning and its answer as it is written. The log stays append-only and seq ordered; only the
CHECK list grows. Existing rows are untouched.

A table created by 0013 on a fresh database already has the full list (it is built from the
model), so the step looks the constraint up by what it says rather than by name, and replaces it
only when it is missing a type. Downgrade restores the earlier list; it first removes the two new
event types, because the narrower constraint cannot hold them.
"""

from alembic import op
import sqlalchemy as sa

revision = "0027_agent_stream_events"
down_revision = "0026_course_search"
branch_labels = None
depends_on = None

TABLE = "platform_agent_events"
FALLBACK_NAME = "ck_platform_agent_events_ck_platform_agent_events_type"
BASE_TYPES = ("status", "content", "tool_call", "tool_result", "ask_user", "proposal", "error", "done")
NEW_TYPES = ("thinking", "content_delta")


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

    The name comes from the database, so it is used as it is, quoted, in plain SQL. Passing it to
    ``op.drop_constraint`` would run it through the metadata naming convention a second time
    (``ck_%(table_name)s_...``) and look for a constraint that does not exist.
    """
    bind = op.get_bind()
    if not sa.inspect(bind).has_table(TABLE):
        return
    name, text = _type_constraint(bind)
    if name is not None and ("'thinking'" in text) == (len(types) > len(BASE_TYPES)):
        return  # Already the shape this step wants.
    if name is not None:
        op.execute(f"ALTER TABLE {TABLE} DROP CONSTRAINT {_quote(name)}")
    quoted = ", ".join(f"'{kind}'" for kind in types)
    op.execute(
        f"ALTER TABLE {TABLE} ADD CONSTRAINT {_quote(name or FALLBACK_NAME)} "
        f"CHECK (type IN ({quoted}))"
    )


def upgrade():
    _replace((*BASE_TYPES, *NEW_TYPES))


def downgrade():
    bind = op.get_bind()
    if sa.inspect(bind).has_table(TABLE):
        quoted = ", ".join(f"'{kind}'" for kind in NEW_TYPES)
        op.execute(f"DELETE FROM {TABLE} WHERE type IN ({quoted})")
    _replace(BASE_TYPES)
