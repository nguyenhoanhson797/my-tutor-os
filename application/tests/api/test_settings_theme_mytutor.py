"""The product theme is a saved preference; unknown themes are rejected."""

import json

from fastapi import FastAPI
from fastapi.testclient import TestClient
import pytest

from mytutoros.api.routers import settings as settings_router


@pytest.fixture
def client(monkeypatch, tmp_path):
    settings_file = tmp_path / "interface.json"
    monkeypatch.setattr(settings_router, "_settings_file", lambda: settings_file)
    app = FastAPI()
    app.include_router(settings_router.router, prefix="/api/settings")
    return TestClient(app), settings_file


def test_saving_mytutor_theme_returns_200_and_persists(client):
    test_client, settings_file = client

    response = test_client.put("/api/settings/theme", json={"theme": "mytutor"})

    assert response.status_code == 200
    assert response.json() == {"theme": "mytutor"}
    assert json.loads(settings_file.read_text(encoding="utf-8"))["theme"] == "mytutor"


def test_mytutor_theme_is_accepted_by_ui_update(client):
    test_client, _ = client

    response = test_client.put("/api/settings/ui", json={"theme": "mytutor"})

    assert response.status_code == 200
    assert response.json()["theme"] == "mytutor"


def test_legacy_snow_theme_is_still_accepted(client):
    test_client, _ = client

    response = test_client.put("/api/settings/theme", json={"theme": "snow"})

    assert response.status_code == 200


def test_unknown_theme_is_rejected_with_422(client):
    test_client, settings_file = client

    response = test_client.put("/api/settings/theme", json={"theme": "neon"})

    assert response.status_code == 422
    assert not settings_file.exists()
