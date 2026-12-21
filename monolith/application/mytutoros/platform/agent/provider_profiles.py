"""Personal provider profiles with per-model advanced config (0.0.8 slice 2d).

A profile is one owner's named custom provider: a name, an optional base URL, one
sealed API key, and a list of models with per-model advanced config (context
window, max output tokens, multimodality, reasoning effort, extra params JSON).
Per the owner's scope call, profiles are PERSONAL: every read and write is scoped
to the verified actor's tenant and user, and nothing here is admin-gated — a
member manages their own profiles the way they manage their own run limits.

The same three rules shape this module as the settings service:

- A read never decrypts. ``list_profiles`` answers from key metadata; only the
  turn path (and the key-save rotation check) opens a sealed key.
- A key is write-only. Only ``last4`` and the timestamp leave the server; the
  audit row records field names, never values.
- Deleting a profile the owner's saved tutor choice references is refused: the
  owner changes the tutor first (no auto-reset). The settings foreign key is the
  delete backstop.
"""

from datetime import datetime, timedelta
import json
from uuid import UUID

from sqlalchemy import select
from sqlalchemy.exc import IntegrityError

from mytutoros.platform.errors import PlatformError
from mytutoros.platform.identity.models import utcnow
from mytutoros.services.provider_registry import API_FORMAT_VALUES, find_by_name

from . import keyvault
from .models import AgentBinding, AgentModelSettings, ProviderModel, ProviderProfile
from .network_guard import validate_base_url

MAX_NAME_CHARS = 80
MAX_BASE_URL_CHARS = 500
MAX_MODEL_ID_CHARS = 200
MAX_DISPLAY_NAME_CHARS = 200
MAX_EXTRA_PARAMS_CHARS = 4000
MAX_KEY_CHARS = 4000
#: The provider a personal profile's endpoint resolves as: the user-supplied,
#: OpenAI-compatible "custom" entry. Its spec decides which protocols a profile may choose.
PROFILE_PROVIDER = "custom"
#: The values the runtime's reasoning plumbing already understands (services/llm/
#: reasoning_params.py). "none" turns reasoning off; the rest are effort levels.
REASONING_EFFORTS = frozenset({"none", "low", "medium", "high", "xhigh", "max"})
#: The audit vocabulary this module writes (joined into the settings service's
#: CHANGED_FIELDS, so ``_audit`` accepts them).
AUDIT_FIELDS = frozenset(
    {
        "provider_profile.name",
        "provider_profile.base_url",
        "provider_profile.enabled",
        "provider_profile.api_format",
        "provider_profile.api_key",
        "provider_profile.models",
        "provider_profile.models.favourite",
        "provider_profile.models.hidden",
        "provider_profile.deleted",
    }
)


def _actor(actor):
    from .settings_service import Actor

    return Actor(
        actor.user_id,
        actor.tenant_id,
        frozenset(getattr(actor, "roles", ()) or ()),
        frozenset(getattr(actor, "permissions", ()) or ()),
    )


def _audit(session, actor, *, action, changed=()):
    # The audit action vocabulary is fixed in the database (ck_agent_settings_audit_action), so a
    # profile write records as a settings save with provider_profile.* field names: the same
    # evidence trail, without widening the constraint for a personal sub-feature.
    from .settings_service import USER
    from .settings_service import _audit as settings_audit

    settings_audit(session, actor, action="settings_saved", scope=USER, changed=changed)


def _clean_name(name):
    cleaned = str(name or "").strip()
    if not cleaned:
        raise PlatformError(
            "validation_error",
            "A profile name is required",
            details={"fields": {"name": "required"}},
        )
    if len(cleaned) > MAX_NAME_CHARS:
        raise PlatformError("validation_error", details={"fields": {"name": "too_long"}})
    return cleaned


def _clean_profile_base_url(raw):
    cleaned = str(raw or "").strip()
    if not cleaned:
        return None
    if len(cleaned) > MAX_BASE_URL_CHARS:
        raise PlatformError("validation_error", details={"fields": {"base_url": "too_long"}})
    # The same SSRF guard a workspace base URL override passes.
    return validate_base_url(cleaned)


def _own_profile(session, actor, profile_id) -> ProviderProfile:
    """The actor's own profile row, or 404. Nothing here can cross an owner boundary."""
    try:
        parsed = UUID(str(profile_id))
    except (ValueError, AttributeError):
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


def _model_view(row) -> dict:
    return {
        "model_id": row.model_id,
        "display_name": row.display_name,
        "context_window": row.context_window,
        "max_output_tokens": row.max_output_tokens,
        "multimodal": bool(row.multimodal),
        "favourite": bool(getattr(row, "favourite", False)),
        "hidden": bool(getattr(row, "hidden", False)),
        "reasoning_effort": row.reasoning_effort,
        "extra_params": dict(row.extra_params or {}),
    }


def profile_view(profile, models) -> dict:
    """One profile as the wire shape: metadata and model config, never key material."""
    return {
        "id": str(profile.id),
        "name": profile.name,
        "base_url": profile.base_url,
        "enabled": bool(profile.enabled),
        "api_format": getattr(profile, "api_format", None) or "auto",
        "has_key": bool(profile.key_ciphertext),
        "key_last4": profile.key_last4,
        "key_updated_at": profile.key_updated_at.isoformat() if profile.key_updated_at else None,
        "models": [_model_view(row) for row in models],
    }


def _profile_models(session, profile_id) -> list[ProviderModel]:
    return list(
        session.scalars(
            select(ProviderModel)
            .where(ProviderModel.profile_id == profile_id)
            .order_by(ProviderModel.created_at, ProviderModel.model_id)
        )
    )


def list_profiles(session, actor) -> list[dict]:
    """Every profile of this owner, newest first, with its model config."""
    actor = _actor(actor)
    profiles = list(
        session.scalars(
            select(ProviderProfile)
            .where(
                ProviderProfile.tenant_id == actor.tenant_id,
                ProviderProfile.user_id == actor.user_id,
            )
            .order_by(ProviderProfile.created_at.desc(), ProviderProfile.name)
        )
    )
    answer = []
    for profile in profiles:
        answer.append(profile_view(profile, _profile_models(session, profile.id)))
    return answer


def list_chat_models(session, actor) -> dict:
    """The models the chat may use, for the composer's picker, and the default a new chat follows.

    Each option is one of the actor's own profile models with the reasoning efforts that model
    supports. ``default`` is the saved tutor profile choice when it names a profile of the
    actor's, which is what ``resolve_turn`` uses first; otherwise it is the platform default, so
    the composer never names a setting the chat does not use.

    Picker flags (migration 0046): a hidden model is left out for new picks, and a favourite
    sorts first within its profile. The one exception is the model the saved default resolves
    to — the choice's model, or the profile's first listed model when the choice names none,
    which is what ``resolve_turn`` uses. That model stays listed (flagged ``hidden`` so the
    picker can label it) and stays the default, so the composer never names a setting the
    chat does not use. Neither flag touches credential resolution: a conversation pinned to
    a hidden model still resolves through its profile.
    """
    from mytutoros.services.model_selection.reasoning import supported_reasoning_efforts

    from .settings_service import saved_profile_choice

    actor = _actor(actor)
    saved = saved_profile_choice(session, actor)
    saved_profile_id = str(saved.get("profile_id")) if saved else None
    # The (profile_id, model_id) the saved default resolves to, decided per profile below:
    # the named model when the profile lists it, else its first listed model.
    default_target: tuple[str, str] | None = None
    options = []
    for profile in session.scalars(
        select(ProviderProfile).where(
            ProviderProfile.tenant_id == actor.tenant_id,
            ProviderProfile.user_id == actor.user_id,
            ProviderProfile.enabled.is_(True),
            ProviderProfile.key_ciphertext.is_not(None),
        )
    ):
        rows = _profile_models(session, profile.id)
        if saved_profile_id is not None and str(profile.id) == saved_profile_id and rows:
            named = saved.get("model")
            target = named if any(row.model_id == named for row in rows) else rows[0].model_id
            default_target = (str(profile.id), target)
        kept = []
        for row in rows:
            favourite = bool(getattr(row, "favourite", False))
            hidden = bool(getattr(row, "hidden", False))
            if hidden and (str(profile.id), row.model_id) != default_target:
                continue
            kept.append(
                {
                    "profile_id": str(profile.id),
                    "profile_name": profile.name,
                    "model_id": row.model_id,
                    "model_name": row.display_name or row.model_id,
                    "model": row.model_id,
                    "provider": "custom",
                    "provider_label": profile.name,
                    "favourite": favourite,
                    "hidden": hidden,
                    "supported_reasoning_efforts": supported_reasoning_efforts(
                        "custom", row.model_id
                    ),
                }
            )
        # Favourites first within this profile; the sort is stable, so the saved order
        # holds inside each group. The resolved default above is picked by identity, never
        # by position, so this order cannot rename the setting a turn starts from.
        kept.sort(key=lambda option: not option["favourite"])
        options.extend(kept)
    default = None
    if default_target is not None:
        picked = next(
            (o for o in options if (o["profile_id"], o["model_id"]) == default_target),
            None,
        )
        if picked is not None:
            default = {"profile_id": picked["profile_id"], "model_id": picked["model_id"]}
    return {
        "options": options,
        "default": default,
        "default_source": "saved" if default else "platform",
    }


def _claim_free_name(session, actor, name) -> None:
    taken = session.scalar(
        select(ProviderProfile.id).where(
            ProviderProfile.tenant_id == actor.tenant_id,
            ProviderProfile.user_id == actor.user_id,
            ProviderProfile.name.ilike(name),
        )
    )
    if taken is not None:
        raise PlatformError(
            "validation_error",
            "A profile with this name already exists",
            details={"fields": {"name": "name_taken"}},
        )


def _clean_enabled(raw):
    if not isinstance(raw, bool):
        raise PlatformError(
            "validation_error",
            details={"fields": {"enabled": "must_be_boolean"}},
        )
    return raw


def _clean_api_format(raw, provider=PROFILE_PROVIDER) -> str:
    """One endpoint protocol for a profile, validated against what the provider offers.

    ``api_format`` is the only protocol field the profile API accepts: it is the
    user-facing choice (``provider_registry.API_FORMAT_VALUES``), and the OpenAI
    ``wire_api`` a run uses is derived from it with ``wire_api_from_api_format``.
    ``auto`` is always accepted and keeps the historical resolution. A non-auto choice
    is accepted only for a provider that supports wire-api selection
    (OpenAI-compatible, non-OAuth) and lists that format; anything else is refused with a
    coded 422 rather than silently ignored, because dropping it would quietly change
    another provider's wire api.
    """
    value = "auto" if raw is None else str(raw).strip().lower()
    if value not in API_FORMAT_VALUES:
        raise PlatformError(
            "validation_error",
            "Unknown API format",
            details={"fields": {"api_format": "unknown_api_format"}},
        )
    spec = find_by_name(provider)
    if value != "auto" and (
        spec is None or not spec.supports_wire_api_selection or value not in spec.api_formats
    ):
        raise PlatformError(
            "validation_error",
            "This provider does not support that API format",
            details={"fields": {"api_format": "not_supported_for_provider"}},
        )
    return value


def create_profile(session, actor, body, *, environ=None) -> dict:
    """Create one personal profile. The name is unique per owner, case-insensitively."""
    actor = _actor(actor)
    name = _clean_name(body.get("name"))
    base_url = _clean_profile_base_url(body.get("base_url"))
    enabled = _clean_enabled(body["enabled"]) if "enabled" in body else True
    api_format = _clean_api_format(body.get("api_format"))
    _claim_free_name(session, actor, name)
    profile = ProviderProfile(
        tenant_id=actor.tenant_id,
        user_id=actor.user_id,
        name=name,
        base_url=base_url,
        enabled=enabled,
        api_format=api_format,
    )
    session.add(profile)
    try:
        session.flush()
    except IntegrityError:
        # A concurrent save with the same name won the unique index.
        session.rollback()
        raise PlatformError(
            "validation_error",
            "A profile with this name already exists",
            details={"fields": {"name": "name_taken"}},
        ) from None
    _audit(session, actor, action="profile_saved", changed=("provider_profile.name",))
    return profile_view(profile, [])


def update_profile(session, actor, profile_id, body, *, environ=None) -> dict:
    """Partial update of one profile's name or base URL; an absent field stays."""
    actor = _actor(actor)
    profile = _own_profile(session, actor, profile_id)
    changed = []
    if "name" in body:
        name = _clean_name(body.get("name"))
        if name.lower() != profile.name.lower():
            _claim_free_name(session, actor, name)
        if profile.name != name:
            profile.name = name
            changed.append("provider_profile.name")
    if "base_url" in body:
        base_url = _clean_profile_base_url(body.get("base_url"))
        if profile.base_url != base_url:
            profile.base_url = base_url
            changed.append("provider_profile.base_url")
    if "enabled" in body:
        enabled = _clean_enabled(body.get("enabled"))
        if profile.enabled != enabled:
            profile.enabled = enabled
            changed.append("provider_profile.enabled")
    if "api_format" in body:
        # Absent keeps the stored value; an explicit null clears it back to "auto".
        api_format = _clean_api_format(body.get("api_format"))
        if (profile.api_format or "auto") != api_format:
            profile.api_format = api_format
            changed.append("provider_profile.api_format")
    if changed:
        profile.updated_at = utcnow()
        _audit(session, actor, action="profile_updated", changed=changed)
    return profile_view(profile, _profile_models(session, profile.id))


def delete_profile(session, actor, profile_id, *, check_bindings: bool = False) -> None:
    """Delete one profile — refused while the owner's saved tutor choice uses it.

    The owner changes the tutor first; there is no auto-reset, per the owner's
    scope call. The check reads the same rows the settings read path does, so a
    workspace row can never authorise a personal delete either way.
    """
    actor = _actor(actor)
    profile = _own_profile(session, actor, profile_id)
    # Item 77 slice B: a provider a binding names cannot go - the screen must rebind
    # first. The 409 names the keys; the bindings' RESTRICT foreign key is the backstop.
    # Flag off leaves this route's behaviour (and old schemas without the binding
    # table) exactly as on main.
    if check_bindings:
        binding_keys = session.scalars(
            select(AgentBinding.agent_key).where(
                AgentBinding.tenant_id == actor.tenant_id,
                AgentBinding.user_id == actor.user_id,
                AgentBinding.provider_id == profile.id,
            )
        ).all()
        if binding_keys:
            raise PlatformError(
                "conflict",
                "The provider is in use by an agent binding. Rebind or remove it first.",
                details={
                    "fields": {"profile": "in_use"},
                    "keys": sorted(set(binding_keys)),
                    "reason": "provider_in_use",
                },
            )
    referencing = session.scalars(
        select(AgentModelSettings).where(
            AgentModelSettings.tenant_id == actor.tenant_id,
            AgentModelSettings.tutor_backend_profile_id == profile.id,
        )
    ).all()
    if referencing:
        raise PlatformError(
            "validation_error",
            "The tutor backend uses this profile. Change the tutor's provider first.",
            details={"fields": {"profile": "in_use_by_tutor"}},
        )
    session.delete(profile)
    _audit(session, actor, action="profile_deleted", changed=("provider_profile.deleted",))


def _clean_model_entry(entry, seen_ids) -> dict:
    """One model entry as stored columns, validated. Nothing here trusts the client.

    An entry carries no protocol of its own: the endpoint type is a profile property
    (``_clean_api_format``), and a run derives its wire api from the profile.
    """
    if not isinstance(entry, dict):
        raise PlatformError("validation_error", details={"fields": {"models": "invalid"}})
    model_id = str(entry.get("model_id") or "").strip()
    if not model_id or len(model_id) > MAX_MODEL_ID_CHARS:
        raise PlatformError("validation_error", details={"fields": {"models": "model_id_required"}})
    if model_id.lower() in seen_ids:
        raise PlatformError(
            "validation_error", details={"fields": {"models": "duplicate_model_id"}}
        )
    seen_ids.add(model_id.lower())
    display_name = entry.get("display_name")
    display_name = str(display_name).strip() if display_name is not None else None
    if not display_name:
        display_name = None
    elif len(display_name) > MAX_DISPLAY_NAME_CHARS:
        raise PlatformError(
            "validation_error", details={"fields": {"models": "display_name_too_long"}}
        )
    caps = {}
    for field in ("context_window", "max_output_tokens"):
        value = entry.get(field)
        if value is None:
            caps[field] = None
            continue
        try:
            value = int(value)
        except (TypeError, ValueError):
            raise PlatformError(
                "validation_error", details={"fields": {"models": f"{field}_invalid"}}
            ) from None
        if value <= 0:
            raise PlatformError(
                "validation_error", details={"fields": {"models": f"{field}_must_be_positive"}}
            )
        caps[field] = value
    effort = entry.get("reasoning_effort")
    if effort is not None:
        effort = str(effort).strip().lower()
        if effort not in REASONING_EFFORTS:
            raise PlatformError(
                "validation_error", details={"fields": {"models": "unknown_reasoning_effort"}}
            )
    extra = entry.get("extra_params")
    if extra is None:
        extra = {}
    if not isinstance(extra, dict):
        raise PlatformError(
            "validation_error", details={"fields": {"models": "extra_params_invalid"}}
        )
    try:
        encoded = json.dumps(extra)
    except (TypeError, ValueError):
        raise PlatformError(
            "validation_error", details={"fields": {"models": "extra_params_invalid"}}
        ) from None
    if len(encoded) > MAX_EXTRA_PARAMS_CHARS:
        raise PlatformError(
            "validation_error", details={"fields": {"models": "extra_params_too_long"}}
        )
    return {
        "model_id": model_id,
        "display_name": display_name,
        "context_window": caps["context_window"],
        "max_output_tokens": caps["max_output_tokens"],
        "multimodal": bool(entry.get("multimodal", False)),
        "favourite": bool(entry.get("favourite", False)),
        "hidden": bool(entry.get("hidden", False)),
        "reasoning_effort": effort,
        "extra_params": extra,
    }


def save_models(session, actor, profile_id, models) -> dict:
    """Replace the profile's model list wholesale, like the legacy llm editor did.

    Every entry is validated before anything is written, so a refusal leaves the
    previous list untouched. An empty list is a valid save: the profile keeps its
    info and simply offers no models yet.
    """
    actor = _actor(actor)
    profile = _own_profile(session, actor, profile_id)
    if not isinstance(models, list):
        raise PlatformError("validation_error", details={"fields": {"models": "invalid"}})
    seen_ids: set[str] = set()
    cleaned = [_clean_model_entry(entry, seen_ids) for entry in models]
    for row in _profile_models(session, profile.id):
        session.delete(row)
    # Flush the deletes before inserting: SQLAlchemy would otherwise insert the new rows
    # first, and re-saving an edited list would collide with the unique (profile_id, model_id).
    session.flush()
    # One clock read for the whole list and one microsecond per position: every read sorts on
    # created_at, so the saved order holds even when the list is written within one clock tick.
    base = utcnow()
    for position, entry in enumerate(cleaned):
        stamp = base + timedelta(microseconds=position)
        session.add(
            ProviderModel(profile_id=profile.id, created_at=stamp, updated_at=stamp, **entry)
        )
    profile.updated_at = utcnow()
    changed = ["provider_profile.models"]
    if any(entry["favourite"] for entry in cleaned):
        changed.append("provider_profile.models.favourite")
    if any(entry["hidden"] for entry in cleaned):
        changed.append("provider_profile.models.hidden")
    _audit(session, actor, action="profile_updated", changed=tuple(changed))
    return profile_view(profile, _profile_models(session, profile.id))


def add_model(session, actor, profile_id, entry) -> dict:
    """Append one model to a profile (item 77 slice B, memo §10 per-model POST)."""
    actor = _actor(actor)
    profile = _own_profile(session, actor, profile_id)
    cleaned = _clean_model_entry(entry, set())
    existing = next(
        (
            row
            for row in _profile_models(session, profile.id)
            if row.model_id.lower() == cleaned["model_id"].lower()
        ),
        None,
    )
    if existing is not None:
        raise PlatformError(
            "validation_error", details={"fields": {"models": "duplicate_model_id"}}
        )
    row = ProviderModel(profile_id=profile.id, **cleaned)
    session.add(row)
    session.flush()
    profile.updated_at = utcnow()
    _audit(session, actor, action="profile_updated", changed=("provider_profile.models",))
    return profile_view(profile, _profile_models(session, profile.id))


def update_model(session, actor, profile_id, model_id, changes) -> dict:
    """Partially update one listed model; an absent field keeps its stored value."""
    actor = _actor(actor)
    profile = _own_profile(session, actor, profile_id)
    row = session.scalar(
        select(ProviderModel).where(
            ProviderModel.profile_id == profile.id,
            ProviderModel.model_id == str(model_id),
        )
    )
    if row is None:
        raise PlatformError("not_found", "Not found")
    current = {
        "model_id": row.model_id,
        "display_name": row.display_name,
        "context_window": row.context_window,
        "max_output_tokens": row.max_output_tokens,
        "multimodal": bool(row.multimodal),
        "favourite": bool(row.favourite),
        "hidden": bool(row.hidden),
        "reasoning_effort": row.reasoning_effort,
        "extra_params": dict(row.extra_params or {}),
    }
    cleaned = _clean_model_entry({**current, **dict(changes or {})}, set())
    for field, value in cleaned.items():
        setattr(row, field, value)
    row.updated_at = utcnow()
    profile.updated_at = utcnow()
    session.flush()
    _audit(session, actor, action="profile_updated", changed=("provider_profile.models",))
    return profile_view(profile, _profile_models(session, profile.id))


def delete_model(session, actor, profile_id, model_id) -> None:
    """Remove one listed model, refused with 409 while a binding names it (slice B)."""
    actor = _actor(actor)
    profile = _own_profile(session, actor, profile_id)
    row = session.scalar(
        select(ProviderModel).where(
            ProviderModel.profile_id == profile.id,
            ProviderModel.model_id == str(model_id),
        )
    )
    if row is None:
        raise PlatformError("not_found", "Not found")
    binding_keys = session.scalars(
        select(AgentBinding.agent_key).where(
            AgentBinding.tenant_id == actor.tenant_id,
            AgentBinding.user_id == actor.user_id,
            AgentBinding.provider_id == profile.id,
            AgentBinding.model == row.model_id,
        )
    ).all()
    if binding_keys:
        raise PlatformError(
            "conflict",
            "The model is in use by an agent binding. Rebind or remove it first.",
            details={
                "fields": {"model": "in_use"},
                "keys": sorted(set(binding_keys)),
                "reason": "model_in_use",
            },
        )
    session.delete(row)
    session.flush()
    profile.updated_at = utcnow()
    _audit(session, actor, action="profile_updated", changed=("provider_profile.models",))


def save_profile_key(session, actor, profile_id, body, *, environ=None) -> dict:
    """Seal one API key for the profile. The answer is metadata only."""
    actor = _actor(actor)
    profile = _own_profile(session, actor, profile_id)
    api_key = str(body.get("api_key") or "").strip()
    if not api_key:
        raise PlatformError(
            "validation_error",
            "A provider key is required",
            details={"fields": {"api_key": "required"}},
        )
    if len(api_key) > MAX_KEY_CHARS:
        raise PlatformError("validation_error", details={"fields": {"api_key": "too_long"}})
    try:
        last4 = keyvault.last4(api_key)
    except keyvault.KeyVaultError:
        raise PlatformError(
            "validation_error", details={"fields": {"api_key": "too_short"}}
        ) from None
    rotated = bool(profile.key_ciphertext)
    # AAD binds the sealed key to this tenant and this profile: another profile's
    # row (or another owner's) cannot open it.
    profile.key_ciphertext = keyvault.seal(
        keyvault.load_kek(environ),
        api_key,
        aad=keyvault.generation(actor.tenant_id, profile.id, "profile"),
    )
    profile.key_last4 = last4
    profile.key_updated_at = utcnow()
    _audit(
        session,
        actor,
        action="profile_key_rotated" if rotated else "profile_key_saved",
        changed=("provider_profile.api_key",),
    )
    return profile_view(profile, _profile_models(session, profile.id))


def own_profile_id(raw) -> UUID | None:
    """The profile id as a UUID, or ``None`` when it is not one. Ownership is checked by callers."""
    if raw is None or raw == "":
        return None
    try:
        return UUID(str(raw))
    except (ValueError, TypeError, AttributeError):
        return None


def profile_model_ids(session, actor, profile_id) -> list[str] | None:
    """The model ids an actor's own profile lists, in order, or ``None`` if it is not theirs.

    Absent and not-theirs return the same answer, so a save cannot reveal another owner's
    profiles. Read under the actor's own tenant and user, like every profile query here.
    """
    actor = _actor(actor)
    profile = session.scalar(
        select(ProviderProfile.id).where(
            ProviderProfile.id == profile_id,
            ProviderProfile.tenant_id == actor.tenant_id,
            ProviderProfile.user_id == actor.user_id,
        )
    )
    if profile is None:
        return None
    return list(
        session.scalars(
            select(ProviderModel.model_id)
            .where(ProviderModel.profile_id == profile_id)
            .order_by(ProviderModel.created_at, ProviderModel.model_id)
        )
    )


def first_model_id(session, profile_id) -> str | None:
    """The profile's first listed model id, or ``None`` when it lists none yet."""
    return session.scalar(
        select(ProviderModel.model_id)
        .where(ProviderModel.profile_id == profile_id)
        .order_by(ProviderModel.created_at, ProviderModel.model_id)
        .limit(1)
    )


def find_referencing_choice(session, *, tenant_id, profile_id) -> AgentModelSettings | None:
    """The settings row whose saved tutor choice names this profile, if any."""
    return session.scalar(
        select(AgentModelSettings).where(
            AgentModelSettings.tenant_id == tenant_id,
            AgentModelSettings.tutor_backend_profile_id == profile_id,
        )
    )


def profile_timestamps_stale(profile, *, now: datetime) -> bool:
    """True when the profile was written after the caller's read (a lost-update check).

    Unused by the first slice: the routes are last-write-wins like the rest of
    settings. Kept as the documented hook for optimistic concurrency if the
    editor grows concurrent editors.
    """
    return profile.updated_at is not None and profile.updated_at > now
