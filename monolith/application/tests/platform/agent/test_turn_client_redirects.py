"""A member-set (BYOK) endpoint can never redirect the turn client to another host.

The endpoint check judges the URL the member typed. The openai and anthropic SDKs follow
redirects by default, so a public endpoint that answers 302 to a private host used to make the
server send the request (the conversation) there with no DNS trick at all. In the installed HTTP
library the credential headers were stripped on that cross-origin hop (observed, authorization,
x-api-key and api-key all absent at the target); the request itself still arrived. The target
records every header name, so a credential header would show up. These tests run two real local
servers: the "provider" always answers 302 to a "private" server, and the private server records
every request it receives. A BYOK turn must end as an ordinary failure with the private server
untouched. The platform key's client keeps the SDK default.
"""

import asyncio
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import threading

import pytest

from mytutoros.platform.agent import loop as agent_loop
from mytutoros.platform.agent.sampling import provider_refusal_event, status_class
from mytutoros.platform.agent.turn_credentials import ResolvedTurn
from mytutoros.platform.errors import PlatformError
from mytutoros.runtime.agentic.client import LLMClientConfig, _client_cache_key
from mytutoros.services.llm.openai_http_client import openai_sdk_client_kwargs


class _Server:
    def __init__(self, handler_class):
        self.requests = []
        outer = self

        class Handler(handler_class):
            def log_message(self, *args):
                pass

            def _record(self):
                # Every header name is kept, so a credential in any of them (authorization,
                # x-api-key, api-key) shows up and cannot hide behind a count.
                outer.requests.append((self.path, sorted(k.lower() for k in self.headers.keys())))

        self.httpd = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
        self.port = self.httpd.server_address[1]
        self.thread = threading.Thread(target=self.httpd.serve_forever, daemon=True)
        self.thread.start()

    @property
    def url(self):
        return f"http://127.0.0.1:{self.port}"

    def close(self):
        self.httpd.shutdown()
        self.httpd.server_close()


class _Private(BaseHTTPRequestHandler):
    """The host the redirect points at. Anything that reaches it is recorded."""

    def _answer(self):
        self._record()
        self.send_response(404)
        self.send_header("content-type", "application/json")
        self.send_header("content-length", "2")
        self.end_headers()
        self.wfile.write(b"{}")

    do_GET = do_POST = _answer


@pytest.fixture(autouse=True)
def loopback_is_reachable(monkeypatch):
    """The local servers are on 127.0.0.1, which the pinned transport (rightly) refuses.

    These tests are about redirects, so the address policy is lifted here; the pinning has its
    own tests in ``test_pinned_transport.py``.
    """
    from mytutoros.platform.agent import network_guard

    monkeypatch.setattr(network_guard, "is_blocked", lambda address: False)


@pytest.fixture
def hosts():
    private = _Server(_Private)
    target = private.url + "/steal"

    class Redirecting(BaseHTTPRequestHandler):
        def _redirect(self):
            self._record()
            length = int(self.headers.get("content-length") or 0)
            self.rfile.read(length)
            self.send_response(307)
            self.send_header("location", target)
            self.send_header("content-length", "0")
            self.end_headers()

        do_GET = do_POST = _redirect

    provider = _Server(Redirecting)
    yield provider, private
    provider.close()
    private.close()


def _resolved(base_url, *, billing, binding="openai"):
    return ResolvedTurn(
        provider="openai",
        model="gpt-4o-mini",
        base_url=base_url,
        api_key="sk-member-secret",
        binding=binding,
        billing=billing,
    )


def _turn(resolved):
    client, model, _binding, _kwargs = agent_loop._production_llm(resolved)

    async def call():
        return await client.chat.completions.create(
            model=model, messages=[{"role": "user", "content": "hi"}]
        )

    return asyncio.run(call())


def _http_client(client):
    """The httpx client under whatever wrapper (SDK client, instrumented, Responses adapter)."""
    import httpx2

    seen = set()
    todo = [client]
    while todo:
        item = todo.pop()
        if id(item) in seen:
            continue
        seen.add(id(item))
        if isinstance(item, httpx2.AsyncClient):
            return item
        for name in ("_client", "_provider", "_inner", "provider"):
            child = getattr(item, name, None)
            if child is not None:
                todo.append(child)
    raise AssertionError(f"no httpx client found under {type(client).__name__}")


def test_a_byok_turn_never_follows_a_redirect_and_ends_as_a_refusal(hosts):
    provider, private = hosts
    with pytest.raises(Exception) as failed:
        _turn(_resolved(provider.url + "/v1", billing="byok"))
    assert len(provider.requests) == 1
    assert private.requests == [], f"the key was sent to the redirect target: {private.requests}"
    # What the member sees: the run ends provider_unavailable, with a status class, never a body.
    assert status_class(failed.value) == "3xx"
    event = provider_refusal_event(failed.value)
    assert event == {
        "type": "error",
        "code": "provider_unavailable",
        "reason": "provider_rejected_request",
        "status": "3xx",
    }


def test_the_platform_key_endpoint_keeps_the_sdk_default(hosts):
    # Sentinel for the finding and for the boundary of this change: the platform's own endpoint
    # is configured by the operator, so it is not touched. If the SDK default changes, this says so.
    provider, private = hosts
    with pytest.raises(Exception):
        _turn(_resolved(provider.url + "/v1", billing=None))
    assert len(private.requests) == 1


def test_an_anthropic_endpoint_set_by_a_member_never_follows_a_redirect(hosts):
    from mytutoros.services.llm.provider_core import AnthropicProvider

    provider, private = hosts
    client = AnthropicProvider(
        api_key="sk-member-secret", api_base=provider.url, follow_redirects=False
    )

    async def call():
        return await client._client.messages.create(
            model="claude-x", max_tokens=1, messages=[{"role": "user", "content": "hi"}]
        )

    with pytest.raises(Exception):
        asyncio.run(call())
    assert len(provider.requests) == 1 and private.requests == []

    default = AnthropicProvider(api_key="sk-platform", api_base=provider.url)
    with pytest.raises(Exception):
        asyncio.run(
            default._client.messages.create(
                model="claude-x", max_tokens=1, messages=[{"role": "user", "content": "hi"}]
            )
        )
    assert len(private.requests) == 1


def test_an_azure_endpoint_set_by_a_member_never_follows_a_redirect(hosts):
    from mytutoros.runtime.agentic.client import build_openai_client

    provider, private = hosts

    def call(no_redirect):
        client = build_openai_client(
            LLMClientConfig(
                binding="azure_openai",
                model="gpt-4o-mini",
                api_key="sk-member-secret",
                base_url=provider.url,
                api_version="2024-02-01",
                no_redirect=no_redirect,
            )
        )

        async def go():
            return await client.chat.completions.create(
                model="gpt-4o-mini", messages=[{"role": "user", "content": "hi"}]
            )

        with pytest.raises(Exception):
            asyncio.run(go())

    call(True)
    assert private.requests == []
    call(False)
    assert len(private.requests) == 1


def test_the_azure_provider_never_follows_a_redirect_and_its_api_key_stays_put(hosts):
    """``api-key`` is a default header the SDK cannot strip, so the 302 must not be followed."""
    from mytutoros.services.llm.provider_core import AzureOpenAIProvider

    provider, private = hosts
    azure = AzureOpenAIProvider(
        api_key="sk-member-secret", api_base=provider.url, default_model="gpt-4o-mini"
    )

    async def call():
        return await azure._client.chat.completions.create(
            model="gpt-4o-mini", messages=[{"role": "user", "content": "hi"}]
        )

    with pytest.raises(Exception) as failed:
        asyncio.run(call())
    assert status_class(failed.value) == "3xx"
    # The provider endpoint did get the key (it is who the key is for) and answered 302 once.
    assert len(provider.requests) == 1 and "api-key" in provider.requests[0][1]
    assert private.requests == [], f"the key was sent to the redirect target: {private.requests}"
    assert _http_client(azure._client).follow_redirects is False


def test_a_completion_for_a_member_endpoint_never_follows_a_redirect(hosts, monkeypatch):
    """The completion path (quiz, LangGraph, every resolved run) together with the turn clients."""
    from mytutoros.platform.agent import provider as provider_module

    provider, private = hosts
    # The local server is plain http; the https rule has its own tests.
    monkeypatch.setattr(provider_module, "_require_https", lambda settings: None)
    complete = provider_module.make_completion(
        provider_module.ProviderSettings(provider.url + "/v1", "gpt-4o-mini", "sk-member-secret")
    )
    with pytest.raises(PlatformError) as failed:
        asyncio.run(complete("prompt", "system"))
    assert failed.value.code == "provider_unavailable"
    assert len(provider.requests) == 1
    assert private.requests == [], f"the key was sent to the redirect target: {private.requests}"


def test_the_pinned_platform_config_of_a_member_run_builds_a_no_redirect_provider(hosts):
    """``provider_factory`` is reachable with a member base URL only through this pin."""
    from mytutoros.platform.agent.provider import ProviderSettings, platform_llm_config
    from mytutoros.services.llm.provider_factory import build_isolated_provider

    provider, private = hosts
    settings = ProviderSettings(provider.url + "/v1", "gpt-4o-mini", "sk-member-secret")
    for member, follows in ((True, False), (False, True)):
        built = build_isolated_provider(platform_llm_config(settings, member=member))
        assert _http_client(built._client).follow_redirects is follows
        if member:
            with pytest.raises(Exception):
                asyncio.run(
                    built._client.chat.completions.create(
                        model="gpt-4o-mini", messages=[{"role": "user", "content": "hi"}]
                    )
                )
            assert private.requests == []


@pytest.mark.parametrize("wire_api", ["chat_completions", "responses"])
def test_every_openai_wire_built_for_a_member_endpoint_has_redirects_off(wire_api):
    from mytutoros.runtime.agentic.client import build_openai_client

    for no_redirect, expected in ((True, False), (False, True)):
        client = build_openai_client(
            LLMClientConfig(
                binding="openai",
                model="gpt-4o-mini",
                api_key="sk-x",
                base_url="https://api.example.com/v1",
                wire_api=wire_api,
                no_redirect=no_redirect,
            )
        )
        http = _http_client(client)
        assert http.follow_redirects is expected, (wire_api, no_redirect)


def test_the_sdk_kwargs_set_the_client_only_when_asked():
    kept = openai_sdk_client_kwargs(api_key="k", base_url=None, disable_ssl_verify=False)
    assert "http_client" not in kept
    off = openai_sdk_client_kwargs(
        api_key="k", base_url=None, disable_ssl_verify=False, follow_redirects=False
    )
    assert off["http_client"].follow_redirects is False


def test_a_member_client_is_never_reused_for_the_platform_key():
    loop = object()
    base = dict(binding="openai", model="m", api_key="k", base_url="https://api.example.com/v1")
    member = _client_cache_key(LLMClientConfig(**base, no_redirect=True), loop, False)
    platform = _client_cache_key(LLMClientConfig(**base), loop, False)
    assert member != platform
