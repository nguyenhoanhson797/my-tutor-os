"""Read and write one account's shell preferences.

The client sends the same object it keeps locally, so the server is not in the
business of guessing defaults: a field it never received stays NULL, and the
client keeps whatever the device already had. Every value that is stored is one
the UI can render, so an unknown locale or mode is a field error rather than a
row that breaks the picker later.
"""

from mytutoros.platform.errors import PlatformError
from mytutoros.platform.identity.models import utcnow

from .models import UiPreference

# The bundles the web client ships a picker for. ``vi`` is in the product
# switcher, the rest match ``i18n/languages.ts``.
LANGUAGES = frozenset({"en", "zh", "fr", "de", "uk", "pl", "vi"})

# Model output may use more languages than the interface (``app-shell-storage``).
RESPONSE_LANGUAGES = frozenset(
    {
        "en",
        "zh",
        "zh-tw",
        "ja",
        "ko",
        "es",
        "fr",
        "de",
        "ru",
        "pt",
        "it",
        "ar",
        "pl",
        "uk",
        "ms",
    }
)

COLOR_MODES = frozenset({"light", "dark", "system"})

ENUM_FIELDS = {
    "language": LANGUAGES,
    "response_language": RESPONSE_LANGUAGES,
    "color_mode": COLOR_MODES,
}
BOOL_FIELDS = ("code_block_show_line_numbers", "code_block_wrap_long_lines")
FIELDS = (
    "theme",
    "color_mode",
    "language",
    "response_language",
    "code_block_theme",
    *BOOL_FIELDS,
)

# Public order: what a GET returns, without the internal id.
VIEW_FIELDS = (
    "theme",
    "color_mode",
    "language",
    "response_language",
    "code_block_theme",
    "code_block_show_line_numbers",
    "code_block_wrap_long_lines",
)
MAX_TEXT = 64


def _clean(field: str, value):
    if value is None:
        return None
    if field in ENUM_FIELDS:
        text = str(value).strip().lower()
        if text not in ENUM_FIELDS[field]:
            raise PlatformError(
                "validation_error",
                "That choice is not one the settings page offers",
                details={"fields": {field: "unknown"}},
            )
        return text
    text = str(value).strip()
    if not text:
        return None
    if len(text) > MAX_TEXT:
        raise PlatformError(
            "validation_error",
            "That value is too long",
            details={"fields": {field: "too_long"}},
        )
    return text


def _view(row: UiPreference | None) -> dict | None:
    if row is None:
        return None
    body = {name: getattr(row, name) for name in VIEW_FIELDS}
    body["updated_at"] = row.updated_at.isoformat() if row.updated_at else None
    return body


def read(session, actor) -> dict | None:
    """The caller's own preferences, or None if they never saved any.

    ``user_id`` is the key on purpose: the account follows the person across
    workspaces and browsers. There is no admin read of someone else's row.
    """
    return _view(session.get(UiPreference, actor.user_id))


def save(session, actor, body: dict) -> dict:
    """Store the fields present in ``body``; absent fields are left unchanged.

    An explicit ``null`` clears a field, which lets the client hand the choice
    back to the device. The row is created on first save.
    """
    unknown = set(body) - set(FIELDS)
    if unknown:
        raise PlatformError(
            "validation_error",
            "Unknown preference",
            details={"fields": {name: "unknown" for name in sorted(unknown)}},
        )
    cleaned = {}
    for name, value in body.items():
        if name in BOOL_FIELDS:
            if value is not None and not isinstance(value, bool):
                raise PlatformError(
                    "validation_error",
                    "A switch must be true or false",
                    details={"fields": {name: "invalid"}},
                )
            cleaned[name] = value
        else:
            cleaned[name] = _clean(name, value)

    row = session.get(UiPreference, actor.user_id)
    if row is None:
        row = UiPreference(user_id=actor.user_id)
        session.add(row)
    for name, value in cleaned.items():
        setattr(row, name, value)
    row.updated_at = utcnow()
    session.flush()
    return _view(row)
