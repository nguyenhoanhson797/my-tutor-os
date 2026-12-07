"""Operator routers are mounted under /api/v1 and refuse callers who are not operators."""

import uuid

from fastapi.testclient import TestClient

from mytutoros.platform.app import create_app
from mytutoros.platform.config import PlatformSettings

ORIGIN = {"Origin": "http://localhost:3000"}
PASSWORD = "a valid long password"


class _DiscardMail:
    def send(self, address, purpose, token):
        return None


def _app(pg_factory, tmp_path):
    ledger = tmp_path / "deletion-ledger.jsonl"
    ledger.write_text("", encoding="utf-8")
    return create_app(
        PlatformSettings(insecure_loopback_cookies=True, deletion_ledger_path=str(ledger)),
        session_factory=pg_factory,
        storage=object(),
        email_adapter=_DiscardMail(),
    )


def test_operator_routers_mounted(pg_factory, tmp_path):
    app = _app(pg_factory, tmp_path)
    paths = set(app.openapi()["paths"])
    assert {
        "/api/v1/platform-admin/listings",
        "/api/v1/moderation/reports",
        "/api/v1/organizations/{tenant_id}/reporting",
    } <= paths

    with TestClient(app) as client:
        assert client.get("/api/v1/platform-admin/listings").status_code == 401

        csrf = client.get("/api/v1/auth/session").json()["csrf_token"]
        headers = {**ORIGIN, "X-CSRF-Token": csrf}
        email = f"ordinary-{uuid.uuid4().hex}@example.test"
        created = client.post(
            "/api/v1/auth/signup",
            json={
                "email": email,
                "password": PASSWORD,
                "display_name": "Ordinary",
                "age_confirmed": True,
            },
            headers=headers,
        )
        assert created.status_code == 201, created.text
        signed_in = client.post(
            "/api/v1/auth/login",
            json={"email": email, "password": PASSWORD},
            headers={**ORIGIN, "X-CSRF-Token": created.json()["csrf_token"]},
        )
        assert signed_in.status_code == 200, signed_in.text
        assert client.get("/api/v1/platform-admin/listings").status_code == 403
