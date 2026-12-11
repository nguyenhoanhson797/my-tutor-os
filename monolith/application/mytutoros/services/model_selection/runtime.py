"""Runtime helpers for request-scoped model selection."""

from __future__ import annotations

from contextvars import Token
from typing import Any

from mytutoros.services.config.provider_runtime import ResolvedLLMConfig, resolve_llm_runtime_config
from mytutoros.services.llm import config as llm_config_module
from mytutoros.services.llm.config import LLMConfig
from mytutoros.services.model_selection.llm import LLMSelection


def llm_config_from_resolved(resolved: ResolvedLLMConfig) -> LLMConfig:
    """Convert provider-runtime output into the LLM service config shape."""
    return LLMConfig(
        model=resolved.model,
        api_key=resolved.api_key,
        base_url=resolved.base_url,
        effective_url=resolved.effective_url,
        binding=resolved.binding,
        provider_name=resolved.provider_name,
        provider_mode=resolved.provider_mode,
        api_version=resolved.api_version,
        extra_headers=resolved.extra_headers,
        wire_api=resolved.wire_api,
        api_format=resolved.api_format,
        reasoning_effort=resolved.reasoning_effort,
        context_window=resolved.context_window,
    )


def resolve_llm_config_for_selection(selection: Any) -> LLMConfig:
    """Resolve the LLM config for a chat/session selection reference.

    The one place a selection becomes a client config: every outside-pin consumer (co-writer,
    image description, memory consolidator modes, partner and session runtimes) resolves through
    here. An explicit selection names a member-chosen endpoint, so the config it produces is
    marked ``no_redirect`` here and nowhere else: built through ``provider_factory``, that mark
    makes the client never follow a redirect and connect only to an address it has itself
    checked (the pinned transport). No selection means the catalog default, unchanged.
    """
    pinned = llm_config_module.get_platform_llm_config()
    if pinned is not None:
        # A platform turn keeps its own model whatever selection it carries.
        return pinned
    if selection is None:
        return llm_config_module.get_llm_config()
    config = llm_config_from_resolved(resolve_llm_runtime_config(llm_selection=selection))
    if LLMSelection.from_payload(selection) is not None:
        config.no_redirect = True
    return config


def activate_llm_selection(selection: Any) -> tuple[LLMConfig, Token[LLMConfig | None]]:
    """Resolve and install a scoped LLM config for the current async context."""
    config = resolve_llm_config_for_selection(selection)
    token = llm_config_module.set_scoped_llm_config(config)
    return config, token


def reset_llm_selection(token: Token[LLMConfig | None] | None) -> None:
    if token is not None:
        llm_config_module.reset_scoped_llm_config(token)


__all__ = [
    "activate_llm_selection",
    "llm_config_from_resolved",
    "reset_llm_selection",
    "resolve_llm_config_for_selection",
]
