"""Wrap an OpenAI-compatible client so each model call is one ``generation`` observation.

The agent loop calls ``client.chat.completions.create(...)`` per step. Rather than threading a
tracer through the loop, this proxy keeps that interface and opens a generation around the call,
so the trace shows one generation per model call - interleaved with the tool spans - with the
model, the tokens the provider reported and the cached-token count when the provider sends one.

The loop streams (``stream=True``): ``create`` returns as soon as the response headers arrive, so
a generation that closed there would last a few milliseconds, carry no output and miss the usage
that only the final chunk reports. A streamed call therefore stays open until the stream is
drained, and the generation's output, tool-call names and usage come from the chunks themselves.

``run`` is a ``tracing.Run``; with no run (tracing off) the client is returned untouched.

``cost`` is optional: a function from one call's usage counters to its USD cost. When it is given,
each generation carries its own cost, so the generations add up to the run's total. Langfuse
prices nothing for a model it does not know, so the platform's own rate is the cost of record.

``on_call`` is optional and independent of tracing: it receives one dict per finished call - the
model, the provider's counters, the same cost the generation carried, the wall time and whether
the call was streamed. It is how the activity log gets a ``model.call`` without a second usage
accounting path; the callback is called after the generation closes and its failures are ignored,
so a broken log write cannot fail a turn.
"""

import inspect
import time
from typing import Any

GENERATION_NAME = "generate-response"


def traced_chat_client(client, run, model=None, cost=None, on_call=None, metadata=None):
    """The same client, opening a generation per ``chat.completions.create`` call.

    ``metadata`` (for example ``{"agent": "main:chat", "mode": "chat"}``) is added to every
    generation and to the activity-log call dict; with no metadata the call shape is unchanged.
    """
    if client is None:
        return client
    if run is None and on_call is None:
        return client
    return _TracedClient(client, run, model, cost, on_call, metadata)


def _priced(cost, counts):
    """One call's USD cost from its counters, or None. Pricing never breaks a turn."""
    if cost is None or not counts:
        return None
    try:
        return float(cost(counts))
    except Exception:  # pragma: no cover - a failing rate must not break the turn
        return None


def _notify(on_call, call):
    """Hand one finished call to the activity log. Never raises."""
    if on_call is None:
        return
    try:
        on_call(call)
    except Exception:  # pragma: no cover - the log must not fail the turn
        return


def traced_completion(complete, run, model=None):
    """A plain ``complete(prompt, system) -> text`` function, one generation per call."""
    if complete is None or run is None:
        return complete

    async def traced(prompt, system):
        with run.generation(
            name="complete",
            model=model,
            input=[
                {"role": "system", "content": system},
                {"role": "user", "content": prompt},
            ],
        ) as generation:
            text = await complete(prompt, system)
            generation.update(output=text if isinstance(text, str) else None)
            return text

    return traced


class _TracedClient:
    def __init__(self, inner, run, model, cost=None, on_call=None, metadata=None):
        self._inner = inner
        self.chat = _TracedChat(inner.chat, run, model, cost, on_call, metadata)

    def __getattr__(self, name):  # anything else the loop may touch
        return getattr(self._inner, name)


class _TracedChat:
    def __init__(self, inner, run, model, cost=None, on_call=None, metadata=None):
        self.completions = _TracedCompletions(
            inner.completions, run, model, cost, on_call, metadata
        )


class _NullGeneration:
    """Stands in for a generation when tracing is off but the activity log is on."""

    def __enter__(self):
        return self

    def __exit__(self, *_exc):
        return False

    def update(self, **_kwargs):
        return None

    def end(self):
        return None


def _ms(started):
    return int(round((time.monotonic() - started) * 1000))


def _generation(run, **kwargs):
    if run is None:
        return _NullGeneration()
    return run.generation(**kwargs)


def _open_generation(run, **kwargs):
    if run is None:
        return _NullGeneration()
    return run.open_generation(**kwargs)


class _TracedCompletions:
    def __init__(self, inner, run, model, cost=None, on_call=None, metadata=None):
        self._inner = inner
        self._run = run
        self._model = model
        self._cost = cost
        self._on_call = on_call
        self._metadata = dict(metadata or {})

    def _generation_metadata(self, extra=None):
        return {**self._metadata, **(extra or {})}

    def _call_metadata(self):
        return dict(self._metadata)

    async def create(self, **kwargs):
        model = kwargs.get("model") or self._model
        started = time.monotonic()
        if kwargs.get("stream"):
            return await self._create_stream(kwargs, model, started)
        with _generation(
            self._run,
            name=GENERATION_NAME,
            model=model,
            input=kwargs.get("messages"),
        ) as generation:
            response = await self._inner.create(**kwargs)
            counts = _usage(response)
            cost_usd = _priced(self._cost, counts)
            generation.update(
                output=_output_text(response),
                usage=counts,
                cost_usd=cost_usd,
                metadata=self._generation_metadata({"tools": len(kwargs.get("tools") or [])}),
            )
            _notify(
                self._on_call,
                {
                    "model": model,
                    "usage": counts,
                    "cost_usd": cost_usd,
                    "duration_ms": _ms(started),
                    "streamed": False,
                    **self._call_metadata(),
                },
            )
            return response

    async def _create_stream(self, kwargs, model, started):
        # Opened detached: the stream is read on a later task (the loop's idle-timeout wrapper
        # awaits each chunk in its own task), so the generation must not become the current span
        # here. It is ended by the stream wrapper once the stream is drained.
        generation = _open_generation(
            self._run,
            name=GENERATION_NAME,
            model=model,
            input=kwargs.get("messages"),
        )
        try:
            stream = await self._inner.create(**kwargs)
        except BaseException as exc:
            generation.update(level="ERROR", status_message=type(exc).__name__)
            generation.end()
            _notify(
                self._on_call,
                {
                    "model": model,
                    "usage": None,
                    "cost_usd": None,
                    "duration_ms": _ms(started),
                    "streamed": True,
                    "error": type(exc).__name__,
                    **self._call_metadata(),
                },
            )
            raise
        if not (hasattr(stream, "__aiter__") or hasattr(stream, "__anext__")):
            # An adapter that ignored ``stream=True`` and returned a plain response: record the
            # generation now and hand the response through unchanged for the caller's fallback.
            counts = _usage(stream)
            cost_usd = _priced(self._cost, counts)
            generation.update(
                output=_output_text(stream),
                usage=counts,
                cost_usd=cost_usd,
                metadata=self._generation_metadata({"tools": len(kwargs.get("tools") or [])}),
            )
            generation.end()
            _notify(
                self._on_call,
                {
                    "model": model,
                    "usage": counts,
                    "cost_usd": cost_usd,
                    "duration_ms": _ms(started),
                    "streamed": False,
                    **self._call_metadata(),
                },
            )
            return stream
        return _TracedStream(
            stream,
            generation,
            model=model,
            started=started,
            tools=len(kwargs.get("tools") or []),
            cost=self._cost,
            on_call=self._on_call,
            metadata=self._call_metadata(),
        )


class _TracedStream:
    """Passes the provider's chunks through unchanged, and closes the generation at the end.

    The output is the assistant text in order, the names of the tools it asked for (never their
    arguments, which can carry the learner's words) and the usage from the final chunk.
    """

    def __init__(
        self,
        stream,
        generation,
        *,
        model=None,
        started=None,
        tools: int,
        cost=None,
        on_call=None,
        metadata=None,
    ):
        self._stream = stream
        self._generation = generation
        self._model = model
        self._started = started if started is not None else time.monotonic()
        self._tools = tools
        self._cost = cost
        self._on_call = on_call
        self._metadata = dict(metadata or {})
        self._text: list[str] = []
        self._tool_names: dict[int, str] = {}
        self._usage: dict[str, Any] | None = None
        self._closed = False

    def __aiter__(self):
        return self

    async def __anext__(self):
        try:
            chunk = await self._stream.__anext__()
        except StopAsyncIteration:
            self._close(None)
            raise
        except BaseException as exc:
            self._close(exc)
            raise
        self._absorb(chunk)
        return chunk

    async def aclose(self):
        try:
            # Provider adapters spell it ``close`` (some async, some sync); the OpenAI SDK
            # stream spells it ``aclose``. Close whichever exists so a cancelled stream
            # still cancels its producer task.
            closer = getattr(self._stream, "aclose", None) or getattr(self._stream, "close", None)
            if closer is not None:
                result = closer()
                if inspect.isawaitable(result):
                    await result
        finally:
            self._close(None)

    def _absorb(self, chunk) -> None:
        try:
            usage = _usage(chunk) if getattr(chunk, "usage", None) is not None else None
            if usage:
                self._usage = usage
            choices = getattr(chunk, "choices", None) or []
            if not choices:
                return
            delta = getattr(choices[0], "delta", None)
            content = getattr(delta, "content", None)
            if isinstance(content, str):
                self._text.append(content)
            for call in getattr(delta, "tool_calls", None) or []:
                index = int(getattr(call, "index", 0) or 0)
                function = getattr(call, "function", None)
                name = getattr(function, "name", None)
                if isinstance(name, str) and name:
                    self._tool_names[index] = name
        except Exception:  # pragma: no cover - a broken chunk must not break the turn
            return

    def _close(self, exc) -> None:
        if self._closed:
            return
        self._closed = True
        text = "".join(self._text)
        metadata = {
            **self._metadata,
            "tools": self._tools,
            "tool_calls": [self._tool_names[i] for i in sorted(self._tool_names)],
        }
        if exc is not None:
            # The class name only: a provider error can quote the request it failed.
            metadata["error"] = type(exc).__name__
        self._generation.update(
            output=text or None,
            usage=self._usage,
            cost_usd=_priced(self._cost, self._usage),
            metadata=metadata,
            level="ERROR" if exc is not None else None,
            status_message=type(exc).__name__ if exc is not None else None,
        )
        self._generation.end()
        call = {
            "model": self._model,
            "usage": self._usage,
            "cost_usd": _priced(self._cost, self._usage),
            "duration_ms": _ms(self._started),
            "streamed": True,
            "tool_calls": metadata["tool_calls"],
            **self._metadata,
        }
        if exc is not None:
            call["error"] = type(exc).__name__
        _notify(self._on_call, call)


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
        if read is None:
            read = usage.model_extra.get("prompt_cache_hit_tokens")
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
