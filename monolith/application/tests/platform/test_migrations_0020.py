"""Migration 0020 (draft proposals): chain, backfill, and real downgrade.

The upgrade is exercised on a schema stamped at 0019 with the conversation column
removed, which is the state a database created before this revision is in. A fresh chain
creates the agent task table from the live model, so the column already exists there and
the migration must tolerate both shapes.
"""

import json
import os
from pathlib import Path
from uuid import uuid4

from alembic import command
from alembic.config import Config
from alembic.script import ScriptDirectory
import pytest
import sqlalchemy as sa
from sqlalchemy import inspect, text

from mytutoros.platform.database import make_engine

TASKS = "platform_agent_tasks"
CONVERSATIONS = "platform_agent_conversations"
PROPOSALS = "platform_draft_proposals"


def _drop_column_if_present(connection, table, name):
    columns = {column["name"] for column in inspect(connection).get_columns(table)}
    if name in columns:
        connection.execute(text(f'ALTER TABLE "{table}" DROP COLUMN "{name}"'))


def _add_job(connection, job_id, tenant_id, user_id, key):
    connection.execute(
        text(
            "INSERT INTO platform_jobs "
            "(id, tenant_id, actor_id, session_id, kind, resource_kind, resource_id, "
            "resource_tenant_id, resource_owner_id, idempotency_key, request_digest, "
            "payload, state, attempt_count, max_attempts, available_at, created_at, "
            "updated_at) VALUES "
            "(:id, :tenant, :actor, :session, 'agent.execute.v1', 'agent_task', :resource, "
            ":tenant, :actor, :key, :digest, CAST('{}' AS jsonb), 'succeeded', 1, 3, "
            "now(), now(), now())"
        ),
        {
            "id": job_id,
            "tenant": tenant_id,
            "actor": user_id,
            "session": uuid4(),
            "resource": uuid4(),
            "key": key,
            "digest": "a" * 64,
        },
    )


def _add_task(connection, tenant_id, user_id, conversation_id, course_id, output, created_at):
    task_id, job_id = uuid4(), uuid4()
    _add_job(connection, job_id, tenant_id, user_id, f"job-{created_at}")
    inputs = {"message": "Add a module"}
    if conversation_id is not None:
        inputs["conversation_id"] = conversation_id
    if course_id is not None:
        inputs["course_id"] = course_id
    connection.execute(
        text(
            f"INSERT INTO {TASKS} "
            "(id, tenant_id, user_id, job_id, task_type, inputs, output, created_at) VALUES "
            "(:id, :tenant, :user, :job, 'builder_chat', "
            "CAST(:inputs AS jsonb), CAST(:output AS jsonb), :created_at)"
        ),
        {
            "id": task_id,
            "tenant": tenant_id,
            "user": user_id,
            "job": job_id,
            "inputs": json.dumps(inputs),
            "output": output,
            "created_at": created_at,
        },
    )
    return task_id


def _proposal_output(course_id, status, *, task_id=None, base_revision=1):
    return json.dumps(
        {
            "text": "Staged",
            "proposal": {
                "id": str(task_id or uuid4()),
                "course_id": str(course_id),
                "base_revision": base_revision,
                "ops": [{"op": "add_module", "module": {"title": "A"}, "index": 1}],
                "summary": "Add module A",
                "status": status,
                "created_at": "2026-11-02T00:00:00+00:00",
            },
        }
    )


def test_0020_chain_has_one_head():
    config = Config(str(Path(__file__).resolve().parents[2] / "alembic.ini"))
    scripts = ScriptDirectory.from_config(config)
    # The head comes from the script directory, so adding a migration never breaks this test.
    # get_current_head raises if the chain forks, which is the one-head assertion.
    head = scripts.get_current_head()
    assert scripts.get_heads() == [head]
    assert (
        ScriptDirectory.from_config(config).get_revision("0020_draft_proposals").down_revision
        == "0019_learning_paths"
    )


@pytest.mark.integration
def test_0020_upgrade_backfills_and_downgrade_cleans_up():
    url = os.environ.get("PLATFORM_TEST_DATABASE_URL")
    if not url or not os.environ.get("PLATFORM_DATABASE_URL"):
        pytest.skip("Explicit PostgreSQL test and platform database URLs required")
    schema = "migration_0020_" + uuid4().hex
    engine = make_engine(url)
    config = Config(str(Path(__file__).resolve().parents[2] / "alembic.ini"))
    try:
        with engine.begin() as connection:
            connection.execute(text(f'CREATE SCHEMA "{schema}"'))
            connection.execute(text(f'SET LOCAL search_path TO "{schema}"'))
            config.attributes["connection"] = connection
            command.upgrade(config, "0019_learning_paths")
            # Simulate a database stamped at 0019: agent tasks predate the conversation
            # column, and no proposal or conversation rows exist.
            _drop_column_if_present(connection, TASKS, "conversation_id")
            tenant_id, user_id, course_id = uuid4(), uuid4(), uuid4()
            missing_course_id = uuid4()
            connection.execute(
                text(
                    "INSERT INTO platform_tenants (id, name, kind, created_at) VALUES "
                    "(:id, 'Tenant', 'personal', now())"
                ),
                {"id": tenant_id},
            )
            connection.execute(
                text(
                    "INSERT INTO platform_users "
                    "(id, email, display_name, password_hash, email_verified, is_operator, "
                    "disabled, created_at) VALUES "
                    "(:id, :email, 'Author', 'hash', true, false, false, now())"
                ),
                {"id": user_id, "email": f"{user_id.hex}@example.test"},
            )
            connection.execute(
                text(
                    "INSERT INTO platform_courses "
                    "(id, tenant_id, owner_id, revision, title, description, topic, level, "
                    "language, visibility, content, imported, created_at, updated_at) VALUES "
                    "(:id, :tenant, :owner, 1, 'Course', '', '', 'beginner', 'en', 'private', "
                    "CAST('{}' AS jsonb), false, now(), now())"
                ),
                {"id": course_id, "tenant": tenant_id, "owner": user_id},
            )

            shared_conversation = uuid4()
            solo_conversation = uuid4()
            # Two turns of one conversation; the first predates the second, so the
            # backfilled conversation row must carry its timestamp.
            first_turn = _add_task(
                connection,
                tenant_id,
                user_id,
                str(shared_conversation),
                str(course_id),
                '{"text": "Hi"}',
                "2026-01-01T12:00:00+00:00",
            )
            conversation_task = _add_task(
                connection,
                tenant_id,
                user_id,
                str(shared_conversation),
                str(course_id),
                _proposal_output(course_id, "pending", task_id=None),
                "2026-01-02T00:00:00+00:00",
            )
            solo_task = _add_task(
                connection,
                tenant_id,
                user_id,
                str(solo_conversation),
                str(course_id),
                None,
                "2026-01-02T12:00:00+00:00",
            )
            pending_task = _add_task(
                connection,
                tenant_id,
                user_id,
                None,
                str(course_id),
                _proposal_output(course_id, "pending"),
                "2026-01-03T00:00:00+00:00",
            )
            accepted_task = _add_task(
                connection,
                tenant_id,
                user_id,
                None,
                str(course_id),
                _proposal_output(course_id, "accepted"),
                "2026-01-04T00:00:00+00:00",
            )
            # A pending proposal whose course is gone must not break the backfill.
            orphan_task = _add_task(
                connection,
                tenant_id,
                user_id,
                None,
                str(missing_course_id),
                _proposal_output(missing_course_id, "pending"),
                "2026-01-05T00:00:00+00:00",
            )
            # A legacy identifier that is not a UUID is skipped by every backfill step.
            junk_task = _add_task(
                connection,
                tenant_id,
                user_id,
                "not-a-uuid",
                None,
                '{"text": "Hello"}',
                "2026-01-06T00:00:00+00:00",
            )

            command.upgrade(config, "0020_draft_proposals")
            columns = {column["name"]: column for column in inspect(connection).get_columns(TASKS)}
            assert columns["conversation_id"]["nullable"] is True
            tables = set(inspect(connection).get_table_names(schema=schema))
            assert {CONVERSATIONS, PROPOSALS} <= tables

            # Every well-formed conversation id became one row per owner, stamped with
            # the earliest task; the junk identifier is skipped everywhere.
            conversations = connection.execute(
                text(f"SELECT id, tenant_id, user_id, created_at FROM {CONVERSATIONS}")
            ).all()
            assert {(row[0], row[1], row[2]) for row in conversations} == {
                (shared_conversation, tenant_id, user_id),
                (solo_conversation, tenant_id, user_id),
            }
            shared_created = next(row[3] for row in conversations if row[0] == shared_conversation)
            assert shared_created.isoformat().startswith("2026-01-01T12:00")
            linked = dict(
                connection.execute(text(f"SELECT id, conversation_id FROM {TASKS}")).all()
            )
            assert linked[first_turn] == shared_conversation
            assert linked[conversation_task] == shared_conversation
            assert linked[solo_task] == solo_conversation
            assert linked[pending_task] is None
            assert linked[junk_task] is None

            # Pending proposals with an existing course become rows keyed by their task;
            # non-pending snapshots and orphans of missing courses stay output-only.
            proposals = connection.execute(
                text(
                    f"SELECT id, task_id, tenant_id, course_id, author_id, base_revision, "
                    f"ops, summary, status FROM {PROPOSALS}"
                )
            ).all()
            assert len(proposals) == 2
            by_task = {row[1]: row for row in proposals}
            assert set(by_task) == {conversation_task, pending_task}
            for task_id in (conversation_task, pending_task):
                row = by_task[task_id]
                assert row[0] == task_id and row[2] == tenant_id and row[4] == user_id
                assert row[3] == course_id and row[5] == 1
                assert row[6][0]["op"] == "add_module" and row[7] == "Add module A"
                assert row[8] == "pending"

            command.downgrade(config, "0019_learning_paths")
            tables = set(inspect(connection).get_table_names(schema=schema))
            assert {CONVERSATIONS, PROPOSALS}.isdisjoint(tables)
            assert "conversation_id" not in {
                column["name"] for column in inspect(connection).get_columns(TASKS)
            }
            # The task rows and their output snapshots are untouched by the downgrade.
            assert connection.scalar(text(f"SELECT count(*) FROM {TASKS}")) == 7
            restored = connection.execute(
                text(f"SELECT output->'proposal'->>'status' FROM {TASKS} WHERE id = :id"),
                {"id": pending_task},
            ).scalar()
            assert restored == "pending"

            # A re-upgrade on the downgraded shape rebuilds the same backfill.
            command.upgrade(config, "0020_draft_proposals")
            assert connection.scalar(text(f"SELECT count(*) FROM {PROPOSALS}")) == 2
            assert connection.scalar(text(f"SELECT count(*) FROM {CONVERSATIONS}")) == 2
    finally:
        with engine.begin() as connection:
            connection.execute(text(f'DROP SCHEMA IF EXISTS "{schema}" CASCADE'))
        engine.dispose()
