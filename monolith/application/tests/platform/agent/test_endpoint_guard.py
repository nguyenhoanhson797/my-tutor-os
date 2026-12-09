"""What a member can learn from a refused Add-provider endpoint, and what a redirect may do.

Two promises. First, the refusal a member sees is one sentence: whether a hostname resolves into a
blocked range, does not resolve, or answers with too many addresses is the same reply, so a member
cannot use the form to map the server's network. The specific reason goes to the server log, with
the host and nothing else from the URL. Second, a provider endpoint that was judged safe cannot
send a request to another host by answering with a redirect.

The offline tests run anywhere. ``test_pg_*`` posts to the real route and needs PostgreSQL
(``PLATFORM_TEST_DATABASE_URL``); the gate's PostgreSQL step runs it.
"""

import asyncio
import json
import logging
import socket

import httpx
import pytest

from mytutoros.platform.agent import network_guard
from mytutoros.platform.agent.provider import ProviderSettings, make_completion, make_probe
from mytutoros.platform.errors import PlatformError

PUBLIC = "104.18.7.192"
LEAKS = ("private", "unresolv", "too_many", "metadata", "address", "resolve", "dns")


def _resolver(*addresses):
    return lambda host: [(2, 1, 6, "", (address, 0)) for address in addresses]


def _gone(host):
    raise socket.gaierror("no such host")


# (url, resolver) for each way the network can refuse a syntactically fine https URL.
NETWORK_REFUSALS = {
    "private literal": ("https://10.0.0.1/v1", None),
    "private under a public name": ("https://api.example.com/v1", _resolver("127.0.0.1")),
    "mapped private": ("https://api.example.com/v1", _resolver("::ffff:10.0.0.1")),
    "does not resolve": ("https://api.example.com/v1", _gone),
    "too many answers": ("https://api.example.com/v1", _resolver(*[PUBLIC] * 40)),
    "metadata host": ("https://metadata.google.internal/v1", _resolver(PUBLIC)),
}


@pytest.mark.parametrize("case", NETWORK_REFUSALS)
def test_every_network_refusal_is_the_same_reply(case):
    url, resolver = NETWORK_REFUSALS[case]
    with pytest.raises(PlatformError) as refused:
        network_guard.validate_base_url(url, resolver=resolver)
    error = refused.value
    assert error.code == "validation_error"
    assert error.details == {"fields": {"base_url": "invalid"}, "reason": "not_allowed"}
    shown = json.dumps([error.message, error.details]).lower()
    assert not [word for word in LEAKS if word in shown]


def test_a_mistake_in_the_text_still_says_what_to_fix():
    # These depend only on what the member typed, so the form may name them.
    for url, reason in (
        ("http://api.example.com/v1", "https_only"),
        ("https://api.example.com/v1?x=1", "query_or_fragment"),
        ("https://user:pw@api.example.com/v1", "credentials"),
    ):
        with pytest.raises(PlatformError) as refused:
            network_guard.validate_base_url(url, resolver=_resolver(PUBLIC))
        assert refused.value.details["reason"] == reason


def test_the_specific_reason_is_logged_with_the_host_only(caplog):
    with caplog.at_level(logging.WARNING, logger=network_guard.logger.name):
        with pytest.raises(PlatformError):
            network_guard.validate_base_url(
                "https://api.example.com/v1", resolver=_resolver("10.1.2.3")
            )
        with pytest.raises(PlatformError):
            network_guard.validate_base_url(
                "https://user:hunter2@api.example.com/v1?key=sk-abc", resolver=_resolver(PUBLIC)
            )
    text = caplog.text
    assert "reason=private_address" in text and "api.example.com" in text
    assert "reason=credentials" in text
    assert "hunter2" not in text and "sk-abc" not in text and "/v1" not in text


def test_the_pre_connection_check_is_one_reply_too(caplog):
    for case in NETWORK_REFUSALS:
        url, resolver = NETWORK_REFUSALS[case]
        with pytest.raises(PlatformError) as refused:
            network_guard.require_safe_endpoint(url, resolver=resolver)
        assert refused.value.details == {"reason": "unsafe_endpoint"}


# --- redirects ----------------------------------------------------------------------------

SETTINGS = ProviderSettings("https://api.example.com/v1", "model-1", "sk-test-key")


def _redirecting(location, seen):
    def handler(request):
        seen.append(str(request.url))
        if len(seen) == 1:
            return httpx.Response(302, headers={"location": location})
        return httpx.Response(200, json={"data": [{"id": "model-1"}]})

    return httpx.MockTransport(handler)


@pytest.mark.parametrize(
    "location",
    [
        "https://169.254.169.254/latest/meta-data",
        "https://other.example.net/v1/models",
        "http://api.example.com/v1/models",
        "https://api.example.com/v1/models/",
    ],
)
def test_the_probe_never_follows_a_redirect(location):
    seen = []
    result = asyncio.run(make_probe(SETTINGS, transport=_redirecting(location, seen))())
    assert result is False
    assert len(seen) == 1, f"a second request went to {seen[1:]}"


@pytest.mark.parametrize(
    "location", ["https://169.254.169.254/steal", "https://api.example.com/v1/chat/completions/"]
)
def test_a_completion_never_follows_a_redirect(location):
    seen = []

    def handler(request):
        seen.append(str(request.url))
        return httpx.Response(307, headers={"location": location})

    complete = make_completion(SETTINGS, transport=httpx.MockTransport(handler))
    with pytest.raises(PlatformError):
        asyncio.run(complete("prompt", "system"))
    assert seen == [seen[0]], f"a redirect was followed to {seen[1:]}"


def test_the_platform_client_keeps_the_sdk_limits_and_a_request_carries_the_timeout():
    from openai import DefaultAsyncHttpxClient

    from mytutoros.platform.agent import provider as provider_module

    provider = provider_module.build_provider(SETTINGS, timeout=7.5)
    try:
        client = provider._client._client
        assert isinstance(client, DefaultAsyncHttpxClient)
        assert client.follow_redirects is False
        reference = DefaultAsyncHttpxClient()
        assert client.timeout == reference.timeout
        pool, expected = client._transport._pool, reference._transport._pool
        assert pool._max_connections == expected._max_connections == 1000
        assert pool._max_keepalive_connections == expected._max_keepalive_connections == 100
        asyncio.run(reference.aclose())
    finally:
        asyncio.run(provider.aclose())
    seen = []

    def handler(request):
        seen.append(request.extensions["timeout"])
        return httpx.Response(200, json={"data": []})

    # The SDK passes its timeout on every request, so a client-level default never decides it.
    complete = make_completion(SETTINGS, transport=httpx.MockTransport(handler), timeout=7.5)
    with pytest.raises(PlatformError):
        asyncio.run(complete("prompt", "system"))
    assert seen and seen[0]["read"] == 7.5


def test_the_platform_client_is_built_without_redirect_following():
    from mytutoros.platform.agent import provider as provider_module

    provider = provider_module.build_provider(SETTINGS)
    try:
        assert provider._client._client.follow_redirects is False
    finally:
        asyncio.run(provider.aclose())


# --- the route (PostgreSQL) ---------------------------------------------------------------


def test_pg_the_add_provider_route_answers_one_422_for_every_network_refusal(
    pg_factory, tmp_path, monkeypatch
):
    from tests.platform.agent.test_provider_profiles_http import _seed

    monkeypatch.delenv("PLATFORM_LLM_API_KEY", raising=False)
    client, _email, headers = _seed(pg_factory, tmp_path)
    bodies = []
    for case in NETWORK_REFUSALS:
        url, resolver = NETWORK_REFUSALS[case]
        monkeypatch.setattr(
            network_guard.socket,
            "getaddrinfo",
            lambda host, port, *a, _r=resolver, **k: (_r or _resolver(PUBLIC))(host),
        )
        response = client.post(
            "/api/v1/agent/providers", json={"name": "Probe", "base_url": url}, headers=headers
        )
        assert response.status_code == 422, (case, response.text)
        body = response.json()
        body.pop("request_id", None)
        bodies.append(body)
        assert not [word for word in LEAKS if word in response.text.lower().replace("address", "")]
    assert all(body == bodies[0] for body in bodies), bodies
    assert bodies[0]["details"]["reason"] == "not_allowed"
