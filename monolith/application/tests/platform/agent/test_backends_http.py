"""HTTP contract for ``GET /api/v1/agent/backends`` (0.0.8 slice 1).

Runs against a real PostgreSQL schema, like the other platform agent routes.
The probe itself is scripted here: this file proves the route, its default-off
flag and its auth, and never spawns a CLI or sends a prompt.
"""

from uuid import uuid4

from fastapi.testclient import TestClient
from sqlalchemy import update

from mytutoros.platform.agent import backends_router
from mytutoros.platform.app import create_app
from mytutoros.platform.config import PlatformSettings
from mytutoros.platform.identity.models import User
from mytutoros.services.subagent.backend_probe import BackendHealth

PASSWORD = "Strong-password-482!"
ORIGIN = {"Origin": "http://localhost:3000"}


class _NoMail:
    def send(self, address, purpose, token):
        pass


def _csrf(client):
    response = client.get("/api/v1/auth/session")
    body = response.json()
    assert "csrf_token" in body, (response.status_code, response.text)
    return body["csrf_token"]


def _client(pg_factory, tmp_path, *, enabled: bool):
    ledger = tmp_path / f"ledger-{uuid4().hex}.jsonl"
    ledger.write_text("", encoding="utf-8")
    app = create_app(
        PlatformSettings(
            insecure_loopback_cookies=True,
            deletion_ledger_path=str(ledger),
            agent_backends_enabled=enabled,
        ),
        session_factory=pg_factory,
        email_adapter=_NoMail(),
    )
    return TestClient(app)


def _seed(pg_factory, tmp_path, *, enabled: bool):
    client = _client(pg_factory, tmp_path, enabled=enabled)
    email = f"backends-{uuid4()}@test.invalid"
    created = client.post(
        "/api/v1/auth/signup",
        json={
            "email": email,
            "password": PASSWORD,
            "display_name": "Backends",
            "age_confirmed": True,
        },
        headers={**ORIGIN, "X-CSRF-Token": _csrf(client)},
    )
    assert created.status_code in (200, 201), created.text
    with pg_factory() as session, session.begin():
        session.execute(update(User).where(User.email == email).values(email_verified=True))
    signed_in = client.post(
        "/api/v1/auth/login",
        json={"email": email, "password": PASSWORD},
        headers={**ORIGIN, "X-CSRF-Token": _csrf(client)},
    )
    assert signed_in.status_code == 200, signed_in.text
    return client, {**ORIGIN, "X-CSRF-Token": signed_in.json()["csrf_token"]}


def test_the_route_is_dark_until_its_flag_is_on(pg_factory, tmp_path):
    client, headers = _seed(pg_factory, tmp_path, enabled=False)
    response = client.get("/api/v1/agent/backends", headers=headers)
    assert response.status_code == 404, response.text
    # The standard platform error envelope, as if the route did not exist.
    assert response.json()["code"] == "not_found"


def test_an_anonymous_caller_is_refused_while_the_flag_is_on(pg_factory, tmp_path):
    client = _client(pg_factory, tmp_path, enabled=True)
    assert client.get("/api/v1/agent/backends").status_code == 401


def test_the_response_is_exactly_the_agreed_wire_contract(pg_factory, tmp_path, monkeypatch):
    async def fake_probe():
        return [
            BackendHealth(
                id="claude",
                label="Claude Code",
                installed=True,
                version="2.1.332",
                signed_in=True,
                mode="cli",
                policy="conditions",
                mode_policies={"cli": "conditions"},
                available=True,
                models_source="none",
                models=[],
                reason="models_require_acp",
            ),
            BackendHealth(
                id="codex",
                label="Codex",
                installed=True,
                version="0.132.0",
                signed_in=True,
                mode="cli",
                policy="pending",
                mode_policies={"cli": "pending"},
                available=True,
                models_source="cli",
                models=[{"id": "gpt-5.5", "label": "GPT-5.5"}],
                reason=None,
            ),
        ]

    monkeypatch.setattr(backends_router, "probe_backends", fake_probe)
    client, headers = _seed(pg_factory, tmp_path, enabled=True)

    response = client.get("/api/v1/agent/backends", headers=headers)
    assert response.status_code == 200, response.text
    assert response.headers["cache-control"] == "no-store"
    assert response.json() == {
        "backends": [
            {
                "id": "claude",
                "label": "Claude Code",
                "installed": True,
                "version": "2.1.332",
                "signed_in": True,
                "mode": "cli",
                "policy": "conditions",
                "mode_policies": {"cli": "conditions"},
                "available": True,
                "models_source": "none",
                "models": [],
                "reason": "models_require_acp",
                # The save-side verdict rides the same row: a signed-in claude may
                # be chosen, with the model the tool itself reports (none here).
                "selectable": True,
                "selectable_reason": None,
            },
            {
                "id": "codex",
                "label": "Codex",
                "installed": True,
                "version": "0.132.0",
                "signed_in": True,
                "mode": "cli",
                "policy": "pending",
                "mode_policies": {"cli": "pending"},
                "available": True,
                "models_source": "cli",
                "models": [{"id": "gpt-5.5", "label": "GPT-5.5"}],
                "reason": None,
                "selectable": False,
                "selectable_reason": "policy_pending",
            },
        ]
    }


def test_a_signed_out_backend_reports_why_it_cannot_be_chosen(pg_factory, tmp_path, monkeypatch):
    async def fake_probe():
        return [
            BackendHealth(
                id="claude",
                label="Claude Code",
                installed=True,
                version="2.1.332",
                signed_in=False,
                mode="cli",
                policy="conditions",
                mode_policies={"cli": "conditions"},
                available=False,
                models_source="none",
                models=[],
                reason="signed_out",
            ),
        ]

    monkeypatch.setattr(backends_router, "probe_backends", fake_probe)
    client, headers = _seed(pg_factory, tmp_path, enabled=True)

    response = client.get("/api/v1/agent/backends", headers=headers)
    assert response.status_code == 200, response.text
    row = response.json()["backends"][0]
    assert row["selectable"] is False
    assert row["selectable_reason"] == "not_available"
