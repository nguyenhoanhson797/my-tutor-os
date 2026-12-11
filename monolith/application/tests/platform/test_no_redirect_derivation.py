"""Item 220: one place derives ``no_redirect`` from the endpoint source.

A member selection resolved outside a conversation pin (co-writer, image description, the
memory consolidator modes) used to reach ``provider_factory`` with no flag at all, so the SDK
default client followed redirects to a host the endpoint check never saw. The derivation now
happens once, in ``resolve_llm_config_for_selection``: an explicit selection marks its config,
and ``provider_factory`` turns the mark into a no-redirect, address-pinned client. No selection
means the catalog/platform default, unchanged.

These tests drive each entry point against a real local server that always answers 307 to a
second local server recording every request it receives: the redirect target must stay
untouched. The loopback address policy is lifted (the servers are on 127.0.0.1, which the
pinned transport rightly refuses); pinning itself has its own tests in
``test_pinned_transport.py``.
"""

import asyncio
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import threading

import pytest


class _Server:
    def __init__(self, handler_class):
        self.requests = []
        outer = self

        class Handler(handler_class):
            def log_message(self, *args):
                pass

            def _record(self):
                outer.requests.append(self.path)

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
    """The redirect target. Anything that reaches it is recorded."""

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


def _resolved(url, *, provider_name="openai", binding="openai"):
    from mytutoros.services.config.provider_runtime import ResolvedLLMConfig

    return ResolvedLLMConfig(
        model="m",
        provider_name=provider_name,
        provider_mode="standard",
        binding=binding,
        api_key="sk-member-secret",
        base_url=url,
        effective_url=url,
    )


@pytest.fixture
def selection_resolver(monkeypatch, hosts):
    """Point selection resolution at the redirecting server, as a member profile would."""
    provider, _private = hosts

    def fake_resolve(*args, **kwargs):
        return _resolved(provider.url)

    monkeypatch.setattr(
        "mytutoros.services.model_selection.runtime.resolve_llm_runtime_config", fake_resolve
    )
    return provider


def test_selection_config_is_marked_and_the_scoped_completion_never_follows(
    selection_resolver, hosts
):
    """The co-writer/session entry (activate_llm_selection) derives the mark once."""
    from mytutoros.services.llm import complete
    from mytutoros.services.llm.exceptions import LLMAPIError
    from mytutoros.services.model_selection.runtime import (
        activate_llm_selection,
        reset_llm_selection,
    )

    provider, private = hosts
    config, token = activate_llm_selection({"profile_id": "p", "model_id": "m"})
    try:
        assert config.no_redirect is True
        with pytest.raises(LLMAPIError, match="307"):
            asyncio.run(complete("hi", system_prompt="sys"))
    finally:
        reset_llm_selection(token)
    assert len(provider.requests) >= 1
    assert private.requests == []


def test_image_description_config_never_follows(selection_resolver, hosts, monkeypatch):
    from mytutoros.services.llm import image_description
    from mytutoros.services.llm.exceptions import LLMAPIError
    from mytutoros.services.llm.factory import complete_with_config

    provider, private = hosts
    monkeypatch.setattr(image_description, "_vision_support", lambda selection, config: True)
    config = image_description.resolve_image_description_config(
        {"profile_id": "p", "model_id": "m"}
    )
    assert config.no_redirect is True
    with pytest.raises(LLMAPIError, match="307"):
        asyncio.run(complete_with_config(config=config, prompt="hi", system_prompt="sys"))
    assert len(provider.requests) >= 1
    assert private.requests == []


def test_consolidator_runtime_call_never_follows(selection_resolver, hosts):
    """The modes' only LLM entry: call_llm under the scoped selection config."""
    from mytutoros.services.memory.consolidator.modes._runtime import call_llm
    from mytutoros.services.model_selection.runtime import (
        activate_llm_selection,
        reset_llm_selection,
    )

    provider, private = hosts
    _config, token = activate_llm_selection({"profile_id": "p", "model_id": "m"})
    try:
        result = asyncio.run(call_llm(system_prompt="s", user_prompt="u"))
    finally:
        reset_llm_selection(token)
    assert result == ""
    assert len(provider.requests) >= 1
    assert private.requests == []


def test_anthropic_factory_build_never_follows_and_pins(hosts):
    """provider_factory threads the mark into the anthropic builder too (pinned by #361)."""
    from mytutoros.services.llm.config import LLMConfig
    from mytutoros.services.llm.provider_factory import build_isolated_provider

    provider, private = hosts
    config = LLMConfig(
        model="m",
        api_key="sk-member-secret",
        base_url=provider.url,
        effective_url=provider.url,
        binding="anthropic",
        provider_name="anthropic",
        no_redirect=True,
    )

    async def call():
        client = build_isolated_provider(config)
        try:
            assert type(client._client._client._transport).__name__ == "PinnedTransport"
            return await client.chat([{"role": "user", "content": "hi"}])
        finally:
            await client.aclose()

    asyncio.run(call())
    assert len(provider.requests) >= 1
    assert private.requests == []


def test_no_selection_keeps_the_platform_default_unmarked(monkeypatch):
    from mytutoros.services.llm.config import LLMConfig
    from mytutoros.services.model_selection.runtime import resolve_llm_config_for_selection

    platform_default = LLMConfig(model="m", api_key="k", base_url="https://api.example.com")
    monkeypatch.setattr("mytutoros.services.llm.config.get_llm_config", lambda: platform_default)
    assert resolve_llm_config_for_selection(None).no_redirect is False
    # An empty selection payload is no selection: the resolver still runs, unmarked.
    monkeypatch.setattr(
        "mytutoros.services.model_selection.runtime.resolve_llm_runtime_config",
        lambda **kwargs: _resolved("https://api.example.com"),
    )
    assert resolve_llm_config_for_selection({}).no_redirect is False


def test_explicit_selection_is_marked_at_the_one_seam(monkeypatch):
    from mytutoros.services.model_selection.runtime import resolve_llm_config_for_selection

    monkeypatch.setattr(
        "mytutoros.services.model_selection.runtime.resolve_llm_runtime_config",
        lambda **kwargs: _resolved("https://api.example.com"),
    )
    config = resolve_llm_config_for_selection({"profile_id": "p", "model_id": "m"})
    assert config.no_redirect is True
