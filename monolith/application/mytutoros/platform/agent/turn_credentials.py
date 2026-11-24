"""Resolve the provider credential for one platform-agent run (BYOK contract 04).

The settings screen can store a member key, a workspace key and a platform key. Until this module
existed the tool loop ignored all of it and built its client from ``PLATFORM_LLM_*``. Here the
turn resolves the same precedence the read path reports - user key, then workspace key, then the
platform key only when a platform admin allowed it - and fails closed instead of silently falling
back to another owner's credential.

The returned value carries the secret so the caller can hand it straight to the client factory;
its ``repr`` hides it, and nothing here logs or formats it.
"""

from dataclasses import dataclass, field, replace

from mytutoros.platform.errors import PlatformError
from mytutoros.services.provider_registry import canonical_provider_name, find_by_name

from . import model_settings, settings_service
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


def _fail(reason: str, message: str) -> PlatformError:
    return PlatformError("provider_unavailable", message, details={"reason": reason})


def key_metadata(session, actor) -> model_settings.ResolvedModel:
    """The winning layer's provider/model and key source, without decrypting anything."""
    if session is None:
        empty = model_settings.Layer()
        return model_settings.resolve_metadata(empty, empty, allow_platform_key=False)
    user, workspace = model_settings.load_layers(
        session, tenant_id=actor.tenant_id, user_id=actor.user_id
    )
    return model_settings.resolve_metadata(
        user,
        workspace,
        allow_platform_key=settings_service.allow_platform_key(session),
    )


def key_source(session, actor) -> str:
    """Which layer would pay for this actor's run, without decrypting anything.

    A stored ciphertext counts as its layer even if it turns out to be unreadable; the turn then
    refuses with ``key_unreadable`` rather than silently switching layers.
    """
    if session is None:
        return model_settings.NONE
    return key_metadata(session, actor).key_source


def resolve_turn(session, actor) -> ResolvedTurn:
    """Resolve this run's provider/model/base URL/key once. Raises ``provider_unavailable``.

    The layer that wins is the layer that is charged: a key that cannot be opened refuses the
    turn instead of falling back, because a fallback would bill a different owner (contract 04,
    gate R6). A base URL stored in a row is checked again here, immediately before the client is
    built, so a DNS rebind after the save cannot pass (gate P2).
    """
    if session is None:
        raise _fail("not_configured", "The AI provider is not configured")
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


__all__ = ["BYOK_SOURCES", "ResolvedTurn", "key_metadata", "key_source", "resolve_turn"]
