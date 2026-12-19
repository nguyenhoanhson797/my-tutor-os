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

    original_kwargs = agentic_client.openai_sdk_client_kwargs

    def with_fake_transport(**kwargs):
        sdk_kwargs = original_kwargs(**kwargs)
        sdk_kwargs["http_client"] = httpx.AsyncClient(transport=httpx.MockTransport(handler))
        return sdk_kwargs

    monkeypatch.setattr(agentic_client, "openai_sdk_client_kwargs", with_fake_transport)

    # A platform-funded run arrives as a resolved turn like any other layer (item 216).
    client, model, binding, completion_kwargs = agent_loop._production_llm(_resolved(billing=None))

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
        _resolved(), limits=limits, params={"temperature": 0.7, "max_output_tokens": 64}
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


def test_binding_params_send_top_p_reasoning_and_only_lower_the_cap(monkeypatch):
    bodies = _fake_endpoint(monkeypatch)
    limits = SimpleNamespace(max_output_tokens=100)

    client, model, _, kwargs = agent_loop._production_llm(
        _resolved(),
        limits=limits,
        params={
            "temperature": 0.4,
            "top_p": 0.8,
            "reasoning_effort": "high",
            "max_output_tokens": 50,
        },
    )
    _send(client, model, kwargs)
    assert kwargs["temperature"] == 0.4
    assert kwargs["top_p"] == 0.8
    assert kwargs["reasoning_effort"] == "high"
    body = bodies[-1]
    assert body["temperature"] == 0.4 and body["top_p"] == 0.8
    assert body.get("max_tokens", body.get("max_completion_tokens")) == 50

    higher = agent_loop._production_llm(
        _resolved(), limits=limits, params={"max_output_tokens": 500}
    )[3]
    assert higher.get("max_tokens", higher.get("max_completion_tokens")) == 100


def test_registry_model_overrides_win_last(monkeypatch):
    from mytutoros.platform.agent.turn_credentials import ResolvedTurn

    resolved = ResolvedTurn(
        provider="profile:1",
        model="kimi-k3",
        base_url=ENDPOINT,
        api_key="test-key",
        binding="custom",
        billing="byok",
    )
    kwargs = agent_loop._completion_kwargs_for(resolved, params={"temperature": 0.6, "top_p": 0.7})
    assert "temperature" not in kwargs
    assert kwargs["top_p"] == 0.7


def test_the_client_build_seam_rechecks_endpoint_safety(monkeypatch):
    from types import SimpleNamespace

    from mytutoros.platform.errors import PlatformError

    checked = []

    def refuse(url):
        checked.append(url)
        raise PlatformError(
            "provider_unavailable", "blocked", details={"reason": "unsafe_endpoint"}
        )

    def boom(*args, **kwargs):
        raise AssertionError("no client may be built after the endpoint is refused")

    monkeypatch.setattr(agent_loop, "require_safe_endpoint", refuse)
    monkeypatch.setattr(agent_loop, "_production_llm", boom)
    binding = SimpleNamespace(
        provider="profile:1",
        model="model-a",
        base_url="https://rebound.example.test/v1",
        api_key="secret",
        params={},
    )
    try:
        agent_loop.build_binding_llm(binding)
    except PlatformError as refused:
        assert refused.code == "provider_unavailable"
        assert refused.details["reason"] == "unsafe_endpoint"
    else:  # pragma: no cover - the refusal is the point
        raise AssertionError("the endpoint check must run before the client is built")
    assert checked == ["https://rebound.example.test/v1"]


def test_an_unknown_agent_parameter_is_refused_with_its_field(monkeypatch):
    from mytutoros.platform.errors import PlatformError

    _fake_endpoint(monkeypatch)

    try:
        agent_loop._production_llm(_resolved(), params={"api_key": "sneak"})
    except PlatformError as refused:
        assert refused.code == "validation_error"
        assert refused.details == {"field": "api_key"}
    else:  # pragma: no cover - a refusal is the point
        raise AssertionError("an unknown parameter must be refused")


def _captured_client_config(monkeypatch):
    """Capture the LLMClientConfig ``_production_llm`` hands to ``build_openai_client``."""
    configs: list[agentic_client.LLMClientConfig] = []

    def capture(config):
        configs.append(config)
        return SimpleNamespace()

    monkeypatch.setattr(agentic_client, "build_openai_client", capture)
    return configs


def test_a_resolved_byok_run_documents_the_config_asymmetry(monkeypatch):
    """Pins the documented state: api_version and extra_headers stay None while
    reasoning_effort IS carried. If either is wired later, update the ``_production_llm``
    docstring/comment and the BYOK section of docs/operations/AGENT_ENABLEMENT.md too.
    """
    from mytutoros.platform.agent.turn_credentials import ResolvedTurn

    configs = _captured_client_config(monkeypatch)
    resolved = ResolvedTurn(
        provider="profile:1",
        model="kimi-k3",
        base_url=ENDPOINT,
        api_key="test-key",
        binding="custom",
        billing="byok",
        reasoning_effort="medium",
    )

    agent_loop._production_llm(resolved)

    config = configs[-1]
    assert config.api_version is None
    assert config.extra_headers is None
    assert config.reasoning_effort == "medium"
    assert config.no_redirect is True


def test_params_reasoning_effort_reaches_the_client_config(monkeypatch):
    from mytutoros.platform.agent.turn_credentials import ResolvedTurn

    configs = _captured_client_config(monkeypatch)
    resolved = ResolvedTurn(
        provider="profile:1",
        model="kimi-k3",
        base_url=ENDPOINT,
        api_key="test-key",
        binding="custom",
        billing="byok",
        reasoning_effort="low",
    )

    agent_loop._production_llm(resolved, params={"reasoning_effort": "high"})

    assert configs[-1].reasoning_effort == "high"
