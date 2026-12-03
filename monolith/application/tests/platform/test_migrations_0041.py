"""The R1b migration (0041) against real PostgreSQL, plus its place in the chain.

The HTTP tests create their tables from the models, which proves the schema the code expects but
not the migration a deployment runs. This applies 0024, 0035 and then 0041 through a context that
configures the metadata naming convention exactly like ``platform_migrations/env.py`` does - the
convention is what renames the tutor check in a deployed database, so applying it here is the
point, not a detail. It then proves the widened check admits a profile choice and refuses the
shapes it must, and that the downgrade reverses everything including a saved profile choice.
"""

from importlib import import_module
from pathlib import Path
from uuid import uuid4

from alembic.config import Config
from alembic.migration import MigrationContext
from alembic.operations import Operations
from alembic.script import ScriptDirectory
import pytest
import sqlalchemy as sa

from mytutoros.platform.database import Base

SETTINGS = "platform_agent_model_settings"
PROFILES = "platform_provider_profiles"
MODELS = "platform_provider_models"


def _context(connection, deployed):
    opts = {"target_metadata": Base.metadata} if deployed else {}
    return MigrationContext.configure(connection, opts=opts)


def _upgrade(connection, version, deployed=True, twice=True):
    module = import_module(f"platform_migrations.versions.{version}")
    with Operations.context(_context(connection, deployed)):
        module.upgrade()
        if twice:
            # A second run must be harmless: every step is guarded. 0035 predates that guard
            # and looks for its bare name, which the deployed convention renames, so it is
            # the one migration this file applies once.
            module.upgrade()
    return module


def _downgrade(connection, version, deployed=True):
    module = import_module(f"platform_migrations.versions.{version}")
    with Operations.context(_context(connection, deployed)):
        module.downgrade()
    return module


def _owner(connection):
    tenant, user = uuid4(), uuid4()
    connection.execute(
        sa.text(
            "INSERT INTO platform_tenants (id, name, kind, created_at) "
            "VALUES (:id, 'Migration', 'personal', now())"
        ),
        {"id": tenant},
    )
    connection.execute(
        sa.text(
            "INSERT INTO platform_users "
            "(id, email, display_name, password_hash, email_verified, is_operator, "
            " is_local_owner, disabled, created_at) "
            "VALUES (:id, :email, 'Owner', 'x', true, false, false, false, now())"
        ),
        {"id": user, "email": f"migration-{user}@test.invalid"},
    )
    return tenant, user


def _profile(connection, tenant, user, name="Synthetic provider"):
    profile = uuid4()
    with connection.begin_nested():
        connection.execute(
            sa.text(
                f"INSERT INTO {PROFILES} (id, tenant_id, user_id, name, created_at, updated_at) "
                "VALUES (:id, :tenant, :user, :name, now(), now())"
            ),
            {"id": profile, "tenant": tenant, "user": user, "name": name},
        )
        connection.execute(
            sa.text(
                f"INSERT INTO {MODELS} (id, profile_id, model_id, created_at, updated_at) "
                "VALUES (:id, :profile, 'model-a', now(), now())"
            ),
            {"id": uuid4(), "profile": profile},
        )
    return profile


def _old_choice(connection, tenant, user, *, kind, backend_id=None):
    """The pre-0041 settings shape (no profile column exists yet)."""
    with connection.begin_nested():
        connection.execute(
            sa.text(
                f"INSERT INTO {SETTINGS} "
                "(id, tenant_id, user_id, scope, tutor_backend_kind, tutor_backend_id, "
                " tutor_backend_model, created_at, updated_at) "
                "VALUES (:id, :tenant, :user, 'user', :kind, :backend, NULL, now(), now())"
            ),
            {
                "id": uuid4(),
                "tenant": tenant,
                "user": user,
                "kind": kind,
                "backend": backend_id,
            },
        )


def _choice(connection, tenant, user, *, kind, backend_id=None, model=None, profile=None):
    with connection.begin_nested():
        connection.execute(
            sa.text(
                f"INSERT INTO {SETTINGS} "
                "(id, tenant_id, user_id, scope, tutor_backend_kind, tutor_backend_id, "
                " tutor_backend_model, tutor_backend_profile_id, created_at, updated_at) "
                "VALUES (:id, :tenant, :user, 'user', :kind, :backend, :model, :profile, "
                " now(), now())"
            ),
            {
                "id": uuid4(),
                "tenant": tenant,
                "user": user,
                "kind": kind,
                "backend": backend_id,
                "model": model,
                "profile": profile,
            },
        )


def _tutor_checks(connection):
    return {
        constraint["name"] or "": constraint.get("sqltext") or ""
        for constraint in sa.inspect(connection).get_check_constraints(SETTINGS)
        if "tutor_backend_kind" in (constraint.get("sqltext") or "")
    }


def test_0041_adds_profile_tables_and_widens_the_deployed_tutor_check(pg_session):
    connection = pg_session.connection()
    _upgrade(connection, "0024_agent_model_settings")
    _upgrade(connection, "0035_tutor_backend", twice=False)

    # The deployed chain named the tutor check through the metadata convention, so its real
    # name is not the bare constant in the migration. The migration must find it by text.
    before = _tutor_checks(connection)
    assert len(before) == 1
    deployed_name, old_text = next(iter(before.items()))
    assert "ck_platform_agent_model_settings" in deployed_name
    assert "tutor_backend_profile_id" not in old_text

    tenant, user = _owner(connection)
    # The old check refuses a profile choice: the widening is needed, not cosmetic.
    with pytest.raises(sa.exc.IntegrityError):
        _old_choice(connection, tenant, user, kind="profile")
    # It still admits the shape it always did.
    _old_choice(connection, tenant, user, kind="cli", backend_id="claude")

    _upgrade(connection, "0041_provider_profiles")

    inspector = sa.inspect(connection)
    assert inspector.has_table(PROFILES)
    assert inspector.has_table(MODELS)

    profile_columns = {column["name"] for column in inspector.get_columns(PROFILES)}
    assert {
        "tenant_id",
        "user_id",
        "name",
        "base_url",
        "key_ciphertext",
        "key_last4",
        "key_updated_at",
    } <= profile_columns
    profile_indexes = {
        row[0]
        for row in connection.execute(
            sa.text("SELECT indexname FROM pg_indexes WHERE tablename = :table"),
            {"table": PROFILES},
        )
    }
    assert "uq_provider_profiles_owner_name" in profile_indexes

    model_columns = {column["name"] for column in inspector.get_columns(MODELS)}
    assert {
        "model_id",
        "display_name",
        "context_window",
        "max_output_tokens",
        "multimodal",
        "reasoning_effort",
        "extra_params",
    } <= model_columns
    model_uniques = {item["name"] for item in inspector.get_unique_constraints(MODELS)}
    assert "uq_provider_models_profile_model" in model_uniques
    cascade = {
        foreign_key["referred_table"]: foreign_key.get("options", {}).get("ondelete")
        for foreign_key in inspector.get_foreign_keys(MODELS)
    }
    assert cascade.get(PROFILES) == "CASCADE"

    settings_columns = {column["name"] for column in inspector.get_columns(SETTINGS)}
    assert "tutor_backend_profile_id" in settings_columns
    settings_fks = {
        foreign_key["constrained_columns"][0]: foreign_key["referred_table"]
        for foreign_key in inspector.get_foreign_keys(SETTINGS)
    }
    assert settings_fks["tutor_backend_profile_id"] == PROFILES

    # The same constraint was replaced in place (same database name), now with the profile kind.
    after = _tutor_checks(connection)
    assert list(after) == [deployed_name]
    assert "tutor_backend_profile_id" in after[deployed_name]

    profile_tenant, profile_user = _owner(connection)
    profile = _profile(connection, profile_tenant, profile_user)
    _choice(
        connection,
        profile_tenant,
        profile_user,
        kind="profile",
        model="model-a",
        profile=profile,
    )
    cli_tenant, cli_user = _owner(connection)
    _choice(connection, cli_tenant, cli_user, kind="cli", backend_id="codex", profile=None)

    # The widened check still refuses the shapes it must.
    with pytest.raises(sa.exc.IntegrityError):
        _choice(connection, profile_tenant, profile_user, kind="profile", profile=None)
    with pytest.raises(sa.exc.IntegrityError):
        _choice(connection, cli_tenant, cli_user, kind="cli", backend_id="claude", profile=profile)
    with pytest.raises(sa.exc.IntegrityError):
        _choice(connection, cli_tenant, cli_user, kind="provider", profile=None)

    # The owner-scoped name index is case-insensitive and enforced by the database too.
    with pytest.raises(sa.exc.IntegrityError):
        _profile(connection, profile_tenant, profile_user, name="SYNTHETIC PROVIDER")

    # Deleting a profile takes its models with it (the settings FK has no cascade, so this
    # second profile has no saved choice).
    doomed = _profile(connection, profile_tenant, profile_user, name="Doomed")
    connection.execute(
        sa.text(f"DELETE FROM {PROFILES} WHERE id = :id"),
        {"id": doomed},
    )
    remaining = connection.execute(
        sa.text(f"SELECT count(*) FROM {MODELS} WHERE profile_id = :id"),
        {"id": doomed},
    ).scalar_one()
    assert remaining == 0


def test_0041_downgrade_resets_a_saved_profile_choice_and_reverses(pg_session):
    connection = pg_session.connection()
    _upgrade(connection, "0024_agent_model_settings")
    _upgrade(connection, "0035_tutor_backend", twice=False)
    tenant, user = _owner(connection)
    _upgrade(connection, "0041_provider_profiles")
    profile = _profile(connection, tenant, user)
    _choice(connection, tenant, user, kind="profile", model="model-a", profile=profile)

    _downgrade(connection, "0041_provider_profiles")

    inspector = sa.inspect(connection)
    assert not inspector.has_table(MODELS)
    assert not inspector.has_table(PROFILES)
    assert "tutor_backend_profile_id" not in {
        column["name"] for column in inspector.get_columns(SETTINGS)
    }
    # The row that named the profile was reset to the provider default, not left behind for
    # the narrower check to refuse.
    row = connection.execute(
        sa.text(
            f"SELECT tutor_backend_kind, tutor_backend_id, tutor_backend_model "
            f"FROM {SETTINGS} WHERE tenant_id = :tenant"
        ),
        {"tenant": tenant},
    ).one()
    assert tuple(row) == (None, None, None)
    # The old check is back and refuses a profile kind again.
    with pytest.raises(sa.exc.IntegrityError):
        _old_choice(connection, tenant, user, kind="profile")


def test_0041_extends_the_chain_behind_0040_and_leaves_one_head():
    scripts = ScriptDirectory.from_config(
        Config(str(Path(__file__).resolve().parents[2] / "alembic.ini"))
    )
    assert scripts.get_revision("0041_provider_profiles").down_revision == "0040_funnel_events"
    heads = scripts.get_heads()
    assert len(heads) == 1
    reachable = [script.revision for script in scripts.walk_revisions("base", heads[0])]
    assert "0041_provider_profiles" in reachable
