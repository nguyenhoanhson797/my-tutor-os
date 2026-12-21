"""The enable flag migration (0044) against real PostgreSQL, plus its place in the chain.

Applies 0041 through a context that configures the metadata naming convention like
``platform_migrations/env.py`` does, then 0044. Proves that the column arrives NOT NULL and
defaults true (a profile saved before the migration stays enabled), that a second run is
harmless, and that the downgrade removes the column again.
"""

from importlib import import_module
from pathlib import Path
from uuid import uuid4

from alembic.config import Config
from alembic.script import ScriptDirectory
import sqlalchemy as sa

from tests.platform.test_migrations_0041 import _downgrade, _owner, _upgrade

PROFILES = "platform_provider_profiles"


def _scripts():
    return ScriptDirectory.from_config(
        Config(str(Path(__file__).resolve().parents[2] / "alembic.ini"))
    )


def test_0044_extends_the_chain_behind_0043_and_leaves_one_head():
    scripts = _scripts()
    assert scripts.get_revision("0044_provider_profile_enabled").down_revision == (
        "0043_rights_request_lifecycle"
    )
    heads = scripts.get_heads()
    assert heads == ["0049_provider_profile_api_format"], "0049 extends this chain"
    reachable = [script.revision for script in scripts.walk_revisions("base", heads[0])]
    assert "0041_provider_profiles" in reachable


def test_0044_adds_an_enabled_column_that_defaults_true_and_downgrades_cleanly(pg_session):
    connection = pg_session.connection()
    _upgrade(connection, "0024_agent_model_settings")
    _upgrade(connection, "0035_tutor_backend", twice=False)
    _upgrade(connection, "0041_provider_profiles")

    tenant, user = _owner(connection)
    profile_id = uuid4()
    connection.execute(
        sa.text(
            "INSERT INTO platform_provider_profiles (id, tenant_id, user_id, name, created_at, "
            "updated_at) VALUES (:id, :tenant, :user, 'Before', now(), now())"
        ),
        {"id": profile_id, "tenant": tenant, "user": user},
    )

    _upgrade(connection, "0044_provider_profile_enabled")

    columns = {column["name"]: column for column in sa.inspect(connection).get_columns(PROFILES)}
    assert "enabled" in columns
    assert columns["enabled"]["nullable"] is False
    enabled = connection.execute(
        sa.text("SELECT enabled FROM platform_provider_profiles WHERE id = :id"),
        {"id": profile_id},
    ).scalar_one()
    assert enabled is True

    _downgrade(connection, "0044_provider_profile_enabled")
    assert "enabled" not in {
        column["name"] for column in sa.inspect(connection).get_columns(PROFILES)
    }
