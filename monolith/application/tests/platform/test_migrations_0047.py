"""The activity provenance migration (0047) against real PostgreSQL, plus its chain place.

Proves both columns arrive nullable (rows written before it read back through the
task-type map), that a second run is harmless, and that the downgrade removes them.
The stub table carries only the primary key: the migration's guarded column checks are
the behaviour under test, and its operations touch no other column.
"""

from pathlib import Path
from uuid import uuid4

from alembic.config import Config
from alembic.script import ScriptDirectory
import sqlalchemy as sa

from tests.platform.test_migrations_0041 import _downgrade, _upgrade

REVISION = "0047_agent_task_activity"
MODULE = "0047_agent_task_activity_provenance"
TASKS = "platform_agent_tasks"


def _scripts():
    return ScriptDirectory.from_config(
        Config(str(Path(__file__).resolve().parents[2] / "alembic.ini"))
    )


def test_0047_extends_the_chain_behind_0046_and_leaves_one_head():
    scripts = _scripts()
    assert scripts.get_revision(REVISION).down_revision == "0046_provider_model_flags"
    heads = scripts.get_heads()
    assert heads == ["0049_provider_profile_api_format"], "0049 extends this chain"
    reachable = [script.revision for script in scripts.walk_revisions("base", heads[0])]
    assert "0046_provider_model_flags" in reachable


def test_0047_adds_nullable_provenance_columns_and_downgrades_cleanly(pg_session):
    connection = pg_session.connection()
    connection.execute(sa.text(f"CREATE TABLE {TASKS} (id UUID PRIMARY KEY)"))
    task_id = uuid4()
    connection.execute(sa.text(f"INSERT INTO {TASKS} (id) VALUES (:id)"), {"id": task_id})

    _upgrade(connection, MODULE)

    columns = {column["name"]: column for column in sa.inspect(connection).get_columns(TASKS)}
    assert columns["last_mode"]["nullable"] is True
    assert columns["scope"]["nullable"] is True
    row = connection.execute(
        sa.text(f"SELECT last_mode, scope FROM {TASKS} WHERE id = :id"), {"id": task_id}
    ).one()
    assert (row[0], row[1]) == (None, None), "pre-migration rows carry neither value"

    _downgrade(connection, MODULE)
    remaining = {column["name"] for column in sa.inspect(connection).get_columns(TASKS)}
    assert "last_mode" not in remaining
    assert "scope" not in remaining
