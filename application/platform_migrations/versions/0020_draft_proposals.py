"""Durable draft proposals and builder conversations.

Proposals move from ``platform_agent_tasks.output["proposal"]`` to their own table; a
conversation becomes a row on ``platform_agent_conversations`` instead of an id carried
only inside task inputs. Agent tasks gain a plain ``conversation_id`` column linking a
turn to its conversation.

Backfills (both no-ops on a fresh chain, both idempotent):
- pending output-staged proposals become rows keyed by their task id; non-pending
  snapshots stay where they are, and the service still answers them through its
  output fallback;
- every task carrying a conversation id gets its conversation row and its column set.

Downgrade drops the two tables and the column. The backfilled data is not restored into
outputs: pre-0020 clients read proposals through the service layer, which falls back to
the table, not to the column.
"""

from alembic import op
import sqlalchemy as sa

revision = "0020_draft_proposals"
down_revision = "0019_learning_paths"
branch_labels = None
depends_on = None

TASKS = "platform_agent_tasks"
CONVERSATIONS = "platform_agent_conversations"
PROPOSALS = "platform_draft_proposals"
# Only well-formed identifiers are linked; anything else was never addressable through
# the UUID-typed route or input schema.
UUID_TEXT = "^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$"


def _columns(bind, table):
    return {column["name"] for column in sa.inspect(bind).get_columns(table)}


def _backfill_conversations(bind):
    bind.execute(
        sa.text(
            f"""
            INSERT INTO {CONVERSATIONS} (id, tenant_id, user_id, created_at)
            SELECT DISTINCT ON (t.tenant_id, t.user_id, t.inputs->>'conversation_id')
                   (t.inputs->>'conversation_id')::uuid, t.tenant_id, t.user_id,
                   t.created_at
            FROM {TASKS} t
            WHERE t.inputs ? 'conversation_id'
              AND t.inputs->>'conversation_id' ~ :pattern
            ORDER BY t.tenant_id, t.user_id, t.inputs->>'conversation_id', t.created_at
            ON CONFLICT DO NOTHING
            """
        ),
        {"pattern": UUID_TEXT},
    )
    bind.execute(
        sa.text(
            f"""
            UPDATE {TASKS}
            SET conversation_id = (inputs->>'conversation_id')::uuid
            WHERE conversation_id IS NULL
              AND inputs ? 'conversation_id'
              AND inputs->>'conversation_id' ~ :pattern
            """
        ),
        {"pattern": UUID_TEXT},
    )


def _backfill_proposals(bind):
    bind.execute(
        sa.text(
            f"""
            INSERT INTO {PROPOSALS} (
                id, task_id, tenant_id, course_id, author_id, base_revision, ops, summary,
                status, created_at, updated_at
            )
            SELECT t.id, t.id, t.tenant_id,
                   (t.output->'proposal'->>'course_id')::uuid,
                   t.user_id,
                   (t.output->'proposal'->>'base_revision')::int,
                   t.output->'proposal'->'ops',
                   COALESCE(t.output->'proposal'->>'summary', ''),
                   'pending',
                   t.created_at,
                   t.created_at
            FROM {TASKS} t
            WHERE t.output ? 'proposal'
              AND t.output->'proposal'->>'status' = 'pending'
              AND t.output->'proposal'->>'course_id' ~ :pattern
              AND EXISTS (
                  SELECT 1 FROM platform_courses c
                  WHERE c.id = (t.output->'proposal'->>'course_id')::uuid
              )
            ON CONFLICT DO NOTHING
            """
        ),
        {"pattern": UUID_TEXT},
    )


def upgrade():
    from mytutoros.platform.agent.models import AgentConversation, DraftProposal

    bind = op.get_bind()
    AgentConversation.__table__.create(bind, checkfirst=True)
    DraftProposal.__table__.create(bind, checkfirst=True)
    if "conversation_id" not in _columns(bind, TASKS):
        op.add_column(TASKS, sa.Column("conversation_id", sa.Uuid(), nullable=True))
    _backfill_conversations(bind)
    _backfill_proposals(bind)


def downgrade():
    from mytutoros.platform.agent.models import AgentConversation, DraftProposal

    bind = op.get_bind()
    DraftProposal.__table__.drop(bind, checkfirst=True)
    AgentConversation.__table__.drop(bind, checkfirst=True)
    if "conversation_id" in _columns(bind, TASKS):
        op.drop_column(TASKS, "conversation_id")
