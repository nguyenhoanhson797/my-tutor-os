"""Migration 0023 (memory notes): the L2 note table and the consolidation ledger."""

import os
from pathlib import Path
from uuid import uuid4

from alembic import command
from alembic.config import Config
from alembic.script import ScriptDirectory
import pytest
from sqlalchemy import inspect, text

from mytutoros.platform.database import make_engine

NOTES = "platform_memory_notes"
LEDGER = "platform_memory_consolidations"


def _config():
    return Config(str(Path(__file__).resolve().parents[2] / "alembic.ini"))


def _tables(connection, schema):
    return set(inspect(connection).get_table_names(schema=schema))


def test_0023_follows_0022_and_stays_in_the_chain_to_head():
    scripts = ScriptDirectory.from_config(_config())
    assert scripts.get_revision("0023_memory_notes").down_revision == "0022_memory_l3"
    head = scripts.get_current_head()
    assert scripts.get_heads() == [head]
    # Later migrations may add to the chain, but 0023 must stay reachable from the head.
    assert "0023_memory_notes" in [
        script.revision for script in scripts.walk_revisions("base", head)
    ]


@pytest.mark.integration
def test_0023_creates_both_tables_enforces_their_keys_and_downgrades():
    url = os.environ.get("PLATFORM_TEST_DATABASE_URL")
    if not url or not os.environ.get("PLATFORM_DATABASE_URL"):
        pytest.skip("Explicit PostgreSQL test and platform database URLs required")
    schema = "migration_0023_" + uuid4().hex
    engine = make_engine(url)
    config = _config()
    tenant_id, user_id, enrollment_id = uuid4(), uuid4(), uuid4()
    try:
        with engine.begin() as connection:
            connection.execute(text(f'CREATE SCHEMA "{schema}"'))
            connection.execute(text(f'SET LOCAL search_path TO "{schema}"'))
            config.attributes["connection"] = connection
            command.upgrade(config, "0022_memory_l3")
            assert {NOTES, LEDGER}.isdisjoint(_tables(connection, schema))

            command.upgrade(config, "0023_memory_notes")
            assert {NOTES, LEDGER} <= _tables(connection, schema)
            note_columns = {c["name"] for c in inspect(connection).get_columns(NOTES)}
            assert {
                "id",
                "tenant_id",
                "user_id",
                "enrollment_id",
                "text",
                "sources",
                "edited_by_user",
                "revision",
                "created_at",
                "updated_at",
            } <= note_columns
            ledger_columns = {c["name"] for c in inspect(connection).get_columns(LEDGER)}
            assert {
                "id",
                "tenant_id",
                "user_id",
                "day",
                "state",
                "evidence_through",
                "usage",
                "reason",
                "created_at",
            } <= ledger_columns

            connection.execute(
                text(
                    f"INSERT INTO {LEDGER} (id, tenant_id, user_id, day, state, usage, created_at) "
                    "VALUES (:id, :t, :u, '2026-11-06', 'queued', CAST('{}' AS jsonb), now())"
                ),
                {"id": uuid4(), "t": tenant_id, "u": user_id},
            )
            duplicate = connection.begin_nested()
            with pytest.raises(Exception, match="duplicate key|unique"):
                connection.execute(
                    text(
                        f"INSERT INTO {LEDGER} (id, tenant_id, user_id, day, state, usage, "
                        "created_at) VALUES (:id, :t, :u, '2026-11-06', 'queued', "
                        "CAST('{}' AS jsonb), now())"
                    ),
                    {"id": uuid4(), "t": tenant_id, "u": user_id},
                )
            duplicate.rollback()
            for attempt in range(2):
                note = connection.begin_nested()
                try:
                    connection.execute(
                        text(
                            f"INSERT INTO {NOTES} (id, tenant_id, user_id, enrollment_id, text, "
                            "sources, edited_by_user, revision, created_at, updated_at) VALUES "
                            "(:id, :t, :u, :e, 'n', CAST('[]' AS jsonb), false, 1, now(), now())"
                        ),
                        {"id": uuid4(), "t": tenant_id, "u": user_id, "e": enrollment_id},
                    )
                    note.commit()
                except Exception:
                    note.rollback()
                    assert attempt == 1, "Only the second note for one enrollment may fail"

            command.downgrade(config, "0022_memory_l3")
            assert {NOTES, LEDGER}.isdisjoint(_tables(connection, schema))
            command.upgrade(config, "0023_memory_notes")
            assert {NOTES, LEDGER} <= _tables(connection, schema)
    finally:
        with engine.begin() as connection:
            connection.execute(text(f'DROP SCHEMA IF EXISTS "{schema}" CASCADE'))
        engine.dispose()
