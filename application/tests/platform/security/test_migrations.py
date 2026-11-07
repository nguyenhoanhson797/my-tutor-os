import os
from pathlib import Path
from uuid import uuid4

from alembic import command
from alembic.config import Config
import pytest
from sqlalchemy import inspect, text

from mytutoros.platform.database import make_engine


@pytest.mark.integration
def test_postgres_upgrade_downgrade_upgrade_in_isolated_schema():
    url = os.environ.get("PLATFORM_TEST_DATABASE_URL")
    if not url:
        pytest.skip("Explicit PostgreSQL test URL required")
    schema = "migration_platform_" + uuid4().hex
    engine = make_engine(url)
    config = Config(str(Path(__file__).resolve().parents[3] / "alembic.ini"))
    with engine.begin() as connection:
        connection.execute(text(f'CREATE SCHEMA "{schema}"'))
        connection.execute(text(f'SET LOCAL search_path TO "{schema}"'))
        config.attributes["connection"] = connection
        command.upgrade(config, "head")
        assert "platform_jobs" in inspect(connection).get_table_names(schema=schema)
        command.downgrade(config, "base")
        assert inspect(connection).get_table_names(schema=schema) == ["alembic_version"]
        command.upgrade(config, "head")
        assert "platform_rate_buckets" in inspect(connection).get_table_names(schema=schema)
        connection.execute(text(f'DROP SCHEMA "{schema}" CASCADE'))
    engine.dispose()
