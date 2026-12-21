"""The profile API-format migration (0049) against real PostgreSQL, plus its place in the chain.

Applies 0024, 0035 and 0041 like ``platform_migrations/env.py`` does, inserts a profile saved
before the column existed, then 0049. Proves the column arrives NOT NULL and defaults ``auto``
(a profile saved earlier resolves exactly as before), that a second run is harmless, and that
the downgrade removes the column again.
"""

from pathlib import Path

from alembic.config import Config
from alembic.script import ScriptDirectory
import sqlalchemy as sa

from tests.platform.test_migrations_0041 import _downgrade, _owner, _profile, _upgrade

PROFILES = "platform_provider_profiles"
REVISION = "0049_provider_profile_api_format"
MODULE = "0049_provider_profile_api_format"


def _scripts():
    return ScriptDirectory.from_config(
        Config(str(Path(__file__).resolve().parents[2] / "alembic.ini"))
    )


def test_0049_extends_the_chain_behind_0048_and_leaves_one_head():
    scripts = _scripts()
    assert scripts.get_revision(REVISION).down_revision == "0048_agent_settings"
    heads = scripts.get_heads()
    assert heads == [REVISION]
    reachable = [script.revision for script in scripts.walk_revisions("base", heads[0])]
    assert "0041_provider_profiles" in reachable


def test_0049_adds_an_api_format_column_that_defaults_auto_and_downgrades_cleanly(pg_session):
    connection = pg_session.connection()
    _upgrade(connection, "0024_agent_model_settings")
    _upgrade(connection, "0035_tutor_backend", twice=False)
    _upgrade(connection, "0041_provider_profiles")

    tenant, user = _owner(connection)
    profile_id = _profile(connection, tenant, user)

    _upgrade(connection, MODULE)

    columns = {column["name"]: column for column in sa.inspect(connection).get_columns(PROFILES)}
    assert "api_format" in columns
    assert columns["api_format"]["nullable"] is False
    stored = connection.execute(
        sa.text("SELECT api_format FROM platform_provider_profiles WHERE id = :id"),
        {"id": profile_id},
    ).scalar_one()
    assert stored == "auto"

    _downgrade(connection, MODULE)
    assert "api_format" not in {
        column["name"] for column in sa.inspect(connection).get_columns(PROFILES)
    }
