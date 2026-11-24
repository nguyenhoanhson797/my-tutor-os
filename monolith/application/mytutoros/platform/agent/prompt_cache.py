"""Prompt-cache breakpoints for the platform agent on an OpenAI-compatible route.

An Anthropic model behind an OpenAI-compatible endpoint (a BYOK "custom" base URL, OpenRouter, a
gateway) caches only when the request carries Anthropic-style ``cache_control`` markers; without
them every call re-bills the whole prompt. ``agents/loop`` already marks its own requests, but the
platform loop builds its requests through ``runtime/agentic`` and never reached that helper, and
its binding gate refused ``custom``. The gate here is the model name, like
``OpenAICompatProvider.supports_prompt_caching_for``: only Anthropic families understand the marker.

Breakpoints (at most four, the provider helper enforces it): the system prompt, the tool list and
the end of the request, which moves forward as the tool loop appends messages so each call reads the
previous call's prefix. Everything per-turn (the learner's message, recalled facts, course context)
is a user message and so sits after the system breakpoint. Tool schemas are sorted by name, so the
prefix is byte-identical from turn to turn whatever order the caller listed the tools in.

Anthropic only caches a prefix of at least ~1024 tokens (Sonnet and Opus; more for Haiku), so a short
prompt is sent with markers and simply does not cache.
"""

from typing import Any


def prompt_caching_applies(binding: str | None, model: str | None) -> bool:
    """Whether to send ``cache_control`` for this binding and model."""
    from mytutoros.services.llm.provider_core.openai_compat_provider import OpenAICompatProvider
    from mytutoros.services.provider_registry import find_by_name

    if not OpenAICompatProvider.supports_prompt_caching_for(model):
        return False
    spec = find_by_name(binding) if binding else None
    # A native Anthropic binding marks its own requests inside its provider; an unknown binding
    # is a custom OpenAI-compatible endpoint.
    return spec is None or spec.backend == "openai_compat"


def with_cache_markers(kwargs: dict[str, Any]) -> dict[str, Any]:
    """A copy of the request with breakpoints on the stable prefix; the input is not modified."""
    from mytutoros.services.llm.provider_core.openai_compat_provider import OpenAICompatProvider

    messages = kwargs.get("messages")
    if not messages:
        return kwargs
    tools = kwargs.get("tools")
    if tools:
        tools = sorted(tools, key=lambda tool: str((tool.get("function") or {}).get("name", "")))
    marked_messages, marked_tools = OpenAICompatProvider._apply_cache_control(
        messages, tools, stable_history_end=True
    )
    request = {**kwargs, "messages": marked_messages}
    if marked_tools is not None:
        request["tools"] = marked_tools
    return request
