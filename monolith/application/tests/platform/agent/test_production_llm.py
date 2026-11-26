"""The production client talks only to the configured endpoint, through a fake transport.

No real provider call: the OpenAI SDK's HTTP client is replaced with an
``httpx.MockTransport`` at the SDK constructor boundary.
"""

import asyncio
import json
from types import SimpleNamespace

import httpx

from mytutoros.platform.agent import loop as agent_loop
from mytutoros.runtime.agentic import client as agentic_client

ENDPOINT = "https://fake.invalid/v1"


def test_production_client_sends_only_to_the_configured_endpoint(monkeypatch):
    seen_urls: list[str] = []

    def handler(request: httpx.Request) -> httpx.Response:
        seen_urls.append(str(request.url))
        body = {
            "id": "fake-1",
            "object": "chat.completion",
            "created": 0,
            "model": "gpt-4o-mini",
            "choices": [
                {
                    "index": 0,
                    "message": {"role": "assistant", "content": "ok"},
                    "finish_reason": "stop",
                }
            ],
            "usage": {"prompt_tokens": 1, "completion_tokens": 1, "total_tokens": 2},
        }
        return httpx.Response(
            200, content=json.dumps(body), headers={"content-type": "application/json"}
        )

    llm = SimpleNamespace(
        binding="openai",
        model="gpt-4o-mini",
        api_key="test-key",
        base_url=ENDPOINT,
        api_version=None,
        extra_headers=None,
        reasoning_effort=None,
    )
    monkeypatch.setattr("mytutoros.services.llm.get_llm_config", lambda: llm)

    original_kwargs = agentic_client.openai_sdk_client_kwargs

    def with_fake_transport(**kwargs):
        sdk_kwargs = original_kwargs(**kwargs)
        sdk_kwargs["http_client"] = httpx.AsyncClient(transport=httpx.MockTransport(handler))
        return sdk_kwargs

    monkeypatch.setattr(agentic_client, "openai_sdk_client_kwargs", with_fake_transport)

    client, model, binding, completion_kwargs = agent_loop._production_llm()

    async def call():
        return await client.chat.completions.create(
            model=model, messages=[{"role": "user", "content": "hi"}]
        )

    response = asyncio.run(call())

    assert response.choices[0].message.content == "ok"
    assert binding == "openai"
    assert seen_urls and all(url.startswith(ENDPOINT) for url in seen_urls)


def _fake_endpoint(monkeypatch):
    """Point the SDK at a fake transport and return the bodies it received."""
    bodies: list[dict] = []

    def handler(request: httpx.Request) -> httpx.Response:
        bodies.append(json.loads(request.content))
        body = {
            "id": "fake-1",
            "object": "chat.completion",
            "created": 0,
            "model": "gpt-4o-mini",
            "choices": [
                {
                    "index": 0,
                    "message": {"role": "assistant", "content": "ok"},
                    "finish_reason": "stop",
                }
            ],
            "usage": {"prompt_tokens": 1, "completion_tokens": 1, "total_tokens": 2},
        }
        return httpx.Response(
            200, content=json.dumps(body), headers={"content-type": "application/json"}
        )

    original_kwargs = agentic_client.openai_sdk_client_kwargs

    def with_fake_transport(**kwargs):
        sdk_kwargs = original_kwargs(**kwargs)
        sdk_kwargs["http_client"] = httpx.AsyncClient(transport=httpx.MockTransport(handler))
        return sdk_kwargs

    monkeypatch.setattr(agentic_client, "openai_sdk_client_kwargs", with_fake_transport)
    return bodies


def _resolved(billing="byok"):
    from mytutoros.platform.agent.turn_credentials import ResolvedTurn

    return ResolvedTurn(
        provider="openai",
        model="gpt-4o-mini",
        base_url=ENDPOINT,
        api_key="test-key",
        binding="openai",
        billing=billing,
    )


def _send(client, model, kwargs=None):
    async def call():
        return await client.chat.completions.create(
            model=model, messages=[{"role": "user", "content": "hi"}], **(kwargs or {})
        )

    asyncio.run(call())


def test_agent_params_reach_the_request_and_cannot_raise_the_token_cap(monkeypatch):
    bodies = _fake_endpoint(monkeypatch)
    limits = SimpleNamespace(max_output_tokens=10_000)

    client, model, _, kwargs = agent_loop._production_llm(
        limits=limits, params={"temperature": 0.7, "max_output_tokens": 64}
    )
    _send(client, model, kwargs)

    assert kwargs["temperature"] == 0.7
    body = bodies[-1]
    assert body["temperature"] == 0.7
    assert body.get("max_tokens", body.get("max_completion_tokens")) == 64


def test_a_byok_run_keeps_an_explicit_temperature_and_drops_the_default(monkeypatch):
    bodies = _fake_endpoint(monkeypatch)

    explicit = agent_loop._production_llm(_resolved(), params={"temperature": 0.9})
    _send(explicit[0], explicit[1], explicit[3])
    assert bodies[-1]["temperature"] == 0.9

    default = agent_loop._production_llm(_resolved())
    _send(default[0], default[1], default[3])
    assert "temperature" not in bodies[-1]


def test_an_unknown_agent_parameter_is_refused_with_its_field(monkeypatch):
    from mytutoros.platform.errors import PlatformError

    _fake_endpoint(monkeypatch)

    try:
        agent_loop._production_llm(params={"api_key": "sneak"})
    except PlatformError as refused:
        assert refused.code == "validation_error"
        assert refused.details == {"field": "api_key"}
    else:  # pragma: no cover - a refusal is the point
        raise AssertionError("an unknown parameter must be refused")
