"""Requests succeed when the maintenance flag is off, even if the shell had it set."""

from fastapi.testclient import TestClient

from mytutoros.platform.app import create_app
from mytutoros.platform.config import PlatformSettings


def test_session_request_succeeds_with_maintenance_flag_off(pg_factory, tmp_path):
    ledger = tmp_path / "deletion-ledger.jsonl"
    ledger.write_text("", encoding="utf-8")
    settings = PlatformSettings(insecure_loopback_cookies=True, deletion_ledger_path=str(ledger))
    assert settings.maintenance is False

    with TestClient(create_app(settings, session_factory=pg_factory, storage=object())) as client:
        response = client.get("/api/v1/auth/session")

    assert response.status_code == 200
    assert "csrf_token" in response.json()
