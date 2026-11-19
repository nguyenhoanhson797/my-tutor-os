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
