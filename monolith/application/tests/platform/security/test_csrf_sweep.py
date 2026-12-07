"""Every state-changing /api/v1 route refuses a valid session that carries no CSRF token.

The anonymous sweep proves each route needs a session. This sweep proves each route also
needs the per-session token, so a route that forgets `require_actor` (the dependency that
runs `check_csrf`) fails here instead of silently accepting cross-site writes.
"""

import re
from uuid import uuid4

from fastapi.testclient import TestClient

from mytutoros.platform.app import create_app
from mytutoros.platform.config import PlatformSettings
from mytutoros.platform.registry import PlatformRegistry

ORIGIN = {"Origin": "http://localhost:3000"}
PASSWORD = "a valid long password"

# Public auth writes check the token inside the handler, after the body has been validated,
# so an empty body answers 422 rather than 403. Their CSRF behaviour is covered by the
# identity tests; they are not part of the dependency sweep.
CSRF_CHECKED_IN_HANDLER = {
    ("POST", "/api/v1/auth/signup"),
    ("POST", "/api/v1/auth/login"),
    ("POST", "/api/v1/auth/recovery/request"),
    ("POST", "/api/v1/auth/recovery/confirm"),
    ("POST", "/api/v1/auth/verification/confirm"),
}
MUTATING = {"post", "put", "patch", "delete"}


class RecordingMail:
    def __init__(self):
        self.tokens = {}

    def send(self, address, purpose, token):
        self.tokens[(address, purpose)] = token


def _signed_in_client(app, client, mail):
    """Create, verify and sign in one account. Verification keeps the 403s unambiguous."""
    csrf = client.get("/api/v1/auth/session").json()["csrf_token"]
    email = f"{uuid4().hex}@example.test"
    created = client.post(
        "/api/v1/auth/signup",
        json={"email": email, "password": PASSWORD, "display_name": "Sweep", "age_confirmed": True},
        headers={**ORIGIN, "X-CSRF-Token": csrf},
    )
    assert created.status_code == 201, created.text
    verified = client.post(
        "/api/v1/auth/verification/confirm",
        json={"token": mail.tokens[(email, "verification")]},
        headers={**ORIGIN, "X-CSRF-Token": created.json()["csrf_token"]},
    )
    assert verified.status_code == 200, verified.text
    signed_in = client.post(
        "/api/v1/auth/login",
        json={"email": email, "password": PASSWORD},
        headers={**ORIGIN, "X-CSRF-Token": created.json()["csrf_token"]},
    )
    assert signed_in.status_code == 200, signed_in.text
    return {**ORIGIN, "X-CSRF-Token": signed_in.json()["csrf_token"]}


def test_every_mutating_route_requires_the_csrf_token(pg_factory, tmp_path):
    ledger = tmp_path / "deletion-ledger.jsonl"
    ledger.write_text("", encoding="utf-8")
    mail = RecordingMail()
    app = create_app(
        PlatformSettings(insecure_loopback_cookies=True, deletion_ledger_path=str(ledger)),
        registry=PlatformRegistry(),
        session_factory=pg_factory,
        storage=object(),
        email_adapter=mail,
    )
    offenders, checked = [], 0
    schema_paths = app.openapi()["paths"]
    with TestClient(app, raise_server_exceptions=False) as client:
        headers = _signed_in_client(app, client, mail)
        # Positive control: the same session may write when it presents the token.
        allowed = client.post(
            "/api/v1/workspaces", json={"name": "Sweep", "kind": "organization"}, headers=headers
        )
        assert allowed.status_code == 201, allowed.text

        for template, operations in schema_paths.items():
            if not template.startswith("/api/v1/"):
                continue
            path = re.sub(r"\{[^}]+\}", lambda _: str(uuid4()), template)
            for method in sorted(operations.keys() & MUTATING):
                method = method.upper()
                if (method, template) in CSRF_CHECKED_IN_HANDLER:
                    continue
                checked += 1
                # Same session and origin, token deliberately omitted.
                response = client.request(method, path, json={}, headers=ORIGIN)
                if response.status_code != 403:
                    offenders.append((method, template, response.status_code))

    assert checked >= 50, checked
    assert offenders == [], offenders
