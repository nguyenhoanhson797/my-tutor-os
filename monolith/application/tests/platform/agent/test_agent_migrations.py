"""Upgrade and downgrade of the BYOK migrations against real PostgreSQL.

The HTTP tests create their tables from the models, which proves the schema the code expects but
not the migration that a deployment runs. This applies the real scripts in order, checks the
shape they produce, applies 0025 twice (every step is guarded), and then reverses both - so
"downgrade drops the key tables" is executed, not just described.
"""

from importlib import import_module

from alembic.migration import MigrationContext
from alembic.operations import Operations
import pytest
import sqlalchemy as sa

from mytutoros.platform.database import Base

SETTINGS = "platform_agent_model_settings"
PRICES = "platform_agent_model_prices"
POLICY = "platform_agent_policy_settings"
AUDIT = "platform_agent_settings_audit"


def _context(connection, deployed):
    # ``deployed`` configures it like platform_migrations/env.py: with the metadata, so the naming
    # convention applies to every constraint name an operation is given, as it does in a real run.
    opts = {"target_metadata": Base.metadata} if deployed else {}
    return MigrationContext.configure(connection, opts=opts)


def _upgrade(connection, version, deployed=False):
    module = import_module(f"platform_migrations.versions.{version}")
    with Operations.context(_context(connection, deployed)):
        module.upgrade()
        # A second run must be harmless: every step is guarded by has_table.
        module.upgrade()
    return module


def _downgrade(connection, version, deployed=False):
    module = import_module(f"platform_migrations.versions.{version}")
    with Operations.context(_context(connection, deployed)):
        module.downgrade()
    return module


def test_byok_migrations_create_the_tables_they_describe(pg_session):
    connection = pg_session.connection()
    _upgrade(connection, "0024_agent_model_settings")
    _upgrade(connection, "0025_agent_policy_settings")

    inspector = sa.inspect(connection)
    for table in (SETTINGS, PRICES, POLICY, AUDIT):
        assert inspector.has_table(table), table

    settings_columns = {column["name"] for column in inspector.get_columns(SETTINGS)}
    assert {
        "tenant_id",
        "user_id",
        "scope",
        "provider",
        "model",
        "base_url",
        "key_ciphertext",
        "key_last4",
        "key_updated_at",
    } <= settings_columns

    settings_indexes = {index["name"] for index in inspector.get_indexes(SETTINGS)}
    assert {
        "uq_agent_model_settings_user",
        "uq_agent_model_settings_workspace",
    } <= settings_indexes

    policy_columns = {column["name"] for column in inspector.get_columns(POLICY)}
    assert {"scope", "daily_usd", "monthly_usd", "daily_tokens", "allow_platform_key"} <= (
        policy_columns
    )

    # The configurable limits ride on the same rows in one JSONB column (migration 0027).
    _upgrade(connection, "0028_agent_run_limits")
    policy_columns = {column["name"] for column in sa.inspect(connection).get_columns(POLICY)}
    assert "limits" in policy_columns
    limits_type = next(
        column["type"]
        for column in sa.inspect(connection).get_columns(POLICY)
        if column["name"] == "limits"
    )
    assert "JSONB" in str(limits_type).upper()

    audit_columns = {column["name"] for column in inspector.get_columns(AUDIT)}
    assert {"actor_role", "action", "scope", "provider", "model", "changed_fields"} <= audit_columns
    assert "last4" not in audit_columns
    assert "summary" not in audit_columns

    checks = {check["name"] for check in inspector.get_check_constraints(AUDIT)}
    assert {"ck_agent_settings_audit_action", "ck_agent_settings_audit_scope"} <= checks

    indexes = {index["name"] for index in inspector.get_indexes(AUDIT)}
    assert {
        "ix_agent_settings_audit_tenant_created",
        "ix_agent_settings_audit_actor_created",
    } <= indexes

    # No cascade: deleting a workspace must not take its evidence with it.
    for foreign_key in inspector.get_foreign_keys(AUDIT):
        assert not foreign_key.get("options", {}).get("ondelete")


def test_byok_migrations_reverse_cleanly(pg_session):
    connection = pg_session.connection()
    _upgrade(connection, "0024_agent_model_settings")
    _upgrade(connection, "0025_agent_policy_settings")
    _upgrade(connection, "0028_agent_run_limits")
    _downgrade(connection, "0028_agent_run_limits")
    assert "limits" not in {column["name"] for column in sa.inspect(connection).get_columns(POLICY)}
    _downgrade(connection, "0025_agent_policy_settings")
    _downgrade(connection, "0024_agent_model_settings")

    inspector = sa.inspect(connection)
    for table in (SETTINGS, PRICES, POLICY, AUDIT):
        assert not inspector.has_table(table), table


def test_the_stream_event_migration_widens_the_type_check_and_reverses(pg_session):
    # The table as a database that ran 0013 before the stream events exist: the 8-type list under
    # the name the naming convention gives it. The deployed migration context applies that
    # convention again to any name it is handed, which is what broke the first version of 0027.
    connection = pg_session.connection()
    old = "'status', 'content', 'tool_call', 'tool_result', 'ask_user', 'proposal', 'error', 'done'"
    connection.execute(
        sa.text(
            "CREATE TABLE platform_agent_events (task_id uuid, seq integer, "
            "type varchar(20) NOT NULL, payload jsonb, created_at timestamptz, "
            "CONSTRAINT ck_platform_agent_events_ck_platform_agent_events_type "
            f"CHECK (type IN ({old})))"
        )
    )

    def insert(kind):
        with connection.begin_nested():
            connection.execute(
                sa.text("INSERT INTO platform_agent_events (type, payload) VALUES (:t, '{}')"),
                {"t": kind},
            )

    with pytest.raises(sa.exc.IntegrityError):
        insert("thinking")

    # A second run is harmless: the step recognises the shape it already made.
    _upgrade(connection, "0027_agent_stream_events", deployed=True)
    insert("thinking")
    insert("content_delta")
    with pytest.raises(sa.exc.IntegrityError):
        insert("not_a_type")

    _downgrade(connection, "0027_agent_stream_events", deployed=True)
    remaining = connection.execute(sa.text("SELECT type FROM platform_agent_events")).all()
    assert remaining == []
    with pytest.raises(sa.exc.IntegrityError):
        insert("thinking")
    insert("tool_call")

    # And forward again: the round trip leaves the widened list in place.
    _upgrade(connection, "0027_agent_stream_events", deployed=True)
    insert("content_delta")
