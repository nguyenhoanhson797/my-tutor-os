from fastapi.testclient import TestClient

from relay.app import create_app
from relay.canonical import SIGNATURE_HEADER, canonical_body, sign_body
from relay.config import RelaySettings
from relay.providers import FakeProvider

INSTALL = "test-install"
SECRET = "test-secret-0123456789abcdef"
NOW = 1_700_000_000.0

REGISTRY_KEY = "relay-registry-test-key-0123456789"
REGISTERED_INSTALL = "install-registered-0001"
REGISTERED_SECRET = "registered-secret-0123456789abcdef"


class MutableClock:
    def __init__(self, value: float = NOW):
        self.value = value

    def __call__(self) -> float:
        return self.value

    def advance(self, seconds: float) -> None:
        self.value += seconds


def make_settings(**overrides) -> RelaySettings:
    values = {
        "installs": {INSTALL: SECRET},
        "provider": "fake",
        "log_salt": "test-log-salt",
    }
    values.update(overrides)
    return RelaySettings(**values)


def make_payload(**overrides) -> dict:
    payload = {
        "install_id": INSTALL,
        "template": "verification",
        "to": "learner@example.test",
        "token": "opaque-token-value",
        "nonce": "nonce-1",
        "issued_at": int(NOW),
    }
    payload.update(overrides)
    return payload


def post(
    client: TestClient,
    payload: dict,
    *,
    secret: str = SECRET,
    signed: bool = True,
    headers: dict | None = None,
):
    body = canonical_body(payload)
    request_headers = {"Content-Type": "application/json"}
    if signed:
        request_headers[SIGNATURE_HEADER] = sign_body(body, secret)
    if headers:
        request_headers.update(headers)
    return client.post("/v1/messages", content=body, headers=request_headers)


def build_app(**overrides):
    provider = overrides.pop("provider", FakeProvider())
    clock = overrides.pop("clock", MutableClock())
    app = create_app(make_settings(**overrides), provider=provider, clock=clock)
    return app, provider, clock


def registration_settings(state_file, **overrides) -> RelaySettings:
    values = {
        "state_path": str(state_file),
        "registry_key": REGISTRY_KEY,
    }
    values.update(overrides)
    return make_settings(**values)


def build_registry_app(state_file, **overrides):
    """An app with first-run registration enabled and a throwaway state file."""
    provider = overrides.pop("provider", FakeProvider())
    clock = overrides.pop("clock", MutableClock())
    app = create_app(
        registration_settings(state_file, **overrides),
        provider=provider,
        clock=clock,
    )
    return app, provider, clock


def register(
    client: TestClient, install_id: str, secret: str, headers: dict | None = None
):
    return client.post(
        "/v1/installs/register",
        json={"install_id": install_id, "install_secret": secret},
        headers=headers,
    )


def forwarded_for(ip: str) -> dict:
    """Only the trusted-proxy setting reads this; it takes the last entry."""
    return {"X-Forwarded-For": "203.0.113.250, " + ip}
