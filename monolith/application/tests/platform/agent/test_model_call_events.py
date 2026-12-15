"""``model.call`` is one event per model call, from the same counters the trace carries.

These tests exercise the tracing proxy with tracing off and no database: the point is the
callback contract the activity log depends on - one call, one event; one drained stream, one
event; a failing log write never fails the turn - and that the payload copies the numbers
rather than computing them again.
"""

import asyncio
from types import SimpleNamespace

from mytutoros.platform.agent.events import model_call_payload
from mytutoros.platform.agent.tracing.openai import traced_chat_client


class _Usage:
    prompt_tokens = 120
    completion_tokens = 30
    total_tokens = 150
    prompt_tokens_details = None
    cache_read_input_tokens = 90
    cache_creation_input_tokens = None
    model_extra = None


def _response(text="hello"):
    return SimpleNamespace(
        choices=[SimpleNamespace(message=SimpleNamespace(content=text))], usage=_Usage()
    )


class _Completions:
    def __init__(self, *, chunks=None):
        self.calls = 0
        self._chunks = chunks

    async def create(self, **kwargs):
        self.calls += 1
        if self._chunks is None:
            return _response()
        return _FakeStream(self._chunks)


class _FakeStream:
    def __init__(self, chunks):
        self._chunks = list(chunks)
        self._index = 0

    def __aiter__(self):
        return self

    async def __anext__(self):
        if self._index >= len(self._chunks):
            raise StopAsyncIteration
        chunk = self._chunks[self._index]
        self._index += 1
        return chunk


def _client(**kwargs):
    completions = _Completions(**kwargs)
    return SimpleNamespace(chat=SimpleNamespace(completions=completions)), completions


def _stream_chunks():
    delta = SimpleNamespace(content=None, tool_calls=None)
    first = SimpleNamespace(
        choices=[SimpleNamespace(delta=SimpleNamespace(content="hel", tool_calls=None))],
        usage=None,
    )
    second = SimpleNamespace(
        choices=[SimpleNamespace(delta=SimpleNamespace(content="lo", tool_calls=None))],
        usage=_Usage(),
    )
    return [first, second], delta


def test_model_call_payload_copies_the_counters():
    payload = model_call_payload(
        {
            "model": "some-model",
            "usage": {
                "prompt_tokens": 100,
                "completion_tokens": 20,
                "total_tokens": 120,
                "cached_tokens": 40,
                "cache_creation_input_tokens": 10,
            },
            "cost_usd": 0.000123,
            "duration_ms": 412,
            "streamed": True,
            "tool_calls": ["read_file"],
        },
        provider="openai",
        step=3,
    )
    assert payload == {
        "model": "some-model",
        "tokens_in": 100,
        "tokens_out": 20,
        "tokens_cache_read": 40,
        "tokens_cache_creation": 10,
        "tokens_total": 120,
        "cost_usd": 0.000123,
        "duration_ms": 412,
        "streamed": True,
        "tool_calls": ["read_file"],
        "provider": "openai",
        "step": 3,
    }


class _DeepSeekUsage:
    prompt_tokens = 120
    completion_tokens = 30
    total_tokens = 150
    prompt_tokens_details = None
    cache_read_input_tokens = None
    cache_creation_input_tokens = None
    model_extra = {"prompt_cache_hit_tokens": 60}


def test_deepseek_prompt_cache_hit_tokens_map_to_cached_tokens():
    seen = []

    class _Completions:
        async def create(self, **kwargs):
            return SimpleNamespace(
                choices=[SimpleNamespace(message=SimpleNamespace(content="hello"))],
                usage=_DeepSeekUsage(),
            )

    inner = SimpleNamespace(chat=SimpleNamespace(completions=_Completions()))
    client = traced_chat_client(inner, None, "deepseek-chat", on_call=seen.append)
    asyncio.run(client.chat.completions.create(messages=[], model="deepseek-chat"))
    assert seen[0]["usage"]["cached_tokens"] == 60
    payload = model_call_payload(seen[0])
    assert payload["tokens_cache_read"] == 60


def test_one_plain_call_reports_one_model_call():
    seen = []
    inner, completions = _client()
    client = traced_chat_client(inner, None, "m", on_call=seen.append)
    asyncio.run(client.chat.completions.create(messages=[], model="m"))
    assert completions.calls == 1
    assert len(seen) == 1, "one call, one event"
    call = seen[0]
    assert call["streamed"] is False
    assert call["usage"]["total_tokens"] == 150
    assert call["cost_usd"] is None, "no cost function was given, so nothing is priced here"
    assert call["duration_ms"] >= 0


def test_one_drained_stream_reports_one_model_call():
    seen = []
    chunks, _ = _stream_chunks()
    inner, _ = _client(chunks=chunks)
    client = traced_chat_client(inner, None, "m", on_call=seen.append)

    async def drain():
        stream = await client.chat.completions.create(messages=[], stream=True)
        async for _chunk in stream:
            pass

    asyncio.run(drain())
    assert len(seen) == 1, "the stream reports once, at the end, not per chunk"
    call = seen[0]
    assert call["streamed"] is True
    assert call["usage"]["total_tokens"] == 150
    assert call["tool_calls"] == []


def test_closing_a_stream_twice_reports_once():
    seen = []
    chunks, _ = _stream_chunks()
    inner, _ = _client(chunks=chunks)
    client = traced_chat_client(inner, None, "m", on_call=seen.append)

    async def close_early():
        stream = await client.chat.completions.create(messages=[], stream=True)
        await stream.aclose()
        await stream.aclose()

    asyncio.run(close_early())
    assert len(seen) == 1


def test_a_failing_callback_never_fails_the_call():
    def boom(_call):
        raise RuntimeError("log write exploded")

    inner, completions = _client()
    client = traced_chat_client(inner, None, "m", on_call=boom)
    response = asyncio.run(client.chat.completions.create(messages=[], model="m"))
    assert completions.calls == 1
    assert response.choices[0].message.content == "hello"


def test_no_run_and_no_callback_returns_the_client_untouched():
    inner, _ = _client()
    assert traced_chat_client(inner, None, "m") is inner


def test_a_plain_response_to_a_stream_request_is_returned_unchanged_and_reported_once():
    seen = []
    inner, completions = _client()
    client = traced_chat_client(inner, None, "m", on_call=seen.append)
    response = asyncio.run(client.chat.completions.create(messages=[], model="m", stream=True))
    assert completions.calls == 1
    assert response.choices[0].message.content == "hello"
    assert len(seen) == 1
    assert seen[0]["streamed"] is False
    assert seen[0]["usage"]["total_tokens"] == 150


class _CloseOnlyStream:
    def __init__(self, chunks):
        self._chunks = list(chunks)
        self._index = 0
        self.closed = False

    def __aiter__(self):
        return self

    async def __anext__(self):
        if self._index >= len(self._chunks):
            raise StopAsyncIteration
        chunk = self._chunks[self._index]
        self._index += 1
        return chunk

    async def close(self):
        self.closed = True


class _CloseOnlyCompletions:
    def __init__(self, stream):
        self._stream = stream

    async def create(self, **kwargs):
        return self._stream


def test_closing_a_stream_that_only_has_close_closes_it_and_reports_once():
    seen = []
    chunks, _ = _stream_chunks()
    inner_stream = _CloseOnlyStream(chunks)
    inner = SimpleNamespace(chat=SimpleNamespace(completions=_CloseOnlyCompletions(inner_stream)))
    client = traced_chat_client(inner, None, "m", on_call=seen.append)

    async def close_early():
        stream = await client.chat.completions.create(messages=[], stream=True)
        await stream.__anext__()
        await stream.aclose()

    asyncio.run(close_early())
    assert inner_stream.closed is True
    assert len(seen) == 1
    assert seen[0]["streamed"] is True
