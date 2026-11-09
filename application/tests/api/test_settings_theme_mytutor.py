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


@pytest.mark.parametrize("theme", ["pop", "friendly", "mytutor-contrast"])
def test_new_builtin_themes_are_accepted_and_persisted(client, theme):
    test_client, settings_file = client

    response = test_client.put("/api/settings/theme", json={"theme": theme})

    assert response.status_code == 200
    assert json.loads(settings_file.read_text(encoding="utf-8"))["theme"] == theme


def test_color_mode_dark_is_accepted_and_persisted(client):
    test_client, settings_file = client

    response = test_client.put("/api/settings/ui", json={"color_mode": "dark"})

    assert response.status_code == 200
    assert response.json()["color_mode"] == "dark"
    assert json.loads(settings_file.read_text(encoding="utf-8"))["color_mode"] == "dark"


def test_ui_update_with_pop_and_other_fields_is_accepted_and_persisted(client):
    """Mirrors the web settings store sending its full UI slice in one request."""
    test_client, settings_file = client
    payload = {
        "theme": "pop",
        "color_mode": "dark",
        "language": "zh",
        "response_language": "en",
    }

    response = test_client.put("/api/settings/ui", json=payload)

    assert response.status_code == 200
    body = response.json()
    assert body["theme"] == "pop"
    assert body["color_mode"] == "dark"
    assert body["language"] == "zh"
    stored = json.loads(settings_file.read_text(encoding="utf-8"))
    assert stored["theme"] == "pop"
    assert stored["color_mode"] == "dark"
    assert stored["language"] == "zh"


def test_color_mode_outside_light_dark_system_is_rejected_with_422(client):
    test_client, settings_file = client

    response = test_client.put("/api/settings/ui", json={"color_mode": "sepia"})

    assert response.status_code == 422
    assert not settings_file.exists()


def test_stored_row_without_color_mode_loads_as_light(client):
    from mytutoros.api.routers import settings as settings_router_module

    _, settings_file = client
    settings_file.write_text(json.dumps({"theme": "dark"}), encoding="utf-8")

    loaded = settings_router_module.load_ui_settings()

    assert loaded["color_mode"] == "light"


def test_themes_endpoint_lists_the_four_builtins_in_picker_order(client):
    test_client, _ = client

    response = test_client.get("/api/settings/themes")

    assert response.status_code == 200
    assert response.json() == {
        "themes": [
            {"id": "pop", "name": "Pop"},
            {"id": "mytutor", "name": "MyTutorOS"},
            {"id": "friendly", "name": "Friendly"},
            {"id": "mytutor-contrast", "name": "High contrast"},
        ]
    }
