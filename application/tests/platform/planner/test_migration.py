import importlib.util
import os
from pathlib import Path
from uuid import uuid4

from alembic.migration import MigrationContext
from alembic.operations import Operations
import pytest
from sqlalchemy import inspect, text

from mytutoros.platform.database import make_engine


def test_0005_upgrade_downgrade_on_real_postgresql():
    url = os.environ.get("PLATFORM_TEST_DATABASE_URL")
    if not url:
        pytest.skip("Explicit real PostgreSQL test URL required")
    engine = make_engine(url)
    schema = "planner_migration_" + uuid4().hex
    versions = Path(__file__).resolve().parents[3] / "platform_migrations" / "versions"
    with engine.begin() as connection:
        connection.execute(text(f'CREATE SCHEMA "{schema}"'))
        connection.execute(text(f'SET LOCAL search_path TO "{schema}"'))
        context = MigrationContext.configure(connection)
        try:
            with Operations.context(context):
                for name in (
                    "0001_platform",
                    "0002_courses",
                    "0003_learning",
                    "0004_sharing",
                    "0005_planner",
                ):
                    spec = importlib.util.spec_from_file_location(name, versions / f"{name}.py")
                    module = importlib.util.module_from_spec(spec)
                    spec.loader.exec_module(module)
                    module.upgrade()
                before = set(inspect(connection).get_table_names(schema=schema))
                tables = {table.name for table in module.domain_tables()}
                assert len(tables) == 7 and tables <= before
                module.downgrade()
                after = set(inspect(connection).get_table_names(schema=schema))
                assert before - after == tables
                assert "platform_learning_enrollments" in after
                module.upgrade()
                assert tables <= set(inspect(connection).get_table_names(schema=schema))
        finally:
            connection.execute(text("SET LOCAL search_path TO public"))
            connection.execute(text(f'DROP SCHEMA "{schema}" CASCADE'))
    engine.dispose()
