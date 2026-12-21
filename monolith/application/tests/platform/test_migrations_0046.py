"""The picker-flags migration (0046) against real PostgreSQL, plus its place in the chain.

Proves both columns arrive NOT NULL and default false (a model saved before the migration
stays visible and unpinned in the picker), that a second run is harmless, and that the
downgrade removes them again.
"""

from pathlib import Path
from uuid import uuid4

from alembic.config import Config
from alembic.script import ScriptDirectory
import sqlalchemy as sa

from tests.platform.test_migrations_0041 import _downgrade, _owner, _profile, _upgrade

MODELS = "platform_provider_models"
REVISION = "0046_provider_model_flags"
# The module name is longer than the revision string, which must fit alembic_version's
# varchar(32); the upgrade helpers import by module, the chain assertions read the revision.
MODULE = "0046_provider_model_picker_flags"


def _scripts():
    return ScriptDirectory.from_config(
        Config(str(Path(__file__).resolve().parents[2] / "alembic.ini"))
    )


def test_0046_extends_the_chain_behind_0045_and_leaves_one_head():
    scripts = _scripts()
    assert scripts.get_revision(REVISION).down_revision == "0045_rate_limit_windows"
    heads = scripts.get_heads()
    assert heads == ["0049_provider_profile_api_format"], "0049 extends this chain"
    reachable = [script.revision for script in scripts.walk_revisions("base", heads[0])]
    assert "0041_provider_profiles" in reachable


def test_0046_adds_picker_flags_that_default_false_and_downgrades_cleanly(pg_session):
    connection = pg_session.connection()
    _upgrade(connection, "0024_agent_model_settings")
    _upgrade(connection, "0035_tutor_backend", twice=False)
    _upgrade(connection, "0041_provider_profiles")

    tenant, user = _owner(connection)
    profile_id = _profile(connection, tenant, user)
    model_id = uuid4()
    connection.execute(
        sa.text(
            "INSERT INTO platform_provider_models (id, profile_id, model_id, created_at, updated_at) "
            "VALUES (:id, :profile, 'before-model', now(), now())"
        ),
        {"id": model_id, "profile": profile_id},
    )

    _upgrade(connection, MODULE)

    columns = {column["name"]: column for column in sa.inspect(connection).get_columns(MODELS)}
    assert "favourite" in columns
    assert "hidden" in columns
    assert columns["favourite"]["nullable"] is False
    assert columns["hidden"]["nullable"] is False
    flags = connection.execute(
        sa.text("SELECT favourite, hidden FROM platform_provider_models WHERE id = :id"),
        {"id": model_id},
    ).one()
    assert (flags[0], flags[1]) == (False, False)

    _downgrade(connection, MODULE)
    remaining = {column["name"] for column in sa.inspect(connection).get_columns(MODELS)}
    assert "favourite" not in remaining
    assert "hidden" not in remaining
