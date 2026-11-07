import os
from pathlib import Path
from uuid import uuid4

from alembic import command
from alembic.config import Config
import pytest
from sqlalchemy import inspect, text

from mytutoros.platform.database import make_engine

TABLE = "platform_course_invites"


@pytest.mark.integration
def test_0011_creates_course_invites_and_downgrades_cleanly():
    url = os.environ.get("PLATFORM_TEST_DATABASE_URL")
    if not url:
        pytest.skip("Explicit PostgreSQL test URL required")
    schema = "migration_0011_" + uuid4().hex
    engine = make_engine(url)
    config = Config(str(Path(__file__).resolve().parents[2] / "alembic.ini"))
    with engine.begin() as connection:
        connection.execute(text(f'CREATE SCHEMA "{schema}"'))
        connection.execute(text(f'SET LOCAL search_path TO "{schema}"'))
        config.attributes["connection"] = connection
        command.upgrade(config, "0010_google_identity")
        assert TABLE not in inspect(connection).get_table_names(schema=schema)
        command.upgrade(config, "0011_course_invites")
        inspector = inspect(connection)
        assert TABLE in inspector.get_table_names(schema=schema)
        unique = inspector.get_unique_constraints(TABLE, schema=schema)
        assert any(item["column_names"] == ["token_digest"] for item in unique)
        command.downgrade(config, "0010_google_identity")
        assert TABLE not in inspect(connection).get_table_names(schema=schema)
        command.upgrade(config, "0011_course_invites")
        assert TABLE in inspect(connection).get_table_names(schema=schema)
        connection.execute(text(f'DROP SCHEMA "{schema}" CASCADE'))
    engine.dispose()
