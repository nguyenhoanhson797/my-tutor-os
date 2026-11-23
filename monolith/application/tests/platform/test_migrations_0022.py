"""Migration 0022 (L3 memory): category remap, the source column and the onboarding state.

A fresh chain builds the memory tables from the live models, so the new columns already
exist there. The upgrade is exercised on a schema with those columns removed, which is the
state of a database created before this revision.
"""

import os
from pathlib import Path
from uuid import uuid4

from alembic import command
from alembic.config import Config
from alembic.script import ScriptDirectory
import pytest
from sqlalchemy import inspect, text

from mytutoros.platform.database import make_engine

FACTS = "platform_memory_facts"
PREFERENCES = "platform_memory_preferences"


def _config():
    return Config(str(Path(__file__).resolve().parents[2] / "alembic.ini"))


def _columns(connection, table):
    return {column["name"] for column in inspect(connection).get_columns(table)}


def _drop_if_present(connection, table, name):
    if name in _columns(connection, table):
        connection.execute(text(f'ALTER TABLE "{table}" DROP COLUMN "{name}"'))


def _add_fact(connection, tenant_id, user_id, category, body):
    connection.execute(
        text(
            f"INSERT INTO {FACTS} "
            "(id, tenant_id, user_id, category, text, confidence, user_confirmed, "
            "provenance, revision, created_at, updated_at) VALUES "
            "(:id, :tenant, :user, :category, :body, 1.0, true, CAST('{}' AS jsonb), 1, "
            "now(), now())"
        ),
        {
            "id": uuid4(),
            "tenant": tenant_id,
            "user": user_id,
            "category": category,
            "body": body,
        },
    )


def _categories(connection):
    rows = connection.execute(text(f"SELECT text, category FROM {FACTS} ORDER BY text"))
    return {row.text: row.category for row in rows}


def test_0022_follows_0021_and_is_the_head_of_its_chain():
    scripts = ScriptDirectory.from_config(_config())
    assert scripts.get_revision("0022_memory_l3").down_revision == "0021_home_conversations"


@pytest.mark.integration
def test_0022_upgrade_remaps_categories_and_downgrade_restores_them():
    url = os.environ.get("PLATFORM_TEST_DATABASE_URL")
    if not url or not os.environ.get("PLATFORM_DATABASE_URL"):
        pytest.skip("Explicit PostgreSQL test and platform database URLs required")
    schema = "migration_0022_" + uuid4().hex
    engine = make_engine(url)
    config = _config()
    try:
        with engine.begin() as connection:
            connection.execute(text(f'CREATE SCHEMA "{schema}"'))
            connection.execute(text(f'SET LOCAL search_path TO "{schema}"'))
            config.attributes["connection"] = connection
            command.upgrade(config, "0021_home_conversations")
            _drop_if_present(connection, FACTS, "source")
            _drop_if_present(connection, PREFERENCES, "onboarding_state")
            tenant_id, user_id = uuid4(), uuid4()
            for category, body in (
                ("preference", "a-preference"),
                ("user_fact", "b-user-fact"),
                ("temporary", "c-temporary"),
            ):
                _add_fact(connection, tenant_id, user_id, category, body)

            command.upgrade(config, "0022_memory_l3")
            assert _categories(connection) == {
                "a-preference": "preferences",
                "b-user-fact": "profile",
                "c-temporary": "recent",
            }
            assert "source" in _columns(connection, FACTS)
            sources = connection.execute(text(f"SELECT DISTINCT source FROM {FACTS}")).all()
            assert [row.source for row in sources] == ["user"]
            assert "onboarding_state" in _columns(connection, PREFERENCES)

            # A second upgrade of the same schema state must not raise.
            command.downgrade(config, "0021_home_conversations")
            command.upgrade(config, "0022_memory_l3")

            connection.execute(
                text(f"UPDATE {FACTS} SET source = 'noticed' WHERE text = 'a-preference'")
            )
            _add_fact(connection, tenant_id, user_id, "scope", "d-scope")
            command.downgrade(config, "0021_home_conversations")
            assert _categories(connection) == {
                "b-user-fact": "user_fact",
                "c-temporary": "temporary",
                "d-scope": "user_fact",
            }
            assert "source" not in _columns(connection, FACTS)
            assert "onboarding_state" not in _columns(connection, PREFERENCES)
    finally:
        with engine.begin() as connection:
            connection.execute(text(f'DROP SCHEMA IF EXISTS "{schema}" CASCADE'))
        engine.dispose()
