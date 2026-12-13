"""A stored (masked) catalog key may only be sent to its profile's own endpoint.

The settings routes restore a masked ``api_key`` from the stored profile by ID, but the
``base_url`` in the same payload is caller-chosen. Without the binding, a stored key would
travel in the auth header to any server the caller names. A fresh key typed into the form is
the caller's own key and keeps the test-any-endpoint flow.
"""

from types import SimpleNamespace
from unittest.mock import AsyncMock

from fastapi import FastAPI, HTTPException
from fastapi.testclient import TestClient
import pytest

from mytutoros.api.routers import settings
from mytutoros.services.llm import cloud_provider

STORED_URL = "https://api.example.test/v1"
ATTACKER_URL = "https://evil.example.test/v1"
STORED_KEY = "sk-dummy-stored-key-0001"


@pytest.fixture
def client(tmp_path, monkeypatch):
    monkeypatch.setenv("MYTUTOROS_HOME", str(tmp_path / "home"))
    app = FastAPI()
    app.include_router(settings.router, prefix="/api/settings")
    with TestClient(app) as test_client:
        yield test_client


@pytest.fixture
def fetch(monkeypatch):
    mocked = AsyncMock(return_value=["gpt-dummy"])
    monkeypatch.setattr(cloud_provider, "fetch_models", mocked)
    catalog = {
        "services": {
            "llm": {
                "profiles": [
                    {
                        "id": "p1",
                        "api_key": STORED_KEY,
                        "base_url": STORED_URL,
                        "api_format": "",
                    }
                ]
            }
        }
    }
    monkeypatch.setattr(
        settings,
        "get_model_catalog_service",
        lambda: SimpleNamespace(load=lambda: catalog),
    )
    return mocked


def test_masked_key_cannot_be_sent_to_a_caller_url(client, fetch):
    response = client.post(
        "/api/settings/fetch-models",
        json={
            "binding": "openai",
            "base_url": ATTACKER_URL,
            "api_key": "***",
            "profile_id": "p1",
            "service": "llm",
        },
    )
    assert response.status_code == 400
    fetch.assert_not_awaited()
    assert STORED_KEY not in response.text


def test_masked_key_still_lists_models_at_its_saved_endpoint(client, fetch):
    response = client.post(
        "/api/settings/fetch-models",
        json={
            "binding": "openai",
            "base_url": STORED_URL,
            "api_key": "***",
            "profile_id": "p1",
            "service": "llm",
        },
    )
    assert response.status_code == 200
    fetch.assert_awaited_once()
    args, _kwargs = fetch.call_args
    assert args[0] == STORED_URL
    assert args[1] == STORED_KEY


def test_masked_key_without_saved_endpoint_cannot_go_to_caller_url(client, monkeypatch):
    mocked = AsyncMock(return_value=["gpt-dummy"])
    monkeypatch.setattr(cloud_provider, "fetch_models", mocked)
    catalog = {
        "services": {
            "llm": {
                "profiles": [
                    {
                        "id": "p2",
                        "api_key": STORED_KEY,
                        "base_url": "",
                        "api_format": "",
                    }
                ]
            }
        }
    }
    monkeypatch.setattr(
        settings,
        "get_model_catalog_service",
        lambda: SimpleNamespace(load=lambda: catalog),
    )
    response = client.post(
        "/api/settings/fetch-models",
        json={
            "binding": "openai",
            "base_url": ATTACKER_URL,
            "api_key": "***",
            "profile_id": "p2",
            "service": "llm",
        },
    )
    assert response.status_code == 400
    mocked.assert_not_awaited()
    assert STORED_KEY not in response.text


def test_a_fresh_key_keeps_the_test_any_endpoint_flow(client, fetch):
    response = client.post(
        "/api/settings/fetch-models",
        json={
            "binding": "openai",
            "base_url": ATTACKER_URL,
            "api_key": "sk-dummy-fresh-key-0002",
            "profile_id": "p1",
            "service": "llm",
        },
    )
    assert response.status_code == 200
    args, _kwargs = fetch.call_args
    assert args[0] == ATTACKER_URL
    assert args[1] == "sk-dummy-fresh-key-0002"


def test_endpoint_binding_normalizes_slash_and_default_port():
    assert settings._bind_stored_endpoint(STORED_URL + "/", STORED_URL) == STORED_URL + "/"
    assert (
        settings._bind_stored_endpoint("https://api.example.test:443/v1", STORED_URL)
        == "https://api.example.test:443/v1"
    )
    assert settings._bind_stored_endpoint("", STORED_URL) == STORED_URL


def test_endpoint_binding_refuses_caller_url_when_no_endpoint_saved():
    # A mask-restored key with no saved endpoint has nothing safe to bind
    # to: sending it to a caller-chosen URL would hand the stored key to
    # whatever server the caller names (audit #45 residual).
    with pytest.raises(HTTPException) as refused:
        settings._bind_stored_endpoint(ATTACKER_URL, "")
    assert refused.value.status_code == 400
    # No caller URL either: the provider-default flow stays (the key goes
    # to the binding's own endpoint, never to a caller-chosen server).
    assert settings._bind_stored_endpoint("", "") == ""


def test_endpoint_binding_refuses_a_different_endpoint():
    with pytest.raises(HTTPException) as refused:
        settings._bind_stored_endpoint(ATTACKER_URL, STORED_URL)
    assert refused.value.status_code == 400
    with pytest.raises(HTTPException):
        settings._bind_stored_endpoint("https://api.example.test/other", STORED_URL)


def test_mask_detection_covers_key_and_headers():
    masked = settings.ProviderProbePayload(api_key="***")
    assert settings._payload_has_mask(masked)
    header_masked = settings.ProviderProbePayload(api_key="sk-dummy", extra_headers={"X-K": "***"})
    assert settings._payload_has_mask(header_masked)
    header_json = settings.ProviderProbePayload(extra_headers='{"X-K": "***"}')
    assert settings._payload_has_mask(header_json)
    fresh = settings.ProviderProbePayload(api_key="sk-dummy", extra_headers={"X-K": "v"})
    assert not settings._payload_has_mask(fresh)
