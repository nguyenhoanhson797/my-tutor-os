"""Resolve the per-mode and per-sub-agent models one run may use (item 77, slice A).

``resolve_run_models`` is the resolution half of the design memo §4.1: one frozen
``RunModels`` per run holding the three mode resolutions (model, guideline, config), the
default binding's resolution, and the resolved sub-agents. It is not wired into any run
path yet: the settings flag (``PLATFORM_AGENT_AGENT_SETTINGS_ENABLED``, default off) gates
the runtime slice that will consult it, and ``resolve_turn`` keeps answering turns exactly
as before.

Fallbacks, exactly:

    main:<mode> unset -> binding(default)
    sub:<slug> unset  -> binding(main:<start mode>), then binding(default);
                         source recorded as "main:<start mode>"
    default unset     -> fail closed

A binding row that exists but cannot be used (provider switched off or not this actor's,
model not listed, no sealed key, key that will not open) does not fall through to the next
key: the winning binding's owner pays, or the mode/sub-agent is unavailable. A broken
non-start mode is unavailable-only; a broken start mode refuses before any task row or
spend. A sub-agent with a broken explicit binding is omitted and recorded, never blocks.

Every winning provider is user-scoped and owned by the actor, enabled, with a sealed key
that opens. There is no workspace, platform or environment fallback in this path, and no
endpoint is contacted: the URL safety recheck stays at the client-build seam (slice C),
where today's profile turn path also rechecks it.

Providers are the owner's ``platform_provider_profiles`` rows (the provider table on
main), sealed with the profile AAD, and models are their ``platform_provider_models``
rows: the memo's ``platform_agent_providers`` names never landed, and profiles carry no
``kind``/per-model ``enabled`` column, so a model the profile does not list is
``model_disabled`` and a hidden model still resolves, as it does for a pinned chat today.

Bulk reads only: one query for mode settings, one for bindings, one join for
providers/models, and one decrypt per distinct provider (later bindings on the same
provider reuse the opened key, or its failure). Query counts are pinned by test.

Price gating follows the existing rule (``model_settings.require_price``): an unknown
price refuses only under a USD cap, and only when the caller supplies the price table.
Profiles carry no provider ``kind`` to key that table by, so the table is an explicit
opt-in here until a later slice keys prices for profiles.
"""

from dataclasses import dataclass, field
import re
from typing import Iterable, Mapping
from uuid import UUID

from sqlalchemy import select

from mytutoros.platform.errors import PlatformError
from mytutoros.platform.identity.models import utcnow

from . import keyvault, model_settings, modes
from .agent_files import AgentDefinition
from .models import (
    AgentBinding,
    AgentModeSetting,
    AgentSubagent,
    ProviderModel,
    ProviderProfile,
)

#: The open-key shape (memo §2.4): ``default``, one of the three mode keys, or a sub-agent
#: slug. Validated here and at every write; the column itself is plain text.
AGENT_KEY_PATTERN = r"^(default|main:(chat|build|teach)|sub:[a-z][a-z0-9-]{1,39})$"
_AGENT_KEY = re.compile(AGENT_KEY_PATTERN)

DEFAULT_MODE_CONFIG = {"allow_subagents": True, "max_delegations": 4}
MAX_GUIDELINE_CHARS = 1400
MAX_DELEGATIONS_RANGE = (0, 10)

REASON_MODE_MODEL_UNCONFIGURED = "mode_model_unconfigured"
REASON_DEFAULT_MODEL_UNCONFIGURED = "default_model_unconfigured"
REASON_PROVIDER_DISABLED = "provider_disabled"
REASON_MODEL_DISABLED = "model_disabled"
REASON_KEY_MISSING = "key_missing"
REASON_KEY_UNREADABLE = "key_unreadable"
REASON_UNKNOWN_PRICE = "unknown_price"

#: Every failure reason this module records, in memo order.
FAILURE_REASONS = (
    REASON_MODE_MODEL_UNCONFIGURED,
    REASON_DEFAULT_MODEL_UNCONFIGURED,
    REASON_PROVIDER_DISABLED,
    REASON_MODEL_DISABLED,
    REASON_KEY_MISSING,
    REASON_KEY_UNREADABLE,
    REASON_UNKNOWN_PRICE,
)


def valid_agent_key(key) -> bool:
    """True when ``key`` has the checked shape (existence is a separate, write-time rule)."""
    return isinstance(key, str) and bool(_AGENT_KEY.match(key))


def _validation(
    fields: dict[str, str], message: str = "The mode setting was refused"
) -> PlatformError:
    return PlatformError("validation_error", message, details={"fields": fields})


def clean_agent_key(key) -> str:
    """A key with the checked shape, or a ``validation_error`` naming the field."""
    cleaned = str(key or "").strip()
    if not valid_agent_key(cleaned):
        raise _validation({"key": "invalid"}, "The agent key does not have a valid shape")
    return cleaned


@dataclass(frozen=True)
class RunNeed:
    """What one run needs resolved: its start mode and the sub-agents to preflight.

    ``sub_definitions`` are the enabled catalogue the caller compiled (built-in AGENT.md
    definitions plus the service's re-parsed user documents); resolution preflights each
    one's binding. A ``sub:`` binding row with no definition here is an orphan: ignored,
    never deleted.
    """

    start_mode: str
    sub_definitions: tuple[AgentDefinition, ...] = ()


@dataclass(frozen=True)
class BindingResolution:
    """One winning binding, fully checked: the owner's provider, its listed model, and the
    opened key. ``api_key`` never enters a repr. ``params`` merges the model's own params
    under the binding's (the document-params rung arrives with the runtime slice, whose
    validator does not carry ``params`` yet)."""

    key: str
    provider_id: UUID
    provider: str
    model: str
    base_url: str | None
    params: dict
    api_key: str = field(repr=False)
    price_in: float | None = None
    price_out: float | None = None


@dataclass(frozen=True)
class ModeResolution:
    """One available mode: its winning binding plus the user's guideline and config."""

    mode: str
    source: str  # "mode" (main:<mode> won) or "default" (the fallback won)
    binding: BindingResolution
    guideline: str
    config: dict

    @property
    def guideline_chars(self) -> int:
        return len(self.guideline or "")


@dataclass(frozen=True)
class ModeUnavailable:
    """One mode that cannot resolve. Recorded, never fatal unless it is the start mode."""

    mode: str
    key: str
    reason: str


@dataclass(frozen=True)
class SubResolution:
    """One available sub-agent: its definition beside the model it will run on."""

    key: str
    name: str
    source: str  # "agent" (its own binding) or "main:<start mode>" (inherited)
    binding: BindingResolution
    definition: AgentDefinition


@dataclass(frozen=True)
class SubUnavailable:
    """One sub-agent omitted at preflight, with the binding failure that broke it."""

    key: str
    name: str
    reason: str


@dataclass(frozen=True)
class RunModels:
    """The frozen per-run resolution. Pure data: building it starts no task and spends
    nothing, so a caller can refuse a run on a broken start mode before any row exists."""

    start_mode: str
    modes: tuple[ModeResolution, ...]  # available modes, in MODES order
    unavailable_modes: tuple[ModeUnavailable, ...]
    default: BindingResolution | None
    subs: tuple[SubResolution, ...]
    unavailable_subs: tuple[SubUnavailable, ...]

    def mode(self, name: str) -> ModeResolution | None:
        """The available resolution for ``name``, or ``None`` when that mode is unavailable."""
        return next((item for item in self.modes if item.mode == name), None)


# -- Mode config ---------------------------------------------------------------


def clean_mode_config(raw, *, strict: bool = True) -> dict:
    """The typed mode config (memo §3.2): known keys, checked types and ranges.

    Strict (the save path): unknown keys and wrong types are refused. Lenient (the read
    path): a hand-written stored value degrades to the defaults key by key instead of
    failing a run preflight. Either way the result always carries both keys.
    """
    config = dict(DEFAULT_MODE_CONFIG)
    if raw is None:
        return config
    if not isinstance(raw, Mapping):
        if strict:
            raise _validation({"config": "must_be_object"})
        return config
    if strict and [str(key) for key in raw if key not in DEFAULT_MODE_CONFIG]:
        raise _validation({"config": "unknown_keys"})
    if "allow_subagents" in raw:
        value = raw["allow_subagents"]
        if isinstance(value, bool):
            config["allow_subagents"] = value
        elif strict:
            raise _validation({"config.allow_subagents": "must_be_boolean"})
    if "max_delegations" in raw:
        value = raw["max_delegations"]
        low, high = MAX_DELEGATIONS_RANGE
        if isinstance(value, bool) or not isinstance(value, int):
            if strict:
                raise _validation({"config.max_delegations": "must_be_integer"})
        elif low <= value <= high:
            config["max_delegations"] = value
        elif strict:
            raise _validation({"config.max_delegations": "out_of_range"})
    return config


def clean_guideline(raw) -> str:
    guideline = str(raw or "")
    if len(guideline) > MAX_GUIDELINE_CHARS:
        raise _validation({"guideline": "too_long"})
    return guideline


def clean_mode(raw) -> str:
    mode = str(raw or "").strip()
    if mode not in modes.MODES:
        raise _validation({"mode": "unknown_mode"})
    return mode


# -- Binding and mode-setting writes (the service seam slice B's API will call) --


def _own_provider(session, actor, provider_id) -> ProviderProfile:
    try:
        parsed = UUID(str(provider_id))
    except (ValueError, AttributeError, TypeError):
        raise PlatformError("not_found", "Not found") from None
    profile = session.scalar(
        select(ProviderProfile).where(
            ProviderProfile.id == parsed,
            ProviderProfile.tenant_id == actor.tenant_id,
            ProviderProfile.user_id == actor.user_id,
        )
    )
    if profile is None:
        raise PlatformError("not_found", "Not found")
    return profile


def _builtin_sub_names(provided: Iterable[str] | None) -> frozenset[str]:
    if provided is not None:
        return frozenset(provided)
    # Lazy: the safe-tool catalog lives with the runtime, whose imports are heavy.
    from .agent_files import builtin_agents
    from .deepagents_runner import SUBAGENT_SAFE_TOOLS

    return frozenset(item.name for item in builtin_agents(SUBAGENT_SAFE_TOOLS))


def save_binding(
    session,
    actor,
    key,
    *,
    provider_id,
    model,
    params=None,
    builtin_names: Iterable[str] | None = None,
) -> AgentBinding:
    """Bind one key to one of the actor's own profiles, after every write-side check.

    The key must have the checked shape; a ``sub:<slug>`` key must name a built-in AGENT.md
    or one of the actor's user sub-agent rows (an orphan key is refused on write, and only
    ignored on read); the provider must be the actor's own; the model must be one that
    profile lists. Params are stored as given: the allowed-key rules are the runtime
    slice's, not this seam's.
    """
    cleaned_key = clean_agent_key(key)
    if cleaned_key.startswith("sub:"):
        slug = cleaned_key[len("sub:") :]
        if slug not in _builtin_sub_names(builtin_names):
            exists = session.scalar(
                select(AgentSubagent.id).where(
                    AgentSubagent.tenant_id == actor.tenant_id,
                    AgentSubagent.user_id == actor.user_id,
                    AgentSubagent.name == slug,
                )
            )
            if exists is None:
                raise PlatformError(
                    "not_found",
                    "No such sub-agent",
                    details={"fields": {"key": "unknown_subagent"}},
                )
    profile = _own_provider(session, actor, provider_id)
    cleaned_model = str(model or "").strip()
    if not cleaned_model or len(cleaned_model) > 200:
        raise _validation({"model": "required"})
    listed = session.scalar(
        select(ProviderModel.id).where(
            ProviderModel.profile_id == profile.id,
            ProviderModel.model_id == cleaned_model,
        )
    )
    if listed is None:
        raise _validation({"model": "not_listed"})
    binding_params = {} if params is None else params
    if not isinstance(binding_params, Mapping):
        raise _validation({"params": "must_be_object"})
    row = session.scalar(
        select(AgentBinding).where(
            AgentBinding.tenant_id == actor.tenant_id,
            AgentBinding.user_id == actor.user_id,
            AgentBinding.agent_key == cleaned_key,
        )
    )
    if row is None:
        row = AgentBinding(
            tenant_id=actor.tenant_id,
            user_id=actor.user_id,
            agent_key=cleaned_key,
            provider_id=profile.id,
        )
        session.add(row)
    row.provider_id = profile.id
    row.model = cleaned_model
    row.params = dict(binding_params)
    row.updated_at = utcnow()
    session.flush()
    return row


def delete_binding(session, actor, key) -> None:
    """Remove one of the actor's bindings; a missing key is a ``not_found``."""
    cleaned_key = clean_agent_key(key)
    row = session.scalar(
        select(AgentBinding).where(
            AgentBinding.tenant_id == actor.tenant_id,
            AgentBinding.user_id == actor.user_id,
            AgentBinding.agent_key == cleaned_key,
        )
    )
    if row is None:
        raise PlatformError("not_found", "Not found")
    session.delete(row)
    session.flush()


def save_mode_settings(session, actor, mode, *, guideline=None, config=None) -> AgentModeSetting:
    """Upsert one mode's guideline and config, validated (memo §3.1/§3.2).

    ``None`` leaves that half at its stored value (or the empty guideline / default config
    on first save). The saved config is the normalized full map, so a read never has to
    guess which keys the user set.
    """
    cleaned_mode = clean_mode(mode)
    cleaned_guideline = clean_guideline(guideline) if guideline is not None else None
    cleaned_config = clean_mode_config(config) if config is not None else None
    row = session.scalar(
        select(AgentModeSetting).where(
            AgentModeSetting.tenant_id == actor.tenant_id,
            AgentModeSetting.user_id == actor.user_id,
            AgentModeSetting.mode == cleaned_mode,
        )
    )
    if row is None:
        row = AgentModeSetting(
            tenant_id=actor.tenant_id,
            user_id=actor.user_id,
            mode=cleaned_mode,
            guideline=cleaned_guideline or "",
            config=cleaned_config or dict(DEFAULT_MODE_CONFIG),
        )
        session.add(row)
    else:
        if cleaned_guideline is not None:
            row.guideline = cleaned_guideline
        if cleaned_config is not None:
            row.config = cleaned_config
    row.updated_at = utcnow()
    session.flush()
    return row


# -- Resolution ------------------------------------------------------------------


@dataclass(frozen=True)
class _Failure:
    reason: str


class _Resolver:
    """One resolution pass over the three bulk reads. Mutable scratch, never shared."""

    def __init__(self, session, actor, needed: RunNeed, *, prices, settings, kek):
        self.session = session
        self.tenant_id = actor.tenant_id
        self.user_id = actor.user_id
        self.needed = needed
        self.prices = prices
        self.settings = settings
        self._kek = kek
        self._kek_failed = False
        self._keys: dict[UUID, str | None] = {}  # provider_id -> opened key, or None
        self.settings_by_mode: dict[str, AgentModeSetting] = {}
        self.bindings: dict[str, AgentBinding] = {}
        self.profiles: dict[UUID, ProviderProfile] = {}
        self.models: dict[tuple[UUID, str], ProviderModel] = {}
        self._binding_cache: dict[str, BindingResolution | _Failure] = {}

    def _owned(self, model):
        return (
            model.tenant_id == self.tenant_id,
            model.user_id == self.user_id,
        )

    def load(self) -> None:
        for row in self.session.scalars(
            select(AgentModeSetting).where(*self._owned(AgentModeSetting))
        ):
            self.settings_by_mode[row.mode] = row
        for row in self.session.scalars(select(AgentBinding).where(*self._owned(AgentBinding))):
            if valid_agent_key(row.agent_key):
                self.bindings[row.agent_key] = row
        pairs = self.session.execute(
            select(ProviderProfile, ProviderModel)
            .outerjoin(ProviderModel, ProviderModel.profile_id == ProviderProfile.id)
            .where(*self._owned(ProviderProfile))
        ).all()
        for profile, model_row in pairs:
            self.profiles[profile.id] = profile
            if model_row is not None:
                self.models[(profile.id, model_row.model_id)] = model_row

    def _open_key(self, profile: ProviderProfile) -> str | None:
        """The opened key for one profile: one decrypt per distinct provider, cached."""
        if profile.id in self._keys:
            return self._keys[profile.id]
        opened: str | None = None
        if not self._kek_failed and profile.key_ciphertext:
            try:
                kek = self._kek if self._kek is not None else keyvault.load_kek()
                self._kek = kek
                opened = keyvault.open_sealed(
                    kek,
                    profile.key_ciphertext,
                    aad=keyvault.generation(self.tenant_id, profile.id, "profile"),
                )
            except keyvault.KeyVaultError:
                opened = None
        self._keys[profile.id] = opened
        return opened

    def resolve_binding(self, key: str) -> BindingResolution | _Failure:
        """Resolve one binding key on its own terms; no fallback happens here."""
        if key in self._binding_cache:
            return self._binding_cache[key]
        row = self.bindings.get(key)
        result: BindingResolution | _Failure
        if row is None:
            result = _Failure(REASON_DEFAULT_MODEL_UNCONFIGURED)
        else:
            result = self._check_row(key, row)
        self._binding_cache[key] = result
        return result

    def _check_row(self, key: str, row: AgentBinding) -> BindingResolution | _Failure:
        profile = self.profiles.get(row.provider_id)
        # The profiles were read under this actor's scope, so a provider that is switched
        # off, deleted, or another owner's is indistinguishable here: all fail closed as
        # provider_disabled rather than falling through to a different payer.
        if profile is None or not profile.enabled:
            return _Failure(REASON_PROVIDER_DISABLED)
        model_name = (row.model or "").strip()
        model_row = self.models.get((profile.id, model_name)) if model_name else None
        if model_row is None:
            return _Failure(REASON_MODEL_DISABLED)
        if not profile.key_ciphertext:
            return _Failure(REASON_KEY_MISSING)
        api_key = self._open_key(profile)
        if api_key is None:
            return _Failure(REASON_KEY_UNREADABLE)
        provider = f"profile:{profile.id}"
        price = None
        if self.prices is not None:
            price = model_settings.price_for(self.prices, provider, model_name)
            if price is None and model_settings.usd_capped(self.settings):
                return _Failure(REASON_UNKNOWN_PRICE)
        params = {**(model_row.extra_params or {}), **(row.params or {})}
        return BindingResolution(
            key=key,
            provider_id=profile.id,
            provider=provider,
            model=model_name,
            base_url=profile.base_url,
            params=params,
            api_key=api_key,
            price_in=price[0] if price else None,
            price_out=price[1] if price else None,
        )

    def resolve_mode(self, mode: str) -> tuple[ModeResolution | None, ModeUnavailable | None]:
        key = f"main:{mode}"
        row_setting = self.settings_by_mode.get(mode)
        guideline = (row_setting.guideline if row_setting else "") or ""
        config = clean_mode_config(row_setting.config if row_setting else None, strict=False)
        if key in self.bindings:
            won = self.resolve_binding(key)
            if isinstance(won, _Failure):
                return None, ModeUnavailable(mode=mode, key=key, reason=won.reason)
            return (
                ModeResolution(
                    mode=mode, source="mode", binding=won, guideline=guideline, config=config
                ),
                None,
            )
        won_default = self.resolve_binding("default")
        if isinstance(won_default, _Failure):
            return None, ModeUnavailable(mode=mode, key=key, reason=won_default.reason)
        return (
            ModeResolution(
                mode=mode, source="default", binding=won_default, guideline=guideline, config=config
            ),
            None,
        )

    def resolve_sub(
        self, definition: AgentDefinition, start_resolution: ModeResolution
    ) -> tuple[SubResolution | None, SubUnavailable | None]:
        key = f"sub:{definition.name}"
        if key in self.bindings:
            won = self.resolve_binding(key)
            if isinstance(won, _Failure):
                return None, SubUnavailable(key=key, name=definition.name, reason=won.reason)
            return (
                SubResolution(
                    key=key,
                    name=definition.name,
                    source="agent",
                    binding=won,
                    definition=definition,
                ),
                None,
            )
        return (
            SubResolution(
                key=key,
                name=definition.name,
                source=f"main:{self.needed.start_mode}",
                binding=start_resolution.binding,
                definition=definition,
            ),
            None,
        )

    def run(self) -> RunModels:
        self.load()
        start_mode = self.needed.start_mode
        available: list[ModeResolution] = []
        unavailable: list[ModeUnavailable] = []
        by_mode: dict[str, ModeResolution] = {}
        for mode in modes.MODES:
            resolution, failure = self.resolve_mode(mode)
            if resolution is not None:
                available.append(resolution)
                by_mode[mode] = resolution
            else:
                assert failure is not None
                unavailable.append(failure)
        if start_mode not in by_mode:
            failure = next(item for item in unavailable if item.mode == start_mode)
            reason = failure.reason
            if reason == REASON_DEFAULT_MODEL_UNCONFIGURED:
                # The whole chain is unset: the start mode itself has no model configured
                # (memo §4.1), which is the refusal a run sees before any spend.
                reason = REASON_MODE_MODEL_UNCONFIGURED
            raise PlatformError(
                "provider_unavailable",
                "The start mode's model is not configured",
                details={"reason": reason, "key": failure.key, "mode": start_mode},
            )
        default_won = self.resolve_binding("default")
        start_resolution = by_mode[start_mode]
        subs: list[SubResolution] = []
        unavailable_subs: list[SubUnavailable] = []
        for definition in self.needed.sub_definitions:
            resolution, failure = self.resolve_sub(definition, start_resolution)
            if resolution is not None:
                subs.append(resolution)
            else:
                assert failure is not None
                unavailable_subs.append(failure)
        return RunModels(
            start_mode=start_mode,
            modes=tuple(available),
            unavailable_modes=tuple(unavailable),
            default=default_won if isinstance(default_won, BindingResolution) else None,
            subs=tuple(subs),
            unavailable_subs=tuple(unavailable_subs),
        )


def resolve_run_models(
    session,
    actor,
    needed: RunNeed,
    *,
    prices: Iterable | None = None,
    settings=None,
    kek: bytes | None = None,
) -> RunModels:
    """Resolve every mode and preflighted sub-agent for one run (memo §4.1).

    ``needed.start_mode`` must be one of the three modes and must resolve: a broken start
    mode raises ``provider_unavailable`` (with the specific failure reason) before the
    caller can start a task or spend. Broken non-start modes and broken explicit
    sub-agent bindings are recorded on the frozen result instead.

    ``prices``/``settings`` opt into the unknown-price gate under a USD cap (see the
    module docstring); ``kek`` overrides the environment KEK for tests.
    """
    start_mode = clean_mode(needed.start_mode)
    needed = RunNeed(start_mode=start_mode, sub_definitions=tuple(needed.sub_definitions))
    for definition in needed.sub_definitions:
        if not valid_agent_key(f"sub:{definition.name}"):
            raise _validation(
                {"sub_agent": "invalid_name"}, "A preflighted sub-agent name is invalid"
            )
    resolver = _Resolver(session, actor, needed, prices=prices, settings=settings, kek=kek)
    return resolver.run()


__all__ = [
    "AGENT_KEY_PATTERN",
    "DEFAULT_MODE_CONFIG",
    "FAILURE_REASONS",
    "MAX_GUIDELINE_CHARS",
    "BindingResolution",
    "ModeResolution",
    "ModeUnavailable",
    "RunModels",
    "RunNeed",
    "SubResolution",
    "SubUnavailable",
    "clean_agent_key",
    "clean_guideline",
    "clean_mode",
    "clean_mode_config",
    "delete_binding",
    "resolve_run_models",
    "save_binding",
    "save_mode_settings",
    "valid_agent_key",
]
