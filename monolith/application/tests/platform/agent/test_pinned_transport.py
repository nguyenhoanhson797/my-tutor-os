"""A member-set endpoint is connected to the address that was checked, never to a second answer.

The endpoint check resolves a hostname once; the HTTP client used to resolve it again to connect,
so a DNS answer that flipped from a public address to a private one in between reached the private
host (rebinding). ``pinned_transport`` resolves once per request, requires every address in the
answer to be public, and connects to that address with the original Host and TLS server name. These
tests use a fake resolver and a fake inner transport, so nothing leaves the process.
"""

import asyncio

import httpx2
from openai import DefaultAsyncHttpxClient
import pytest

from mytutoros.platform.agent import network_guard
from mytutoros.services.llm.pinned_transport import pinned_transport

PUBLIC = "104.18.7.192"
OTHER_PUBLIC = "104.18.7.193"
PRIVATE = "10.1.2.3"
URL = "https://api.example.com/v1/models"


class Dns:
    """A resolver that answers from a script, one answer per lookup, and counts the lookups."""

    def __init__(self, *answers):
        self.answers = list(answers)
        self.lookups = []

    def __call__(self, host, port):
        self.lookups.append((host, port))
        answer = self.answers.pop(0) if len(self.answers) > 1 else self.answers[0]
        if isinstance(answer, Exception):
            raise answer
        return [(2, 1, 6, "", (address, port)) for address in answer]


class Connections:
    """The inner transport: records where each request was really sent."""

    def __init__(self, fail_first=()):
        self.sent = []
        self.fail = set(fail_first)

    async def handle_async_request(self, request):
        self.sent.append(
            (request.url.host, request.headers["host"], request.extensions.get("sni_hostname"))
        )
        if request.url.host in self.fail:
            raise httpx2.ConnectError("connection refused")
        return httpx2.Response(200, json={"data": []}, request=request)

    async def aclose(self):
        pass


def _get(dns, connections, url=URL):
    async def call():
        transport = pinned_transport(DefaultAsyncHttpxClient, resolver=dns, inner=connections)
        async with httpx2.AsyncClient(transport=transport) as client:
            return await client.get(url)

    return asyncio.run(call())


def test_the_connection_goes_to_the_checked_address_with_the_original_name():
    dns, connections = Dns([PUBLIC]), Connections()
    assert _get(dns, connections).status_code == 200
    assert connections.sent == [(PUBLIC, "api.example.com", "api.example.com")]
    assert dns.lookups == [("api.example.com", 443)]


def test_a_second_dns_answer_that_is_private_never_gets_a_connection():
    # The check saw a public address; the next lookup says private. The old client would connect
    # to the second answer. Now each request is resolved once and judged on that answer.
    dns, connections = Dns([PUBLIC], [PRIVATE]), Connections()
    _get(dns, connections)
    with pytest.raises(httpx2.ConnectError):
        _get(dns, connections)
    assert [host for host, *_ in connections.sent] == [PUBLIC], connections.sent
    assert len(dns.lookups) == 2


def test_one_private_address_among_public_ones_refuses_the_whole_request():
    connections = Connections()
    with pytest.raises(httpx2.ConnectError):
        _get(Dns([PUBLIC, PRIVATE]), connections)
    assert connections.sent == []


@pytest.mark.parametrize("address", ["127.0.0.1", "169.254.169.254", "::1", "::ffff:10.0.0.1"])
def test_a_blocked_address_is_refused_literal_or_resolved(address):
    literal = f"[{address}]" if ":" in address else address
    for dns, url in (
        (Dns([address]), URL),
        (Dns(AssertionError("a literal is never looked up")), f"https://{literal}/v1/models"),
    ):
        connections = Connections()
        with pytest.raises(httpx2.ConnectError):
            _get(dns, connections, url)
        assert connections.sent == []


def test_an_unresolvable_name_is_a_connection_failure_not_a_pass_through():
    connections = Connections()
    with pytest.raises(httpx2.ConnectError):
        _get(Dns(OSError("no such host")), connections)
    assert connections.sent == []


def test_the_next_checked_address_is_tried_when_the_first_does_not_connect():
    connections = Connections(fail_first={PUBLIC})
    assert _get(Dns([PUBLIC, OTHER_PUBLIC]), connections).status_code == 200
    assert [host for host, *_ in connections.sent] == [PUBLIC, OTHER_PUBLIC]


def test_the_member_clients_are_built_on_the_pinned_transport():
    from mytutoros.services.llm.openai_http_client import openai_sdk_client_kwargs
    from mytutoros.services.llm.provider_core import AnthropicProvider

    pinned = openai_sdk_client_kwargs(
        api_key="k", base_url=None, disable_ssl_verify=False, follow_redirects=False
    )["http_client"]
    assert type(pinned._transport).__name__ == "PinnedTransport"
    anthropic = AnthropicProvider(
        api_key="k", api_base="https://api.example.com", follow_redirects=False
    )
    assert type(anthropic._client._client._transport).__name__ == "PinnedTransport"
    platform = openai_sdk_client_kwargs(api_key="k", base_url=None, disable_ssl_verify=False)
    assert "http_client" not in platform


def test_a_custom_blocked_policy_replaces_the_public_only_judgement():
    # A caller-configured self-hosted server (LightRAG) keeps its surface's posture: a LAN
    # address is legitimate, a metadata address is not. The pinning mechanics are unchanged:
    # one judged resolution, Host and SNI preserved.
    from mytutoros.services.mcp.network import is_disallowed_address

    def get(dns, connections):
        async def call():
            transport = pinned_transport(
                DefaultAsyncHttpxClient,
                resolver=dns,
                inner=connections,
                blocked=is_disallowed_address,
            )
            async with httpx2.AsyncClient(transport=transport) as client:
                return await client.get(URL)

        return asyncio.run(call())

    lan = Connections()
    assert get(Dns(["192.168.1.20"]), lan).status_code == 200
    assert lan.sent == [("192.168.1.20", "api.example.com", "api.example.com")]

    refused = Connections()
    with pytest.raises(httpx2.ConnectError):
        get(Dns(["169.254.169.254"]), refused)
    assert refused.sent == []


def test_the_address_policy_is_the_one_the_endpoint_check_uses():
    assert network_guard.is_blocked(network_guard.addresses_from(["10.0.0.1"])[0])
    assert not network_guard.is_blocked(network_guard.addresses_from([PUBLIC])[0])


class _ChatConnections(Connections):
    """A fake inner transport answering one chat completion, recording every dial."""

    async def handle_async_request(self, request):
        self.sent.append(
            (request.url.host, request.headers["host"], request.extensions.get("sni_hostname"))
        )
        return httpx2.Response(
            200,
            json={
                "id": "chatcmpl-test",
                "object": "chat.completion",
                "model": "m",
                "choices": [
                    {
                        "index": 0,
                        "message": {"role": "assistant", "content": "ok"},
                        "finish_reason": "stop",
                    }
                ],
                "usage": {"prompt_tokens": 1, "completion_tokens": 1, "total_tokens": 2},
            },
            request=request,
        )


def _member_settings():
    from mytutoros.platform.agent.provider import ProviderSettings

    return ProviderSettings(base_url="https://api.example.com/v1", model="m", api_key="test-key")


def test_make_completion_never_dials_a_rebound_private_address(monkeypatch):
    """Through make_completion: a second DNS answer that flips private is never dialed.

    This is the completion/probe layer (gateway legacy turn, quiz/LangGraph auxiliary
    completion), which serves member-resolved turns outside the tool loop builders.
    """
    from mytutoros.platform.agent.provider import make_completion
    from mytutoros.platform.errors import PlatformError

    dns, connections = Dns([PUBLIC], [PRIVATE]), _ChatConnections()

    def factory(client_class, **kwargs):
        return pinned_transport(client_class, resolver=dns, inner=connections)

    monkeypatch.setattr("mytutoros.services.llm.pinned_transport.pinned_transport", factory)
    complete = make_completion(_member_settings(), member=True)
    assert asyncio.run(complete("hi", "sys")) == "ok"
    with pytest.raises(PlatformError):
        asyncio.run(complete("hi", "sys"))
    assert [host for host, *_ in connections.sent] == [PUBLIC], connections.sent


def test_completion_and_probe_clients_are_pinned_only_for_member_settings(monkeypatch):
    """Member completion/probe builds pin; platform (environment) builds never do."""
    from mytutoros.platform.agent.provider import build_provider, make_probe

    calls = []

    def factory(client_class, **kwargs):
        calls.append(client_class)
        return pinned_transport(client_class, resolver=Dns([PUBLIC]), inner=_ChatConnections())

    monkeypatch.setattr("mytutoros.services.llm.pinned_transport.pinned_transport", factory)
    member_provider = build_provider(_member_settings(), member=True)
    asyncio.run(member_provider.aclose())
    platform_provider = build_provider(_member_settings())
    asyncio.run(platform_provider.aclose())
    make_probe(_member_settings(), member=True)
    make_probe(_member_settings())
    # Exactly the two member constructions pinned; both platform builds untouched.
    assert len(calls) == 2


class SyncConnections:
    """The sync inner transport: records where each request was really sent."""

    def __init__(self):
        self.sent = []

    def handle_request(self, request):
        import httpx

        self.sent.append(
            (request.url.host, request.headers["host"], request.extensions.get("sni_hostname"))
        )
        return httpx.Response(200, json={"data": []}, request=request)

    def close(self):
        pass


def _sync_get(dns, connections, url=URL):
    import httpx

    from mytutoros.services.llm.pinned_transport import pinned_sync_transport

    transport = pinned_sync_transport(httpx.Client, resolver=dns, inner=connections)
    with httpx.Client(transport=transport) as client:
        return client.get(url)


def test_sync_connection_goes_to_the_checked_address_with_the_original_name():
    dns, connections = Dns([PUBLIC]), SyncConnections()
    assert _sync_get(dns, connections).status_code == 200
    assert connections.sent == [(PUBLIC, "api.example.com", "api.example.com")]
    assert dns.lookups == [("api.example.com", 443)]


def test_sync_second_dns_answer_that_is_private_never_gets_a_connection():
    dns, connections = Dns([PUBLIC], [PRIVATE]), SyncConnections()
    _sync_get(dns, connections)
    import httpx

    with pytest.raises(httpx.ConnectError):
        _sync_get(dns, connections)
    assert [host for host, *_ in connections.sent] == [PUBLIC], connections.sent
    assert len(dns.lookups) == 2


def test_settings_probe_never_dials_a_rebound_private_address():
    """Through settings_router._probe: the test-connection connect is pinned too (item 235)."""
    from types import SimpleNamespace

    from mytutoros.platform.agent.settings_router import _probe

    dns, connections = Dns([PUBLIC], [PRIVATE]), SyncConnections()
    resolved = SimpleNamespace(provider="openai", api_key="sk-member-secret")
    first = _probe(resolved, "https://api.example.com", resolver=dns, inner=connections)
    assert first["ok"] is True
    assert connections.sent == [(PUBLIC, "api.example.com", "api.example.com")]
    second = _probe(resolved, "https://api.example.com", resolver=dns, inner=connections)
    assert second == {"ok": False, "code": "provider_unavailable", "reason": "request_failed"}
    assert [host for host, *_ in connections.sent] == [PUBLIC], connections.sent
