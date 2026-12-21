from datetime import datetime
from uuid import UUID, uuid4

from sqlalchemy import (
    BigInteger,
    Boolean,
    CheckConstraint,
    DateTime,
    ForeignKey,
    Index,
    Integer,
    Numeric,
    PrimaryKeyConstraint,
    String,
    Text,
    UniqueConstraint,
    delete,
    event,
    text,
)
from sqlalchemy.dialects.postgresql import ARRAY, JSONB
from sqlalchemy.orm import Mapped, mapped_column

from mytutoros.platform.database import Base
from mytutoros.platform.identity.models import utcnow


class AgentTask(Base):
    __tablename__ = "platform_agent_tasks"
    __table_args__ = (
        UniqueConstraint("job_id"),
        Index("ix_platform_agent_tasks_user_created", "tenant_id", "user_id", "created_at"),
    )
    id: Mapped[UUID] = mapped_column(primary_key=True, default=uuid4)
    tenant_id: Mapped[UUID] = mapped_column(ForeignKey("platform_tenants.id"), index=True)
    user_id: Mapped[UUID] = mapped_column(ForeignKey("platform_users.id"), index=True)
    job_id: Mapped[UUID] = mapped_column(ForeignKey("platform_jobs.id"), index=True)
    task_type: Mapped[str] = mapped_column(String(30))
    inputs: Mapped[dict] = mapped_column(JSONB)
    output: Mapped[dict | None] = mapped_column(JSONB)
    usage: Mapped[dict | None] = mapped_column(JSONB)
    provenance: Mapped[dict | None] = mapped_column(JSONB)
    # Plain column, no foreign key: tasks are created standalone in tests and the
    # conversation row is ensured in the same transaction by start_task. Legacy rows
    # carry the id only in inputs; migration 0020 backfills the column from there.
    conversation_id: Mapped[UUID | None] = mapped_column(nullable=True)
    # Activity-drawer provenance (migration 0047, item 79): the mode this run last ran in
    # (written at start, moved by a mode switch) and the grouping scope copied from its
    # inputs. Both nullable: older rows read back through the task-type mode map and the
    # inputs themselves.
    last_mode: Mapped[str | None] = mapped_column(String(16), nullable=True)
    scope: Mapped[dict | None] = mapped_column(JSONB, nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)


class AgentConversation(Base):
    """One builder conversation: the ordered set of a person's tasks that share an id.

    The primary key includes the owner on purpose: the identifier is client-visible and
    every conversation query is scoped to one person, so the same identifier used by
    another account names a different conversation, exactly as the task-input queries
    always behaved.
    """

    __tablename__ = "platform_agent_conversations"
    __table_args__ = (
        PrimaryKeyConstraint("id", "tenant_id", "user_id"),
        Index(
            "ix_platform_agent_conversations_owner_kind",
            "tenant_id",
            "user_id",
            "kind",
            "created_at",
        ),
    )
    id: Mapped[UUID] = mapped_column()
    tenant_id: Mapped[UUID] = mapped_column(ForeignKey("platform_tenants.id"))
    user_id: Mapped[UUID] = mapped_column(ForeignKey("platform_users.id"))
    # The surface that owns the conversation, such as "home" for the learner landing chat.
    # Null for conversations created before the column existed.
    kind: Mapped[str | None] = mapped_column(String(20), nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)


class DraftProposal(Base):
    """Staged draft operations from one write task, applied only after an explicit accept.

    The proposal's durable identity is the task that produced it: the primary key is that
    task's id, which is the id the API lists and resolves. ``ops`` holds the staged draft
    operations; ``accepted_op_indexes`` records the selection an accept applied.

    ``id``/``task_id`` carry no foreign key, like ``CatalogListing.path_id``: account
    deletion removes proposals with their tasks before the tasks themselves, and the
    task table is created standalone in tests. ``author_id`` and ``course_id`` keep
    theirs, so the deletion inventory still reaches this table through the author.
    """

    __tablename__ = "platform_draft_proposals"
    __table_args__ = (
        CheckConstraint(
            "status IN ('pending','accepted','partially_accepted','discarded','stale')",
            name="draft_proposal_status",
        ),
    )
    id: Mapped[UUID] = mapped_column(primary_key=True)
    task_id: Mapped[UUID] = mapped_column(index=True)
    tenant_id: Mapped[UUID] = mapped_column(ForeignKey("platform_tenants.id"))
    course_id: Mapped[UUID] = mapped_column(ForeignKey("platform_courses.id"), index=True)
    author_id: Mapped[UUID] = mapped_column(ForeignKey("platform_users.id"))
    base_revision: Mapped[int] = mapped_column(Integer)
    ops: Mapped[list] = mapped_column(JSONB)
    summary: Mapped[str] = mapped_column(String(2000), default="")
    status: Mapped[str] = mapped_column(String(20), default="pending")
    accepted_op_indexes: Mapped[list | None] = mapped_column(JSONB, nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)


class AgentModelSettings(Base):
    """One provider/model/key choice per scope: a member's own row or the tenant's row.

    A member's row (``scope='user'``) wins over the tenant's (``scope='workspace'``), which wins
    over the environment. ``key_ciphertext`` is sealed by ``keyvault`` and is never read on a
    settings GET: only ``last4`` leaves the server. Uniqueness is enforced by partial indexes in
    migration 0024 (one user row per user, one workspace row per tenant).
    """

    __tablename__ = "platform_agent_model_settings"
    __table_args__ = (
        CheckConstraint("scope IN ('user', 'workspace')", name="ck_agent_model_settings_scope"),
        CheckConstraint(
            "(scope = 'user' AND user_id IS NOT NULL) OR (scope = 'workspace' AND user_id IS NULL)",
            name="ck_agent_model_settings_owner",
        ),
        # A tutor backend choice is all-or-nothing: the provider default (all four
        # columns null), a named CLI backend with at least an id, or the owner's
        # own profile provider — a profile and a default model, never a CLI id.
        CheckConstraint(
            "(tutor_backend_kind IS NULL AND tutor_backend_id IS NULL "
            "AND tutor_backend_model IS NULL AND tutor_backend_profile_id IS NULL) "
            "OR (tutor_backend_kind = 'cli' AND tutor_backend_id IS NOT NULL "
            "AND tutor_backend_profile_id IS NULL) "
            "OR (tutor_backend_kind = 'profile' AND tutor_backend_profile_id IS NOT NULL "
            "AND tutor_backend_id IS NULL)",
            name="ck_agent_model_settings_tutor_backend",
        ),
        Index("ix_agent_model_settings_tenant_user", "tenant_id", "user_id", "scope"),
    )
    id: Mapped[UUID] = mapped_column(primary_key=True, default=uuid4)
    tenant_id: Mapped[UUID] = mapped_column(ForeignKey("platform_tenants.id"))
    user_id: Mapped[UUID | None] = mapped_column(ForeignKey("platform_users.id"), nullable=True)
    scope: Mapped[str] = mapped_column(String(10))
    provider: Mapped[str | None] = mapped_column(String(40), nullable=True)
    model: Mapped[str | None] = mapped_column(String(200), nullable=True)
    base_url: Mapped[str | None] = mapped_column(String(500), nullable=True)
    key_ciphertext: Mapped[str | None] = mapped_column(String(2000), nullable=True)
    key_last4: Mapped[str | None] = mapped_column(String(4), nullable=True)
    key_updated_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    # The tutor's own-account backend choice (0.0.8 slice 2a). All four null means
    # "the API provider path", which stays the default: nothing here changes how a
    # turn resolves its model until turn routing lands. ``kind`` is 'cli' when a
    # detected own-account tool was chosen; ``id`` names it (claude/codex/...)
    # and ``model`` is the model that tool itself reported, or null when the tool
    # lists none and the turn should use the tool's own model. ``kind`` is
    # 'provider' with a ``profile_id`` when one of the owner's own provider
    # profiles (0.0.8 slice 2d) was chosen; ``model`` is the profile model the
    # turn starts from — the picker lists all of the profile's models and the
    # turn may pick another, so it is a default, not a pin.
    tutor_backend_kind: Mapped[str | None] = mapped_column(String(10), nullable=True)
    tutor_backend_id: Mapped[str | None] = mapped_column(String(20), nullable=True)
    tutor_backend_model: Mapped[str | None] = mapped_column(String(200), nullable=True)
    tutor_backend_profile_id: Mapped[UUID | None] = mapped_column(
        ForeignKey("platform_provider_profiles.id"), nullable=True
    )
    updated_by: Mapped[UUID | None] = mapped_column(nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)


class AgentBackendPrefs(Base):
    """One owner's per-engine preferences: the API provider path or one detected CLI tool.

    Rows are keyed by ``(tenant_id, user_id, backend_id)``; ``backend_id`` is a detected
    probe id (``claude``) or the literal ``"provider"`` for the API-provider row the AI &
    Models page renders from ``GET /agent/settings``. A missing row means "everything at its
    default": enabled, no display name. ``enabled = False`` removes the engine from the tutor
    backend picker; the save path refuses a disabled backend, and disabling the engine the
    tutor currently uses resets that choice to the provider default in the same transaction.
    """

    __tablename__ = "platform_agent_backend_prefs"
    __table_args__ = (
        UniqueConstraint(
            "tenant_id",
            "user_id",
            "backend_id",
            name="uq_agent_backend_prefs_owner_backend",
        ),
    )
    id: Mapped[UUID] = mapped_column(primary_key=True, default=uuid4)
    tenant_id: Mapped[UUID] = mapped_column(ForeignKey("platform_tenants.id"))
    user_id: Mapped[UUID] = mapped_column(ForeignKey("platform_users.id"))
    backend_id: Mapped[str] = mapped_column(String(40))
    enabled: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)
    # The name the owner gave the engine on the AI & Models page. Null keeps the
    # detection label; an empty save clears it back to that.
    display_name: Mapped[str | None] = mapped_column(String(80), nullable=True)
    updated_by: Mapped[UUID | None] = mapped_column(nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)


class ProviderProfile(Base):
    """One owner's personal custom provider (0.0.8 slice 2d): a name and an optional URL.

    Rows are personal — keyed ``(tenant_id, user_id)`` — and every read and write is
    scoped to the verified actor; nothing here is workspace-level or admin-gated.
    ``base_url`` null keeps the provider default. The name is unique per owner,
    case-insensitively (functional unique index). The API key never lives here: it is
    sealed in the keyvault, one sealed key per profile, and only ``last4`` leaves the
    server. Deleting a profile the owner's saved tutor choice references is refused by
    the route; the settings foreign key is the backstop.
    """

    __tablename__ = "platform_provider_profiles"
    __table_args__ = (
        Index(
            "uq_provider_profiles_owner_name",
            text("lower(name)"),
            "tenant_id",
            "user_id",
            unique=True,
        ),
    )
    id: Mapped[UUID] = mapped_column(primary_key=True, default=uuid4)
    tenant_id: Mapped[UUID] = mapped_column(ForeignKey("platform_tenants.id"))
    user_id: Mapped[UUID] = mapped_column(ForeignKey("platform_users.id"))
    name: Mapped[str] = mapped_column(String(80))
    base_url: Mapped[str | None] = mapped_column(String(500), nullable=True)
    # The owner's switch for this provider. A disabled profile keeps its models and key, but no
    # chat model list and no turn resolves through it (migration 0044).
    enabled: Mapped[bool] = mapped_column(
        Boolean, default=True, server_default=text("true"), nullable=False
    )
    # The endpoint protocol the profile speaks (provider_registry.API_FORMAT_VALUES): the
    # user-facing choice, from which a run's OpenAI ``wire_api`` is derived. "auto" keeps the
    # historical resolution, so a profile saved before this column behaves exactly as before
    # (migration 0049).
    api_format: Mapped[str] = mapped_column(
        String(20), default="auto", server_default=text("'auto'"), nullable=False
    )
    # One sealed API key per profile (keyvault, AAD bound to tenant + profile). Write-only:
    # a read never decrypts, and only last4 leaves the server, mirroring AgentModelSettings.
    key_ciphertext: Mapped[str | None] = mapped_column(String(2000), nullable=True)
    key_last4: Mapped[str | None] = mapped_column(String(4), nullable=True)
    key_updated_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)


class ProviderModel(Base):
    """One model of one provider profile, with the advanced config the page edits.

    ``model_id`` is the upstream id string, unique per profile. The advanced fields are
    the editor's contract: ``context_window``, ``max_output_tokens``, ``multimodal``,
    ``reasoning_effort`` (validated against the values the runtime understands) and
    ``extra_params`` (a free JSON object, size-capped at save). This slice stores and
    validates them; applying them to a live model call is the turn-wiring slice.
    """

    __tablename__ = "platform_provider_models"
    __table_args__ = (
        UniqueConstraint("profile_id", "model_id", name="uq_provider_models_profile_model"),
    )
    id: Mapped[UUID] = mapped_column(primary_key=True, default=uuid4)
    profile_id: Mapped[UUID] = mapped_column(
        ForeignKey("platform_provider_profiles.id", ondelete="CASCADE")
    )
    model_id: Mapped[str] = mapped_column(String(200))
    display_name: Mapped[str | None] = mapped_column(String(200), nullable=True)
    context_window: Mapped[int | None] = mapped_column(BigInteger, nullable=True)
    max_output_tokens: Mapped[int | None] = mapped_column(BigInteger, nullable=True)
    multimodal: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    # Picker flags (migration 0046): a favourite sorts to the top of the owner's chat picker
    # within this profile; a hidden model leaves the picker for new picks. Neither touches
    # credential or billing resolution, and a conversation pinned to a hidden model keeps
    # running (see provider_profiles.list_chat_models for the saved-default exception).
    favourite: Mapped[bool] = mapped_column(
        Boolean, default=False, server_default=text("false"), nullable=False
    )
    hidden: Mapped[bool] = mapped_column(
        Boolean, default=False, server_default=text("false"), nullable=False
    )
    reasoning_effort: Mapped[str | None] = mapped_column(String(20), nullable=True)
    extra_params: Mapped[dict] = mapped_column(JSONB, default=dict, nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)


class AgentBinding(Base):
    """One open agent key bound to one of the owner's provider profiles (item 77, slice A).

    The key is text with a checked shape (``default``, ``main:<mode>`` or ``sub:<slug>``,
    validated in ``run_models``), not an enum: adding a sub-agent needs no migration, while
    adding a mode stays a code change. ``provider_id`` restricts profile deletion while a
    binding names it. No row for a key means "fall back" (see ``run_models``); the legacy
    ``platform_provider_profiles`` tutor choice is untouched until the legacy row retires.
    """

    __tablename__ = "platform_agent_agent_bindings"
    __table_args__ = (
        UniqueConstraint("tenant_id", "user_id", "agent_key", name="uq_agent_bindings_owner_key"),
    )
    id: Mapped[UUID] = mapped_column(primary_key=True, default=uuid4)
    tenant_id: Mapped[UUID] = mapped_column(ForeignKey("platform_tenants.id"))
    user_id: Mapped[UUID] = mapped_column(ForeignKey("platform_users.id"))
    agent_key: Mapped[str] = mapped_column(String(80))
    provider_id: Mapped[UUID] = mapped_column(
        ForeignKey("platform_provider_profiles.id", ondelete="RESTRICT")
    )
    model: Mapped[str] = mapped_column(String(200))
    params: Mapped[dict] = mapped_column(JSONB, default=dict, nullable=False)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)


class AgentModeSetting(Base):
    """The user's guideline and typed config for one mode (item 77, slice A).

    One row per user and mode, created on first save; absence means an empty guideline and
    the default config. ``mode`` is one of the three code-defined modes, enforced by a check
    constraint. The guideline is guidance text only: it grants no tools or permissions.
    """

    __tablename__ = "platform_agent_mode_settings"
    __table_args__ = (
        UniqueConstraint("tenant_id", "user_id", "mode", name="uq_agent_mode_settings_owner_mode"),
        CheckConstraint("mode IN ('chat','build','teach')", name="ck_agent_mode_settings_mode"),
    )
    id: Mapped[UUID] = mapped_column(primary_key=True, default=uuid4)
    tenant_id: Mapped[UUID] = mapped_column(ForeignKey("platform_tenants.id"))
    user_id: Mapped[UUID] = mapped_column(ForeignKey("platform_users.id"))
    mode: Mapped[str] = mapped_column(String(5))
    guideline: Mapped[str] = mapped_column(String(1400), default="", nullable=False)
    config: Mapped[dict] = mapped_column(JSONB, default=dict, nullable=False)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)


class AgentSubagent(Base):
    """One user-defined sub-agent: the canonical AGENT.md text plus its validated projection.

    ``source_text`` is the document; running always re-parses it (cached by ``source_sha`` in
    the service), so the projection columns (``name``, ``description``, ``tools``, ``skills``,
    ``modes``, ``budget``) are a listing aid written from the parse in the same transaction
    and never edited directly. ``provider_id`` is the sealed provider reference a document
    cannot carry; it is never part of the document text.
    """

    __tablename__ = "platform_agent_subagents"
    __table_args__ = (
        Index(
            "uq_agent_subagents_owner_name",
            text("lower(name)"),
            "tenant_id",
            "user_id",
            unique=True,
        ),
    )
    id: Mapped[UUID] = mapped_column(primary_key=True, default=uuid4)
    tenant_id: Mapped[UUID] = mapped_column(ForeignKey("platform_tenants.id"))
    user_id: Mapped[UUID] = mapped_column(ForeignKey("platform_users.id"))
    source_text: Mapped[str] = mapped_column(String(16000))
    source_sha: Mapped[str] = mapped_column(String(64))
    name: Mapped[str] = mapped_column(String(40))
    description: Mapped[str] = mapped_column(String(200))
    tools: Mapped[list[str]] = mapped_column(ARRAY(Text), default=list, nullable=False)
    skills: Mapped[list[str]] = mapped_column(ARRAY(Text), default=list, nullable=False)
    modes: Mapped[list[str]] = mapped_column(ARRAY(Text), default=list, nullable=False)
    budget: Mapped[dict] = mapped_column(JSONB, default=dict, nullable=False)
    provider_id: Mapped[UUID | None] = mapped_column(
        ForeignKey("platform_provider_profiles.id", ondelete="RESTRICT"), nullable=True
    )
    enabled: Mapped[bool] = mapped_column(
        Boolean, default=True, server_default=text("true"), nullable=False
    )
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)


class AgentSkill(Base):
    """One user skill card: a SKILL.md-shaped name, description and body (item 77, slice A).

    Skills are text, never code. The name is unique per owner case-insensitively and may not
    shadow a built-in mode card (the service refuses that), so a ``skill.read`` lookup can
    never be shadowed.
    """

    __tablename__ = "platform_agent_skills"
    __table_args__ = (
        Index(
            "uq_agent_skills_owner_name",
            text("lower(name)"),
            "tenant_id",
            "user_id",
            unique=True,
        ),
    )
    id: Mapped[UUID] = mapped_column(primary_key=True, default=uuid4)
    tenant_id: Mapped[UUID] = mapped_column(ForeignKey("platform_tenants.id"))
    user_id: Mapped[UUID] = mapped_column(ForeignKey("platform_users.id"))
    name: Mapped[str] = mapped_column(String(40))
    description: Mapped[str] = mapped_column(String(120))
    body: Mapped[str] = mapped_column(String(4000))
    enabled: Mapped[bool] = mapped_column(
        Boolean, default=True, server_default=text("true"), nullable=False
    )
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)


class AgentModelPrice(Base):
    """USD per million tokens for one provider/model pair, edited by a platform admin."""

    __tablename__ = "platform_agent_model_prices"
    __table_args__ = (
        PrimaryKeyConstraint("provider", "model", name="pk_agent_model_prices"),
        CheckConstraint(
            "in_per_mtok >= 0 AND out_per_mtok >= 0", name="ck_agent_model_prices_non_negative"
        ),
    )
    provider: Mapped[str] = mapped_column(String(40))
    model: Mapped[str] = mapped_column(String(200))
    in_per_mtok: Mapped[float] = mapped_column(Numeric(12, 6))
    out_per_mtok: Mapped[float] = mapped_column(Numeric(12, 6))
    updated_by: Mapped[UUID | None] = mapped_column(nullable=True)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)


class AgentPolicySettings(Base):
    """Editable ceilings and the platform-key flag, one row per scope.

    ``global`` rows are platform-wide (``tenant_id`` and ``user_id`` are NULL), ``tenant`` rows
    belong to one tenant, ``user`` rows to one member and ``member_default`` rows are a
    workspace's policy for members who set nothing of their own. A missing row (or a null
    field) means "use the next layer above, then the environment", so an empty table behaves
    exactly like today's env-only caps. The spend layers are resolved by ``spend_limits.resolve``.
    """

    __tablename__ = "platform_agent_policy_settings"
    __table_args__ = (
        CheckConstraint(
            "scope IN ('global', 'tenant', 'user', 'member_default')",
            name="ck_agent_policy_settings_scope",
        ),
        CheckConstraint(
            "(scope = 'global' AND tenant_id IS NULL AND user_id IS NULL) "
            "OR (scope = 'tenant' AND tenant_id IS NOT NULL AND user_id IS NULL) "
            "OR (scope = 'user' AND tenant_id IS NOT NULL AND user_id IS NOT NULL) "
            "OR (scope = 'member_default' AND tenant_id IS NOT NULL AND user_id IS NULL)",
            name="ck_agent_policy_settings_owner",
        ),
        CheckConstraint(
            "daily_usd IS NULL OR daily_usd >= 0", name="ck_agent_policy_settings_daily_usd"
        ),
        CheckConstraint(
            "monthly_usd IS NULL OR monthly_usd >= 0", name="ck_agent_policy_settings_monthly_usd"
        ),
        CheckConstraint(
            "daily_tokens IS NULL OR daily_tokens >= 0",
            name="ck_agent_policy_settings_daily_tokens",
        ),
        CheckConstraint(
            "monthly_tokens IS NULL OR monthly_tokens >= 0",
            name="ck_agent_policy_settings_monthly_tokens",
        ),
        Index("ix_agent_policy_settings_tenant_user", "tenant_id", "user_id", "scope"),
    )
    id: Mapped[UUID] = mapped_column(primary_key=True, default=uuid4)
    tenant_id: Mapped[UUID | None] = mapped_column(ForeignKey("platform_tenants.id"), nullable=True)
    user_id: Mapped[UUID | None] = mapped_column(ForeignKey("platform_users.id"), nullable=True)
    scope: Mapped[str] = mapped_column(String(16))
    daily_usd: Mapped[float | None] = mapped_column(Numeric(12, 6), nullable=True)
    monthly_usd: Mapped[float | None] = mapped_column(Numeric(12, 6), nullable=True)
    daily_tokens: Mapped[int | None] = mapped_column(Integer, nullable=True)
    monthly_tokens: Mapped[int | None] = mapped_column(Integer, nullable=True)
    allow_platform_key: Mapped[bool | None] = mapped_column(Boolean, nullable=True)
    # The agent's own limits (``run_limits.py``): only the fields this row overrides, e.g.
    # {"max_output_tokens": 12000, "daily_tasks": 30}. An absent name means "use the next layer,
    # then the built-in default". The safety rail is applied on read, so a stored value above it
    # is clamped, not fatal. JSONB keeps the family one column wide, so PR B (credits, RPM) needs
    # no new migration.
    limits: Mapped[dict | None] = mapped_column(JSONB, nullable=True)
    updated_by: Mapped[UUID | None] = mapped_column(nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)


class AgentWorkspaceSkill(Base):
    """One skill card a workspace added for its tutor, with its own on/off switch.

    The runtime reads only ``enabled`` rows (``workspace_skills.enabled_cards``) and presents
    them in every mode's skill index; ``skill.read`` returns the body by name. A disabled row
    is stored but never offered, so flipping the switch is honoured on the next turn with no
    migration or restart. ``name`` is unique per workspace and may not collide with a built-in
    mode card (the service refuses that), so a lookup can never be shadowed.
    """

    __tablename__ = "platform_agent_workspace_skills"
    __table_args__ = (
        UniqueConstraint("tenant_id", "name", name="uq_agent_workspace_skill_name"),
        Index("ix_agent_workspace_skills_tenant_enabled", "tenant_id", "enabled"),
    )
    id: Mapped[UUID] = mapped_column(primary_key=True, default=uuid4)
    tenant_id: Mapped[UUID] = mapped_column(ForeignKey("platform_tenants.id"))
    name: Mapped[str] = mapped_column(String(40))
    description: Mapped[str] = mapped_column(String(200))
    body: Mapped[str] = mapped_column(String(4000))
    enabled: Mapped[bool] = mapped_column(Boolean, default=True)
    added_by: Mapped[UUID] = mapped_column(ForeignKey("platform_users.id"))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)


class AgentSettingsAudit(Base):
    """One immutable row per settings or key write (review gate L5).

    ``changed_fields`` holds field names from a fixed vocabulary only. The key and its ``last4``
    are never written here, so an audit export cannot leak key material even partially. The
    listeners below make the row append-only: an update or delete raises rather than editing
    history. There is deliberately no cascade from tenant deletion, so removing a workspace does
    not erase the evidence of what was done in it. The one exception is account deletion, which
    erases a member's own user-scope rows through ``erase_member_audit_rows`` and nothing else.
    """

    __tablename__ = "platform_agent_settings_audit"
    __table_args__ = (
        Index("ix_agent_settings_audit_tenant_created", "tenant_id", "created_at"),
        Index("ix_agent_settings_audit_actor_created", "actor_id", "created_at"),
        CheckConstraint(
            "action IN ('settings_saved','key_saved','key_rotated','key_deleted','limits_saved')",
            name="ck_agent_settings_audit_action",
        ),
        CheckConstraint(
            "scope IN ('user','workspace','tenant','global')",
            name="ck_agent_settings_audit_scope",
        ),
    )
    id: Mapped[UUID] = mapped_column(primary_key=True, default=uuid4)
    tenant_id: Mapped[UUID] = mapped_column(ForeignKey("platform_tenants.id"))
    actor_id: Mapped[UUID] = mapped_column(ForeignKey("platform_users.id"))
    actor_role: Mapped[str] = mapped_column(String(24), default="")
    action: Mapped[str] = mapped_column(String(32))
    scope: Mapped[str] = mapped_column(String(16))
    provider: Mapped[str | None] = mapped_column(String(64), nullable=True)
    model: Mapped[str | None] = mapped_column(String(200), nullable=True)
    changed_fields: Mapped[list] = mapped_column(JSONB, default=list)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)


def _reject_audit_write(mapper, connection, target):  # noqa: ARG001
    raise ValueError("Agent settings audit rows are immutable")


event.listen(AgentSettingsAudit, "before_update", _reject_audit_write)
event.listen(AgentSettingsAudit, "before_delete", _reject_audit_write)


def erase_member_audit_rows(session, user_id) -> int:
    """Erase one member's own user-scope audit rows. Account deletion is the only caller.

    The listeners above refuse ORM UPDATE and DELETE, so no other code path can edit this history.
    This is the one sanctioned exception: a Core DELETE, which the ORM listeners never see, limited
    to rows the member acted on in their own scope. Workspace, tenant and global rows stay with the
    workspace, and the member's rows in those scopes keep the tombstoned actor's attribution.
    """
    table = AgentSettingsAudit.__table__
    result = session.execute(
        delete(table).where(table.c.actor_id == user_id, table.c.scope == "user")
    )
    return result.rowcount
