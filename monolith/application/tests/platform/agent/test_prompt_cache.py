"""An Anthropic model behind an OpenAI-compatible endpoint gets cache breakpoints, and only then.

Fake client, no network and no real key. The endpoint is a bring-your-own-key "custom" base URL,
the case that was never marked before.
"""

from __future__ import annotations

import asyncio
import json
from types import SimpleNamespace
from typing import Any

import pytest

from mytutoros.platform.agent import loop as agent_loop
from mytutoros.platform.agent import sampling
from mytutoros.platform.agent.gateway import platform_priced
from mytutoros.platform.agent.prompt_cache import prompt_caching_applies, with_cache_markers
from mytutoros.platform.agent.turn_credentials import ResolvedTurn

from .test_loop_scripted import (
    FINAL_TURN,
    TASK,
    RecordingTool,
    ScriptedClient,
    _stub_identity_and_course,
    _tool_turn,
)
from .test_sampling_fallback import BASE_URL, _status_error

CLAUDE = "claude-sonnet-5-5"


class CacheRejectingClient(ScriptedClient):
    """Raises ``status`` whenever a ``cache_control`` marker is in the request."""

    def __init__(self, turns, *, status: int = 400) -> None:
        super().__init__(turns)
        inner_create = self.chat.completions.create
        self.attempts: list[dict[str, Any]] = []

        async def create(**kwargs: Any):
            self.attempts.append(json.loads(json.dumps(kwargs, default=str)))
            if "cache_control" in json.dumps(kwargs, default=str):
                raise _status_error(status)
            return await inner_create(**kwargs)

        self.chat.completions.create = create


@pytest.fixture(autouse=True)
def _fresh_memory():
    sampling.forget_rejections()
    yield
    sampling.forget_rejections()


def _run(monkeypatch, client, *, model=CLAUDE, binding="custom", billing="byok"):
    _stub_identity_and_course(monkeypatch)
    resolved = ResolvedTurn(
        provider="custom",
        model=model,
        base_url=BASE_URL,
        api_key="sk-test",
        binding=binding,
        billing=billing,
    )
    monkeypatch.setattr(agent_loop, "resolve_turn", lambda session, actor, *_: resolved)
    monkeypatch.setattr("mytutoros.runtime.agentic.client.build_openai_client", lambda c: client)
    monkeypatch.setattr(
        "mytutoros.runtime.agentic.client.can_use_native_tool_calling", lambda **kwargs: True
    )
    return asyncio.run(
        agent_loop.run_platform_agent(
            TASK, [RecordingTool("lesson.read")], agent_loop.Budget(), session=object()
        )
    )


def _text(message: dict[str, Any]) -> str:
    content = message["content"]
    return content if isinstance(content, str) else "".join(b["text"] for b in content)


def _markers(request: dict[str, Any]) -> int:
    return json.dumps(request, default=str).count('"cache_control"')


def test_claude_on_a_custom_binding_marks_system_tools_and_the_end(monkeypatch):
    client = ScriptedClient([FINAL_TURN])

    outcome = _run(monkeypatch, client)

    assert outcome.status == "ok"
    request = client.requests[0]
    system = request["messages"][0]
    assert system["content"][-1]["cache_control"] == {"type": "ephemeral"}
    assert any("cache_control" in tool for tool in request["tools"])
    assert request["messages"][-1]["content"][-1]["cache_control"] == {"type": "ephemeral"}
    assert 1 <= _markers(request) <= 4


@pytest.mark.parametrize("model", ["gpt-6-luna", "gemini-3-pro", "deepseek-chat"])
def test_a_model_that_does_not_understand_the_marker_gets_none(monkeypatch, model):
    client = ScriptedClient([FINAL_TURN])

    assert _run(monkeypatch, client, model=model).status == "ok"

    assert _markers(client.requests[0]) == 0


def test_anthropic_prefixed_models_are_marked_and_a_native_binding_is_not():
    assert prompt_caching_applies("custom", "anthropic/claude-sonnet-5-5")
    assert prompt_caching_applies("openrouter", "claude-haiku-5-5")
    assert not prompt_caching_applies("custom", "gpt-6-luna")
    # A native Anthropic binding marks its own requests inside its provider.
    assert not prompt_caching_applies("anthropic", CLAUDE)


def test_the_cacheable_prefix_is_identical_across_two_turns(monkeypatch):
    client = ScriptedClient([_tool_turn("lesson_read", {}, "c1"), FINAL_TURN])

    assert _run(monkeypatch, client).status == "ok"

    first, second = client.requests[:2]
    assert first["tools"] == second["tools"]
    assert first["messages"][0] == second["messages"][0]
    # The first request's last message carried the marker; the next keeps the same prefix text.
    assert _text(first["messages"][1]) == _text(second["messages"][1])
    names = [tool["function"]["name"] for tool in first["tools"]]
    assert names == sorted(names)


def test_tool_order_does_not_change_the_marked_request():
    messages = [{"role": "system", "content": "rules"}, {"role": "user", "content": "hi"}]
    tools = [{"type": "function", "function": {"name": name}} for name in ("b", "a", "c")]
    original = [dict(tool) for tool in tools]

    one = with_cache_markers({"messages": messages, "tools": tools})
    two = with_cache_markers({"messages": messages, "tools": list(reversed(tools))})

    assert one == two
    assert tools == original
    assert "cache_control" not in json.dumps(messages)


def test_a_400_on_the_marker_retries_once_without_it_and_is_remembered(monkeypatch):
    client = CacheRejectingClient([FINAL_TURN])

    outcome = _run(monkeypatch, client)

    assert outcome.status == "ok"
    assert [_markers(a) > 0 for a in client.attempts] == [True, False]
    assert sampling.remembered_rejection(sampling.endpoint_key(BASE_URL, CLAUDE), sampling.CACHE)
    second = CacheRejectingClient([FINAL_TURN])
    assert _run(monkeypatch, second).status == "ok"
    assert [_markers(a) > 0 for a in second.attempts] == [False]
    # Another model on the same endpoint is still tried with markers.
    other = sampling.endpoint_key(BASE_URL, "claude-haiku-5-5")
    assert not sampling.remembered_rejection(other, sampling.CACHE)


@pytest.mark.parametrize("status", [401, 403, 429, 503])
def test_other_statuses_are_never_retried_without_the_marker(monkeypatch, status):
    client = CacheRejectingClient([FINAL_TURN], status=status)

    outcome = _run(monkeypatch, client)

    assert outcome.status == "error"
    assert len(client.attempts) == 1
    assert not sampling.remembered_rejection(
        sampling.endpoint_key(BASE_URL, CLAUDE), sampling.CACHE
    )


def test_cache_counters_reach_the_usage_summary_and_lower_the_price(monkeypatch):
    usage = SimpleNamespace(
        prompt_tokens=5000,
        completion_tokens=100,
        total_tokens=5100,
        prompt_tokens_details=SimpleNamespace(cached_tokens=4412),
        cache_read_input_tokens=4412,
        cache_creation_input_tokens=0,
    )
    turn = [*FINAL_TURN]
    turn[-1].usage = usage
    outcome = _run(monkeypatch, ScriptedClient([turn]))

    assert outcome.usage["cache_read_tokens"] == 4412
    assert "cache_creation_tokens" not in outcome.usage
    cheap = platform_priced(outcome.usage)["total_cost_usd"]
    full = platform_priced({k: v for k, v in outcome.usage.items() if k != "cache_read_tokens"})[
        "total_cost_usd"
    ]
    assert cheap < full
