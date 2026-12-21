"""Resolve the provider credential for one platform-agent run (BYOK contract 04).

The settings screen can store a member key, a workspace key and a platform key. Until this module
existed the tool loop ignored all of it and built its client from ``PLATFORM_LLM_*``. Here the
turn resolves the same precedence the read path reports - user key, then workspace key, then the
platform key only when a platform admin allowed it.

A provider profile the owner has switched off is refused, never skipped: the turn fails with
``not_configured``, and no other layer (the member's other key, the workspace key or the platform
key) pays in its place. A conversation's own choice on one of the owner's profiles refuses in the
same way when that profile is switched off, whatever model is named, or cannot pay: keyless
(``not_configured``), or a sealed key that cannot be opened (``key_unreadable``). An absent choice,
another owner's profile, a profile that no longer exists, or a model an enabled profile does not list
falls back to the saved default, and that default can still resolve to the workspace or platform layer.

The returned value carries the secret so the caller can hand it straight to the client factory;
its ``repr`` hides it, and nothing here logs or formats it.
"""

from dataclasses import dataclass, field, replace

from sqlalchemy import select

from mytutoros.platform.errors import PlatformError
from mytutoros.services.provider_registry import (
    api_format_for_provider,
    canonical_provider_name,
    find_by_name,
    wire_api_from_api_format,
)

from . import keyvault, model_settings, provider_profiles, settings_service
from .models import ProviderProfile
from .network_guard import require_safe_endpoint

PLATFORM_DEFAULT_PROVIDER = "openai"
BYOK_SOURCES = frozenset({model_settings.USER, model_settings.WORKSPACE})


@dataclass(frozen=True)
class ResolvedTurn:
    """The winning model and credential for one run. ``api_key`` never enters a repr."""

    provider: str
    model: str
    base_url: str | None
    api_key: str = field(repr=False)
    binding: str
    #: ``"byok"`` for a user or workspace key; ``None`` for the platform key (the default).
    billing: str | None = None
    #: The conversation's reasoning effort override, or ``None`` for the model's own default.
    reasoning_effort: str | None = None
    #: The endpoint protocol the winning profile saved (``provider_registry.API_FORMAT_VALUES``),
    #: or ``"auto"`` for a platform layer or a profile that never chose one.
    api_format: str = "auto"

    @property
    def wire_api(self) -> str:
        """The OpenAI endpoint ``api_format`` implies; ``"auto"`` keeps the historical choice."""
        return wire_api_from_api_format(self.api_format)


def _fail(reason: str, message: str) -> PlatformError:
    return PlatformError("provider_unavailable", message, details={"reason": reason})


def _no_layer() -> model_settings.ResolvedModel:
    """What a run with no paying layer reports: no provider, no model, no key."""
    return model_settings.ResolvedModel(
        provider=None,
        model=None,
        base_url=None,
        key_source=model_settings.NONE,
        key_last4=None,
    )


def key_metadata(session, actor, conversation_model=None) -> model_settings.ResolvedModel:
    """The winning layer's provider/model and key source, without decrypting anything.

    A conversation that pins one of the caller's profiles is decided by that profile, as the turn
    is. Switched off or keyless, it reports no layer; keyed, it reports the user layer. Whether the
    key opens is not read here: the status read and the start gate resolve the turn to find out.
    """
    if session is None:
        empty = model_settings.Layer()
        return model_settings.resolve_metadata(empty, empty, allow_platform_key=False)
    pinned = pinned_profile(session, actor, conversation_model)
    if pinned is not None:
        if not pinned.enabled or not pinned.key_ciphertext:
            return _no_layer()
        return model_settings.ResolvedModel(
            provider=f"profile:{pinned.id}",
            model=str(conversation_model.get("model_id") or "").strip(),
            base_url=pinned.base_url,
            base_url_source=model_settings.USER,
            key_source=model_settings.USER,
            key_last4=pinned.key_last4,
        )
    choice = settings_service.saved_profile_choice(session, actor)
    profile = None
    if choice is not None:
        # A profile tutor is a member credential: the start gate must admit the run and the
        # status read must show it, exactly as a stored user key does. This still never
        # decrypts; a sealed ciphertext counts as the user layer even if it is unreadable.
        profile = session.scalar(
            select(ProviderProfile).where(
                ProviderProfile.id == provider_profiles.own_profile_id(choice["profile_id"]),
                ProviderProfile.tenant_id == actor.tenant_id,
                ProviderProfile.user_id == actor.user_id,
            )
        )
        if profile is None or not profile.enabled:
            # No profile, or one switched off: no layer pays for this tutor. The start gate sees
            # no key here, so it refuses the run; it never reports a fallback layer as the payer.
            return model_settings.ResolvedModel(
                provider=None,
                model=None,
                base_url=None,
                key_source=model_settings.NONE,
                key_last4=None,
            )
    if profile is not None and profile.enabled:
        return model_settings.ResolvedModel(
            provider=f"profile:{profile.id}",
            model=choice.get("model") or provider_profiles.first_model_id(session, profile.id),
            base_url=profile.base_url,
            base_url_source=model_settings.USER,
            key_source=model_settings.USER if profile.key_ciphertext else model_settings.NONE,
            key_last4=profile.key_last4,
        )
    user, workspace = model_settings.load_layers(
        session, tenant_id=actor.tenant_id, user_id=actor.user_id
    )
    return model_settings.resolve_metadata(
        user,
        workspace,
        allow_platform_key=settings_service.allow_platform_key(session),
    )


def key_source(session, actor, conversation_model=None) -> str:
    """Which layer would pay for this actor's run, without decrypting anything.

    A stored ciphertext counts as its layer even if it turns out to be unreadable; the turn then
    refuses with ``key_unreadable`` rather than silently switching layers.
    """
    if session is None:
        return model_settings.NONE
    return key_metadata(session, actor, conversation_model).key_source


def _saved_profile_choice(session, actor) -> ResolvedTurn | None:
    """The owner's saved provider-profile tutor choice as a turn, or ``None``.

    Reads the same winning settings row the picker and the save path read, scoped to the
    actor's tenant and user. The profile is looked up under that owner too, so a profile id can
    never resolve another member's key. A profile with no sealed key refuses the turn: it names
    a provider the owner has not finished configuring. A profile switched off refuses it too.
    """
    choice = settings_service.saved_profile_choice(session, actor)
    if choice is None:
        return None
    profile = session.scalar(
        select(ProviderProfile).where(
            ProviderProfile.id == choice["profile_id"],
            ProviderProfile.tenant_id == actor.tenant_id,
            ProviderProfile.user_id == actor.user_id,
        )
    )
    if profile is None:
        raise _fail("not_configured", "The saved provider profile no longer exists")
    if not profile.enabled:
        # Switched off on purpose: refuse. No other profile, the workspace key or the platform key
        # pays in its place.
        raise _fail("not_configured", "The saved provider profile is switched off")
    if not profile.key_ciphertext:
        raise _fail("not_configured", "The saved provider profile has no key yet")
    try:
        api_key = keyvault.open_sealed(
            keyvault.load_kek(),
            profile.key_ciphertext,
            aad=keyvault.generation(actor.tenant_id, profile.id, "profile"),
        )
    except keyvault.KeyVaultError:
        # Replaced, never silently swapped for another key: a fallback would bill the wrong owner.
        raise _fail("key_unreadable", "The saved provider key could not be read") from None
    model_id = choice.get("model") or provider_profiles.first_model_id(session, profile.id)
    if not model_id:
        raise _fail("not_configured", "The saved provider profile lists no model")
    if profile.base_url:
        require_safe_endpoint(profile.base_url)
    return ResolvedTurn(
        provider=f"profile:{profile.id}",
        model=model_id,
        base_url=profile.base_url,
        api_key=api_key,
        binding="custom",
        billing="byok",
        api_format=_profile_api_format(profile),
    )


def pinned_profile(session, actor, conversation_model):
    """The caller's own profile that a conversation pin decides, or ``None``.

    Reads without decrypting. The pin decides when the profile is the caller's and either it is
    switched off (refused whatever model is named) or it is enabled and lists the model. An absent
    choice, a profile that is not the caller's or not found, and an enabled profile that does not
    list the model do not decide: the saved layers answer, exactly as they did before the pin.
    """
    if session is None or not conversation_model:
        return None
    profile_id = provider_profiles.own_profile_id(conversation_model.get("profile_id"))
    if profile_id is None:
        return None
    profile = session.scalar(
        select(ProviderProfile).where(
            ProviderProfile.id == profile_id,
            ProviderProfile.tenant_id == actor.tenant_id,
            ProviderProfile.user_id == actor.user_id,
        )
    )
    if profile is None:
        return None
    if profile.enabled:
        model_id = str(conversation_model.get("model_id") or "").strip()
        listed = provider_profiles.profile_model_ids(session, actor, profile_id)
        if listed is None or model_id not in listed:
            return None
    return profile


def _conversation_profile_choice(session, actor, conversation_model) -> ResolvedTurn | None:
    """The conversation's own model choice as a turn, or ``None`` when it is absent or not the caller's.

    The profile is read under the caller's own tenant and user first, exactly like the saved choice.
    An absent choice, and a profile id that is someone else's or not found, return ``None`` without
    reading anything else of that profile: the caller falls back to the saved default. Once the
    caller's own profile is found, a switched-off profile raises ``not_configured`` before the model is
    checked, so no fallback layer pays for it whatever model is named. An enabled profile that does not
    list the model falls back to the saved default. A listed model must be payable: no key yet raises
    ``not_configured``, and a sealed key that cannot be opened raises ``key_unreadable``. Neither falls
    back, and the saved default is not consulted.
    """
    profile = pinned_profile(session, actor, conversation_model)
    if profile is None:
        return None
    if not profile.enabled:
        raise _fail("not_configured", "The selected provider profile is switched off")
    model_id = str(conversation_model.get("model_id") or "").strip()
    if not profile.key_ciphertext:
        raise _fail("not_configured", "The selected provider profile has no key yet")
    try:
        api_key = keyvault.open_sealed(
            keyvault.load_kek(),
            profile.key_ciphertext,
            aad=keyvault.generation(actor.tenant_id, profile.id, "profile"),
        )
    except keyvault.KeyVaultError:
        # Refused, not a fallback: a fallback would bill a different owner than the one chosen.
        raise _fail("key_unreadable", "The selected provider key could not be read") from None
    if profile.base_url:
        require_safe_endpoint(profile.base_url)
    return ResolvedTurn(
        provider=f"profile:{profile.id}",
        model=model_id,
        base_url=profile.base_url,
        api_key=api_key,
        binding="custom",
        billing="byok",
        reasoning_effort=_clean_reasoning_effort(conversation_model.get("reasoning_effort")),
        api_format=_profile_api_format(profile),
    )


def _clean_reasoning_effort(raw) -> str | None:
    """The reasoning effort the runtime understands, or ``None`` for an absent or unknown value."""
    value = str(raw or "").strip().lower()
    return value if value in provider_profiles.REASONING_EFFORTS else None


def _profile_api_format(profile) -> str:
    """One profile's saved endpoint protocol, clamped to what a custom endpoint may speak.

    Read through the same registry helper the save path validates with, so a hand-edited or
    pre-migration row can never route a request at a protocol the provider does not serve.
    A profile that never chose one reads as ``"auto"``: the historical resolution.
    """
    return api_format_for_provider(getattr(profile, "api_format", None) or "auto", "custom")


def resolve_turn(session, actor, conversation_model: dict | None = None) -> ResolvedTurn:
    """Resolve this run's provider/model/base URL/key once. Raises ``provider_unavailable``.

    The layer that wins is the layer that is charged: a key that cannot be opened refuses the
    turn instead of falling back, because a fallback would bill a different owner (contract 04,
    gate R6). A base URL stored in a row is checked again here, immediately before the client is
    built, so a DNS rebind after the save cannot pass (gate P2).

    A saved tutor choice that names one of the owner's own provider profiles (R1b) resolves
    through that profile instead: its endpoint, its sealed key and the model the choice starts
    from. The profile is the owner's own, so it is charged to them like any member key.

    ``conversation_model`` is the conversation's own choice (profile and model, optional reasoning
    effort). It is checked against the caller's own profiles; an absent or invalid choice falls back
    to the saved default, never to another owner's profile.
    """
    if session is None:
        raise _fail("not_configured", "The AI provider is not configured")
    conversation = _conversation_profile_choice(session, actor, conversation_model)
    if conversation is not None:
        return conversation
    profile = _saved_profile_choice(session, actor)
    if profile is not None:
        return profile
    user, workspace = model_settings.load_layers(
        session, tenant_id=actor.tenant_id, user_id=actor.user_id
    )
    resolved = model_settings.resolve_credential(
        user,
        workspace,
        tenant_id=actor.tenant_id,
        user_id=actor.user_id,
        allow_platform_key=settings_service.allow_platform_key(session),
    )
    if resolved.key_source == model_settings.PLATFORM and not resolved.provider:
        # The documented deployment sets only PLATFORM_LLM_BASE_URL / MODEL / API_KEY. The
        # platform key has always spoken the OpenAI-compatible wire protocol, so an unset
        # provider means "openai" rather than "not configured".
        resolved = replace(resolved, provider=PLATFORM_DEFAULT_PROVIDER)
    if not resolved.configured:
        raise _fail("not_configured", "The AI provider is not configured")

    binding = canonical_provider_name(resolved.provider)
    if not binding or find_by_name(binding) is None:
        raise _fail("invalid_configuration", "The configured provider is not supported")
    if (user.base_url or workspace.base_url) and resolved.base_url:
        require_safe_endpoint(resolved.base_url)

    return ResolvedTurn(
        provider=resolved.provider or "",
        model=resolved.model or "",
        base_url=resolved.base_url,
        api_key=resolved.api_key or "",
        binding=binding,
        billing="byok" if resolved.key_source in BYOK_SOURCES else None,
    )


__all__ = [
    "BYOK_SOURCES",
    "ResolvedTurn",
    "key_metadata",
    "key_source",
    "pinned_profile",
    "resolve_turn",
]
