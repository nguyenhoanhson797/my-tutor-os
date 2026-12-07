from fastapi.testclient import TestClient
import pytest

from mytutoros.platform.app import create_app
from mytutoros.platform.config import PlatformSettings

pytestmark = pytest.mark.integration


def test_cookie_csrf_rotation_logout_and_workspace(pg_factory, tmp_path):
    ledger = tmp_path / "deletions.jsonl"
    ledger.write_text("")
    app = create_app(
        PlatformSettings(insecure_loopback_cookies=True, deletion_ledger_path=str(ledger)),
        session_factory=pg_factory,
    )
    with TestClient(app) as client:
        start = client.get("/api/v1/auth/session")
        assert start.status_code == 200
        assert "HttpOnly" in start.headers["set-cookie"]
        assert (
            client.post(
                "/api/v1/auth/signup",
                json={
                    "email": "test@example.test",
                    "password": "a valid long password",
                    "display_name": "Test",
                    "age_confirmed": True,
                },
            ).status_code
            == 403
        )
        headers = {"Origin": "http://localhost:3000", "X-CSRF-Token": start.json()["csrf_token"]}
        signup = client.post(
            "/api/v1/auth/signup",
            json={
                "email": "test@example.test",
                "password": "a valid long password",
                "display_name": "Test",
                "age_confirmed": True,
            },
            headers=headers,
        )
        assert signup.status_code == 201, signup.text
        assert signup.json() == {"status": "check_email", "csrf_token": signup.json()["csrf_token"]}
        assert client.get("/api/v1/auth/session").json()["user"] is None
        signed_in = client.post(
            "/api/v1/auth/login",
            json={"email": "test@example.test", "password": "a valid long password"},
            headers={**headers, "X-CSRF-Token": signup.json()["csrf_token"]},
        )
        assert signed_in.status_code == 200, signed_in.text
        assert signed_in.json()["user"]["email_verified"] is False
        assert signed_in.json()["csrf_token"] != start.json()["csrf_token"]
        headers["X-CSRF-Token"] = signed_in.json()["csrf_token"]
        workspace = client.post(
            "/api/v1/workspaces", json={"name": "Org", "kind": "organization"}, headers=headers
        )
        assert workspace.status_code == 201
        switched = client.post(
            "/api/v1/workspaces/switch", json={"tenant_id": workspace.json()["id"]}, headers=headers
        )
        assert switched.status_code == 200
        assert switched.json()["tenant"]["kind"] == "organization"
        assert client.post("/api/v1/auth/logout", headers=headers).status_code == 204
        assert client.get("/api/v1/workspaces").status_code == 401
        assert client.get("/auth/status").status_code == 404


def test_failed_login_is_rate_limited_across_transactions(pg_factory, tmp_path):
    ledger = tmp_path / "ledger"
    ledger.write_text("")
    app = create_app(
        PlatformSettings(insecure_loopback_cookies=True, deletion_ledger_path=str(ledger)),
        session_factory=pg_factory,
    )
    with TestClient(app) as client:
        token = client.get("/api/v1/auth/session").json()["csrf_token"]
        headers = {"Origin": "http://localhost:3000", "X-CSRF-Token": token}
        for _ in range(10):
            assert (
                client.post(
                    "/api/v1/auth/login",
                    json={"email": "missing@example.test", "password": "a valid long password"},
                    headers=headers,
                ).status_code
                == 401
            )
        assert (
            client.post(
                "/api/v1/auth/login",
                json={"email": "missing@example.test", "password": "a valid long password"},
                headers=headers,
            ).status_code
            == 429
        )
