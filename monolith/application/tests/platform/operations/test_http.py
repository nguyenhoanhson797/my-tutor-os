from fastapi.testclient import TestClient

from mytutoros.platform.app import create_app
from mytutoros.platform.config import PlatformSettings
from mytutoros.platform.operations.workspace import DisposableCaches, WorkspaceLifecycle


def test_account_http_requires_auth_csrf_password_and_explicit_confirmation(pg_factory, tmp_path):
    path = tmp_path / "ledger"
    path.touch()

    class EmptyStorage:
        def delete(self, key):
            raise AssertionError("No synthetic assets")

    app = create_app(
        PlatformSettings(insecure_loopback_cookies=True, deletion_ledger_path=str(path)),
        session_factory=pg_factory,
        storage=EmptyStorage(),
        workspace_adapter=WorkspaceLifecycle(tmp_path / "sdk"),
        cache_adapter=DisposableCaches(),
    )
    with TestClient(app) as client:
        assert client.post(
            "/api/v1/account/export", json={"password": "x", "confirmation": "EXPORT"}
        ).status_code in {401, 403}
        token = client.get("/api/v1/auth/session").json()["csrf_token"]
        headers = {"Origin": "http://localhost:3000", "X-CSRF-Token": token}
        signup = client.post(
            "/api/v1/auth/signup",
            json={
                "email": "synthetic-account@test.invalid",
                "password": "synthetic-password-123",
                "display_name": "Synthetic",
                "age_confirmed": True,
            },
            headers=headers,
        )
        assert signup.status_code == 201
        signed_in = client.post(
            "/api/v1/auth/login",
            json={"email": "synthetic-account@test.invalid", "password": "synthetic-password-123"},
            headers={**headers, "X-CSRF-Token": signup.json()["csrf_token"]},
        )
        assert signed_in.status_code == 200, signed_in.text
        headers["X-CSRF-Token"] = signed_in.json()["csrf_token"]
        body = {"password": "synthetic-password-123", "confirmation": "EXPORT"}
        assert client.post("/api/v1/account/export", json=body).status_code == 403
        assert (
            client.post(
                "/api/v1/account/export",
                json={"password": "wrong", "confirmation": "EXPORT"},
                headers=headers,
            ).status_code
            == 403
        )
        result = client.post("/api/v1/account/export", json=body, headers=headers)
        assert result.status_code == 200 and result.headers["cache-control"] == "no-store"
        assert "password_hash" not in result.text
        assert (
            client.post(
                "/api/v1/account/delete",
                json={"password": "synthetic-password-123", "confirmation": "wrong"},
                headers=headers,
            ).status_code
            == 422
        )
        result = client.post(
            "/api/v1/account/delete",
            json={"password": "synthetic-password-123", "confirmation": "DELETE"},
            headers=headers,
        )
        assert result.status_code == 200
        assert client.get("/api/v1/workspaces").status_code == 401
