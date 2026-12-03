"""Personal provider profiles with per-model advanced config (0.0.8 slice 2d).

``platform_provider_profiles`` is one owner's named custom provider: a name and an
optional base URL (null keeps the provider default). ``platform_provider_models``
carries that profile's models with the advanced fields the AI & Models page edits
(context window, max output tokens, multimodality, reasoning effort, extra params
JSON). Profiles are personal, per the owner's scope call: rows are keyed by
``(tenant_id, user_id)`` and every read and write is scoped to the verified actor;
the name is unique per owner, case-insensitively.

``platform_agent_model_settings`` gains ``tutor_backend_profile_id`` and the
tutor-backend check constraint widens from "empty or CLI" to also admit the
profile-provider kind: ``kind='profile'`` with a profile and no CLI id. A row
without a profile reference keeps today's meaning (the built-in API provider).
Profiles referenced by a saved tutor choice cannot be deleted: the route refuses
and the foreign key is the backstop. Downgrade drops the column and the tables;
saved profiles and their model config go with them.
"""

from alembic import op
import sqlalchemy as sa

revision = "0041_provider_profiles"
down_revision = "0040_funnel_events"
branch_labels = None
depends_on = None

PROFILES = "platform_provider_profiles"
MODELS = "platform_provider_models"
SETTINGS = "platform_agent_model_settings"
#: The name the metadata naming convention gives this check. Used only when the database has no
#: tutor check to reuse; the real name is whatever the deployed migration chain created.
FALLBACK_TUTOR_CHECK = "ck_platform_agent_model_settings_ck_agent_model_settings_tutor_backend"

OLD_TUTOR_CHECK = (
    "(tutor_backend_kind IS NULL AND tutor_backend_id IS NULL "
    "AND tutor_backend_model IS NULL) "
    "OR (tutor_backend_kind = 'cli' AND tutor_backend_id IS NOT NULL)"
)
#: empty | a named CLI tool | the profile provider. A CLI row never names a
#: profile; a provider row always does and never names a CLI id.
TUTOR_CHECK = (
    "(tutor_backend_kind IS NULL AND tutor_backend_id IS NULL "
    "AND tutor_backend_model IS NULL AND tutor_backend_profile_id IS NULL) "
    "OR (tutor_backend_kind = 'cli' AND tutor_backend_id IS NOT NULL "
    "AND tutor_backend_profile_id IS NULL) "
    "OR (tutor_backend_kind = 'profile' AND tutor_backend_profile_id IS NOT NULL "
    "AND tutor_backend_id IS NULL)"
)


def _quote(name):
    return '"' + name.replace('"', '""') + '"'


def _tutor_check(bind):
    """The tutor-backend check as the database names it, found by its text.

    A deployed migration chain created it through the metadata naming convention, so its real
    name is not the bare constant; looking it up by text (like 0027) also finds a constraint a
    fresh database built from the metadata.
    """
    for constraint in sa.inspect(bind).get_check_constraints(SETTINGS):
        text = constraint.get("sqltext") or ""
        if "tutor_backend_kind" in text and "tutor_backend_id" in text:
            return constraint.get("name") or FALLBACK_TUTOR_CHECK, text
    return None, ""


def _replace_tutor_check(*, widened):
    """Swap the tutor check for the widened (or, on downgrade, the old) shape.

    The name comes from the database and is used as it is, quoted, in plain SQL: passing it to
    ``op.create_check_constraint`` would run it through the naming convention a second time and
    create a constraint nobody looks for.
    """
    bind = op.get_bind()
    name, text = _tutor_check(bind)
    target = TUTOR_CHECK if widened else OLD_TUTOR_CHECK
    if name is not None and (("tutor_backend_profile_id" in text) == widened):
        return  # Already the shape this step wants.
    if name is not None:
        op.execute(f"ALTER TABLE {SETTINGS} DROP CONSTRAINT {_quote(name)}")
    op.execute(
        f"ALTER TABLE {SETTINGS} ADD CONSTRAINT {_quote(name or FALLBACK_TUTOR_CHECK)} "
        f"CHECK ({target})"
    )


def upgrade():
    bind = op.get_bind()
    inspector = sa.inspect(bind)
    if not inspector.has_table(PROFILES):
        op.create_table(
            PROFILES,
            sa.Column("id", sa.Uuid(), primary_key=True),
            sa.Column("tenant_id", sa.Uuid(), sa.ForeignKey("platform_tenants.id"), nullable=False),
            sa.Column("user_id", sa.Uuid(), sa.ForeignKey("platform_users.id"), nullable=False),
            sa.Column("name", sa.String(length=80), nullable=False),
            sa.Column("base_url", sa.String(length=500), nullable=True),
            # One sealed API key per profile. Write-only: only last4 leaves the server.
            sa.Column("key_ciphertext", sa.String(length=2000), nullable=True),
            sa.Column("key_last4", sa.String(length=4), nullable=True),
            sa.Column("key_updated_at", sa.DateTime(timezone=True), nullable=True),
            sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
            sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
            sa.Index(
                "uq_provider_profiles_owner_name",
                sa.text("lower(name)"),
                "tenant_id",
                "user_id",
                unique=True,
            ),
        )
    if not inspector.has_table(MODELS):
        op.create_table(
            MODELS,
            sa.Column("id", sa.Uuid(), primary_key=True),
            sa.Column(
                "profile_id",
                sa.Uuid(),
                sa.ForeignKey(f"{PROFILES}.id", ondelete="CASCADE"),
                nullable=False,
            ),
            sa.Column("model_id", sa.String(length=200), nullable=False),
            sa.Column("display_name", sa.String(length=200), nullable=True),
            sa.Column("context_window", sa.BigInteger(), nullable=True),
            sa.Column("max_output_tokens", sa.BigInteger(), nullable=True),
            sa.Column("multimodal", sa.Boolean(), nullable=False, server_default=sa.false()),
            sa.Column("reasoning_effort", sa.String(length=20), nullable=True),
            sa.Column("extra_params", sa.JSON(), nullable=False, server_default=sa.text("'{}'")),
            sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
            sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
            sa.UniqueConstraint("profile_id", "model_id", name="uq_provider_models_profile_model"),
        )
    settings_columns = {c["name"] for c in inspector.get_columns(SETTINGS)}
    if "tutor_backend_profile_id" not in settings_columns:
        op.add_column(
            SETTINGS,
            sa.Column(
                "tutor_backend_profile_id",
                sa.Uuid(),
                sa.ForeignKey(f"{PROFILES}.id"),
                nullable=True,
            ),
        )
    _replace_tutor_check(widened=True)


def downgrade():
    bind = op.get_bind()
    inspector = sa.inspect(bind)
    if inspector.has_table(SETTINGS):
        settings_columns = {c["name"] for c in inspector.get_columns(SETTINGS)}
        if "tutor_backend_profile_id" in settings_columns:
            # A saved profile choice cannot survive the column that names its profile. Reset
            # those rows to the provider default first: the narrower check validates existing
            # rows when it is added, and the widened check would refuse a half-cleared row.
            op.execute(
                f"UPDATE {SETTINGS} SET tutor_backend_kind = NULL, tutor_backend_id = NULL, "
                "tutor_backend_model = NULL, tutor_backend_profile_id = NULL "
                "WHERE tutor_backend_profile_id IS NOT NULL"
            )
            _replace_tutor_check(widened=False)
            op.drop_column(SETTINGS, "tutor_backend_profile_id")
    if inspector.has_table(MODELS):
        op.drop_table(MODELS)
    if inspector.has_table(PROFILES):
        op.drop_table(PROFILES)
