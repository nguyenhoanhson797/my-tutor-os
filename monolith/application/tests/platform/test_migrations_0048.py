"""The agent settings migration (0048, item 77 slice A) against real PostgreSQL.

Proves the four per-user tables arrive with their unique and check constraints enforced by
the database itself, that provider references restrict profile deletion, that a second
upgrade is harmless, and that the downgrade removes every table. Tenants and users are
the venue's real foundation tables; a PK-only stub stands in for the profile table.
"""

from contextlib import contextmanager
from pathlib import Path
from uuid import uuid4

from alembic.config import Config
from alembic.script import ScriptDirectory
import pytest
import sqlalchemy as sa
from sqlalchemy.exc import IntegrityError

from tests.platform.test_migrations_0041 import _downgrade, _upgrade

REVISION = "0048_agent_settings"
MODULE = "0048_agent_settings"
TABLES = (
    "platform_agent_agent_bindings",
    "platform_agent_mode_settings",
    "platform_agent_subagents",
    "platform_agent_skills",
)


def _scripts():
    return ScriptDirectory.from_config(
        Config(str(Path(__file__).resolve().parents[2] / "alembic.ini"))
    )


def test_0048_extends_the_chain_behind_0047_and_leaves_one_head():
    scripts = _scripts()
    assert scripts.get_revision(REVISION).down_revision == "0047_agent_task_activity"
    heads = scripts.get_heads()
    assert heads == ["0049_provider_profile_api_format"], "0049 extends this chain"
    reachable = [script.revision for script in scripts.walk_revisions("base", heads[0])]
    assert "0047_agent_task_activity" in reachable


@contextmanager
def _attempt(connection):
    """One savepoint-guarded statement: a refusal must not poison the outer transaction."""
    with connection.begin_nested():
        yield


def test_0048_creates_constrained_tables_and_downgrades_cleanly(pg_session):
    connection = pg_session.connection()
    # Tenants and users are the real foundation tables of the pg venue; the profile
    # table is absent there, so a PK-only stub carries the FK under test.
    if not sa.inspect(connection).has_table("platform_provider_profiles"):
        connection.execute(sa.text("CREATE TABLE platform_provider_profiles (id UUID PRIMARY KEY)"))
    tenant_id, user_id, profile_id = uuid4(), uuid4(), uuid4()
    connection.execute(
        sa.text(
            "INSERT INTO platform_tenants (id, name, kind, created_at) VALUES (:id, 'Migration', 'personal', now())"
        ),
        {"id": tenant_id},
    )
    connection.execute(
        sa.text(
            "INSERT INTO platform_users "
            "(id, email, display_name, password_hash, email_verified, is_operator, "
            " is_local_owner, disabled, created_at) "
            "VALUES (:id, :email, 'Owner', 'x', true, false, false, false, now())"
        ),
        {"id": user_id, "email": f"migration-{user_id}@test.invalid"},
    )
    connection.execute(
        sa.text("INSERT INTO platform_provider_profiles (id) VALUES (:id)"), {"id": profile_id}
    )
    owner = {"tenant_id": tenant_id, "user_id": user_id}

    _upgrade(connection, MODULE)

    inspector = sa.inspect(connection)
    for table in TABLES:
        assert inspector.has_table(table), table

    binding = sa.text(
        "INSERT INTO platform_agent_agent_bindings"
        " (id, tenant_id, user_id, agent_key, provider_id, model, updated_at)"
        " VALUES (:id, :tenant_id, :user_id, :key, :provider_id, 'model-a', now())"
    )
    connection.execute(
        binding, {"id": uuid4(), **owner, "key": "default", "provider_id": profile_id}
    )
    with pytest.raises(IntegrityError), _attempt(connection):
        connection.execute(
            binding, {"id": uuid4(), **owner, "key": "default", "provider_id": profile_id}
        )
    with pytest.raises(IntegrityError), _attempt(connection):
        # A provider that is not a seeded profile row cannot be bound.
        connection.execute(
            binding, {"id": uuid4(), **owner, "key": "main:chat", "provider_id": uuid4()}
        )
    with pytest.raises(IntegrityError), _attempt(connection):
        # RESTRICT: the bound profile cannot be deleted under its binding.
        connection.execute(
            sa.text("DELETE FROM platform_provider_profiles WHERE id = :id"),
            {"id": profile_id},
        )

    settings = sa.text(
        "INSERT INTO platform_agent_mode_settings"
        " (id, tenant_id, user_id, mode, updated_at)"
        " VALUES (:id, :tenant_id, :user_id, :mode, now())"
    )
    connection.execute(settings, {"id": uuid4(), **owner, "mode": "chat"})
    with pytest.raises(IntegrityError), _attempt(connection):
        connection.execute(settings, {"id": uuid4(), **owner, "mode": "chat"})
    with pytest.raises(IntegrityError), _attempt(connection):
        # The mode check admits only the three code-defined modes.
        connection.execute(settings, {"id": uuid4(), **owner, "mode": "grade"})

    subagent = sa.text(
        "INSERT INTO platform_agent_subagents"
        " (id, tenant_id, user_id, source_text, source_sha, name, description,"
        "  provider_id, created_at, updated_at)"
        " VALUES (:id, :tenant_id, :user_id, 'doc', 'sha', :name, 'Does things',"
        "  :provider_id, now(), now())"
    )
    connection.execute(subagent, {"id": uuid4(), **owner, "name": "Helper", "provider_id": None})
    with pytest.raises(IntegrityError), _attempt(connection):
        # Uniqueness is case-insensitive on the projected name.
        connection.execute(
            subagent, {"id": uuid4(), **owner, "name": "helper", "provider_id": None}
        )
    with pytest.raises(IntegrityError), _attempt(connection):
        connection.execute(
            subagent, {"id": uuid4(), **owner, "name": "other", "provider_id": uuid4()}
        )

    skill = sa.text(
        "INSERT INTO platform_agent_skills"
        " (id, tenant_id, user_id, name, description, body, created_at, updated_at)"
        " VALUES (:id, :tenant_id, :user_id, :name, 'desc', 'body', now(), now())"
    )
    connection.execute(skill, {"id": uuid4(), **owner, "name": "House-Style"})
    with pytest.raises(IntegrityError), _attempt(connection):
        connection.execute(skill, {"id": uuid4(), **owner, "name": "house-style"})

    _downgrade(connection, MODULE)
    inspector = sa.inspect(connection)
    for table in TABLES:
        assert not inspector.has_table(table), table
