"""The backend's built-in theme ids must match the frontend theme files.

The frontend ships one JSON document per built-in theme. The backend accepts
those ids (and publishes them as the theme choices), so a theme added or
renamed on one side only would be saved by the UI and rejected by the API, or
offered in Settings but missing from the app. This test is the bridge.
"""

import json
from pathlib import Path
from typing import get_args

from mytutoros.services.config.settings_spec import _THEME_CHOICES
from mytutoros.services.settings.interface_settings import (
    BUILTIN_THEME_IDS,
    LEGACY_THEME_IDS,
    ThemeId,
)

THEMES_DIR = Path(__file__).resolve().parents[2] / "web" / "shared" / "design" / "themes"


def _frontend_theme_ids() -> set[str]:
    ids = set()
    for path in THEMES_DIR.glob("*.theme.json"):
        document = json.loads(path.read_text(encoding="utf-8"))
        ids.add(document["id"])
    return ids


def test_frontend_theme_files_define_exactly_the_builtin_ids():
    assert _frontend_theme_ids() == set(BUILTIN_THEME_IDS)


def test_builtin_ids_are_the_four_published_themes_in_picker_order():
    assert BUILTIN_THEME_IDS == ("pop", "mytutor", "friendly", "mytutor-contrast")


def test_theme_id_literal_is_the_builtin_ids_followed_by_the_legacy_ids():
    assert get_args(ThemeId) == BUILTIN_THEME_IDS + LEGACY_THEME_IDS


def test_legacy_ids_are_not_builtin_themes():
    assert LEGACY_THEME_IDS == ("light", "dark", "glass", "snow")
    assert not set(LEGACY_THEME_IDS) & set(BUILTIN_THEME_IDS)


def test_settings_spec_theme_choices_are_the_builtin_ids_in_order():
    assert tuple(value for value, _label, _desc in _THEME_CHOICES) == BUILTIN_THEME_IDS


def test_settings_spec_theme_labels_and_descriptions_match_the_theme_files():
    documents = {
        json.loads(path.read_text(encoding="utf-8"))["id"]: json.loads(
            path.read_text(encoding="utf-8")
        )
        for path in THEMES_DIR.glob("*.theme.json")
    }
    for value, label, description in _THEME_CHOICES:
        assert label == documents[value]["label"]
        assert description == documents[value]["description"]
