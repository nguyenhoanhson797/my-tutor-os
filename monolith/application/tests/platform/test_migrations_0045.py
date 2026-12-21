"""Migration 0045 (rate-limit windows): its place in the chain and its agreement with the model.

The chain and parity tests run anywhere: the migration is applied to an in-memory SQLite and the
reflected table is compared with ``RateLimitWindow``, so a column or index added to one and not the
other fails here, before the PostgreSQL step. The last test applies it to real PostgreSQL.
"""

from importlib import import_module
from pathlib import Path

from alembic.config import Config
from alembic.migration import MigrationContext
from alembic.operations import Operations
from alembic.script import ScriptDirectory
import sqlalchemy as sa

from mytutoros.platform.database import Base
from mytutoros.platform.ratelimit_store import RateLimitWindow
from tests.platform.test_migrations_0041 import _downgrade, _upgrade

TABLE = "platform_rate_limits"
REVISION = "0045_rate_limit_windows"


def _scripts():
    return ScriptDirectory.from_config(
        Config(str(Path(__file__).resolve().parents[2] / "alembic.ini"))
    )


def test_0045_extends_the_chain_behind_0044_and_leaves_one_head():
    scripts = _scripts()
    assert scripts.get_revision(REVISION).down_revision == "0044_provider_profile_enabled"
    heads = scripts.get_heads()
    assert heads == ["0049_provider_profile_api_format"], "0049 extends this chain"
    reachable = [script.revision for script in scripts.walk_revisions("base", heads[0])]
    assert "0041_provider_profiles" in reachable


def _shape(inspector):
    columns = {
        column["name"]: (column["nullable"], getattr(column["type"], "length", None))
        for column in inspector.get_columns(TABLE)
    }
    indexes = {
        index["name"]: (tuple(index["column_names"]), bool(index["unique"]))
        for index in inspector.get_indexes(TABLE)
    }
    primary_key = tuple(inspector.get_pk_constraint(TABLE)["constrained_columns"])
    return columns, indexes, primary_key


def test_0045_creates_exactly_what_the_model_declares_and_is_idempotent():
    declared = sa.create_engine("sqlite://")
    migrated = sa.create_engine("sqlite://")
    RateLimitWindow.__table__.create(declared)
    module = import_module(f"platform_migrations.versions.{REVISION}")
    with migrated.begin() as connection:
        context = MigrationContext.configure(connection, opts={"target_metadata": Base.metadata})
        with Operations.context(context):
            module.upgrade()
            module.upgrade()
    assert _shape(sa.inspect(migrated)) == _shape(sa.inspect(declared))
    # The pruning query orders by expires_at, so the index must exist by that name.
    assert "ix_platform_rate_limits_expires_at" in _shape(sa.inspect(migrated))[1]
    with migrated.begin() as connection:
        with Operations.context(MigrationContext.configure(connection)):
            module.downgrade()
            module.downgrade()
    assert not sa.inspect(migrated).has_table(TABLE)


def test_0045_applies_to_postgresql_twice_and_downgrades_cleanly(pg_session):
    connection = pg_session.connection()
    # The fixture creates the table from the model; start from the state before 0045.
    connection.execute(sa.text(f"DROP TABLE {TABLE}"))
    _upgrade(connection, REVISION)
    inspector = sa.inspect(connection)
    assert inspector.has_table(TABLE)
    assert "ix_platform_rate_limits_expires_at" in {
        index["name"] for index in inspector.get_indexes(TABLE)
    }
    assert inspector.get_pk_constraint(TABLE)["constrained_columns"] == ["key_hash"]
    _downgrade(connection, REVISION)
    assert not sa.inspect(connection).has_table(TABLE)
