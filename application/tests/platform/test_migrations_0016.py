import os
from pathlib import Path
from uuid import uuid4

from alembic import command
from alembic.config import Config
import pytest
from sqlalchemy import inspect, text

from mytutoros.platform.database import make_engine

TABLES = ("platform_learning_activity", "platform_notifications")


@pytest.mark.integration
def test_0016_creates_activity_and_notifications_and_downgrades_cleanly():
    url = os.environ.get("PLATFORM_TEST_DATABASE_URL")
    if not url:
        pytest.skip("Explicit PostgreSQL test URL required")
    schema = "migration_0016_" + uuid4().hex
    engine = make_engine(url)
    config = Config(str(Path(__file__).resolve().parents[2] / "alembic.ini"))
    with engine.begin() as connection:
        connection.execute(text(f'CREATE SCHEMA "{schema}"'))
        connection.execute(text(f'SET LOCAL search_path TO "{schema}"'))
        config.attributes["connection"] = connection
        command.upgrade(config, "0013_agent_events")
        names = inspect(connection).get_table_names(schema=schema)
        assert not set(TABLES) & set(names)
        command.upgrade(config, "0016_learner_activity")
        names = inspect(connection).get_table_names(schema=schema)
        assert set(TABLES) <= set(names)
        command.downgrade(config, "0013_agent_events")
        names = inspect(connection).get_table_names(schema=schema)
        assert not set(TABLES) & set(names)
        command.upgrade(config, "0016_learner_activity")
        connection.execute(text(f'DROP SCHEMA "{schema}" CASCADE'))
    engine.dispose()
