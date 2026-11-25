from fastapi.testclient import TestClient

from relay.app import create_app
from relay.canonical import SIGNATURE_HEADER, canonical_body, sign_body
from relay.config import RelaySettings
from relay.providers import FakeProvider

INSTALL = "test-install"
SECRET = "test-secret-0123456789abcdef"
NOW = 1_700_000_000.0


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
