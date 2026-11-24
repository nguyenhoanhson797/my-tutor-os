"""Wrap an OpenAI-compatible client so each model call is one ``generation`` observation.

The agent loop calls ``client.chat.completions.create(...)`` per step. Rather than threading a
tracer through the loop, this proxy keeps that interface and opens a generation around the call,
so the trace shows one generation per model call - interleaved with the tool spans - with the
model, the tokens the provider reported and the cached-token count when the provider sends one.

``run`` is a ``tracing.Run``; with no run (tracing off) the client is returned untouched.
"""

from typing import Any


def traced_chat_client(client, run, model=None):
    """The same client, opening a generation per ``chat.completions.create`` call."""
    if client is None or run is None:
        return client
    return _TracedClient(client, run, model)


class _TracedClient:
    def __init__(self, inner, run, model):
        self._inner = inner
        self.chat = _TracedChat(inner.chat, run, model)

    def __getattr__(self, name):  # anything else the loop may touch
        return getattr(self._inner, name)


class _TracedChat:
    def __init__(self, inner, run, model):
        self.completions = _TracedCompletions(inner.completions, run, model)


class _TracedCompletions:
    def __init__(self, inner, run, model):
        self._inner = inner
        self._run = run
        self._model = model

    async def create(self, **kwargs):
        model = kwargs.get("model") or self._model
        with self._run.generation(
            name="generate-response",
            model=model,
            input=kwargs.get("messages"),
        ) as generation:
            response = await self._inner.create(**kwargs)
            generation.update(
                output=_output_text(response),
                usage=_usage(response),
                metadata={"tools": len(kwargs.get("tools") or [])},
            )
            return response


def _output_text(response) -> str | None:
    """The assistant text a reviewer wants to read, not the whole wire object."""
    try:
        choices = getattr(response, "choices", None) or []
        if not choices:
            return None
        message = getattr(choices[0], "message", None)
        content = getattr(message, "content", None)
        if isinstance(content, str):
            return content
        return None
    except Exception:  # pragma: no cover - a broken shape must not break the turn
        return None


def _usage(response) -> dict[str, Any] | None:
    """The provider's counters, in the names ``tracing.usage_details`` maps to Langfuse."""
    usage = getattr(response, "usage", None)
    if usage is None:
        return None
    cached = getattr(getattr(usage, "prompt_tokens_details", None), "cached_tokens", None)
    # Anthropic-style counters some gateways add next to the OpenAI ones.
    read = getattr(usage, "cache_read_input_tokens", None)
    created = getattr(usage, "cache_creation_input_tokens", None)
    if read is None and isinstance(getattr(usage, "model_extra", None), dict):
        read = usage.model_extra.get("cache_read_input_tokens")
        created = (
            created if created is not None else usage.model_extra.get("cache_creation_input_tokens")
        )
    counters = {
        "prompt_tokens": getattr(usage, "prompt_tokens", None),
        "completion_tokens": getattr(usage, "completion_tokens", None),
        "total_tokens": getattr(usage, "total_tokens", None),
        "cached_tokens": read if read is not None else cached,
    }
    if created is not None:
        counters["cache_creation_input_tokens"] = created
    return counters
