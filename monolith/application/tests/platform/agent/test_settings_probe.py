"""The test-connection transport, without a database or a network.

Two properties matter beyond "it returns ok": the client must ignore proxy environment variables
(an HTTP(S)_PROXY would connect somewhere other than the address the SSRF guard approved), and no
provider body may reach the caller - a provider error body can echo the key.
"""

from types import SimpleNamespace

import httpx
import pytest

from mytutoros.platform.agent.settings_router import _probe

SENTINEL = "sk-live-4d9a1c7e55f2b8a6"


def _fake_client(
    monkeypatch, status_code=200, body=b'{"error": "echo ' + SENTINEL.encode() + b'"}'
):
    captured = {}

    class Reply:
        def __init__(self):
            self.status_code = status_code
            self.text = body.decode()

    class Client:
        def __init__(self, **kwargs):
            captured.update(kwargs)

        def __enter__(self):
            return self

        def __exit__(self, *args):
            return False

        def get(self, url, headers=None):
            captured["url"] = url
            captured["headers"] = headers or {}
            return Reply()

    monkeypatch.setattr(httpx, "Client", Client)
    return captured


def _resolved(provider="openai", key=SENTINEL):
    return SimpleNamespace(provider=provider, api_key=key)


def test_the_probe_ignores_proxy_environment_and_redirects(monkeypatch):
    captured = _fake_client(monkeypatch)
    result = _probe(_resolved(), "https://api.example.test/v1")
    assert result == {"ok": True, "latency_ms": result["latency_ms"]}
    assert captured["trust_env"] is False
    assert captured["follow_redirects"] is False
    assert captured["url"] == "https://api.example.test/v1/models"
    assert captured["headers"]["authorization"] == f"Bearer {SENTINEL}"


def test_a_rejected_key_is_reported_without_the_provider_body(monkeypatch):
    _fake_client(monkeypatch, status_code=401)
    result = _probe(_resolved(), "https://api.example.test/v1")
    assert result == {
        "ok": False,
        "code": "provider_unavailable",
        "reason": "invalid_key",
    }
    assert SENTINEL not in str(result)


def test_anthropic_uses_its_own_auth_header(monkeypatch):
    captured = _fake_client(monkeypatch)
    _probe(_resolved(provider="anthropic"), "https://api.example.test/v1")
    assert captured["headers"]["x-api-key"] == SENTINEL
    assert "authorization" not in captured["headers"]
