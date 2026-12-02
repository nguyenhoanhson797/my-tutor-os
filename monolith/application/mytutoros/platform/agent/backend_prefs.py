"""Per-engine preferences for the AI & Models page: read, save, and the picker rule.

One owner's prefs live in ``platform_agent_backend_prefs``, one row per
``backend_id`` (a detected probe id, or ``"provider"`` for the API provider
row). A missing row means the defaults: enabled, no display name. Two rules
connect the prefs to the tutor backend choice:

- ``PUT /agent/settings`` refuses to save a backend the owner turned off, so the
  picker and the turn path can never disagree with the toggle.
- Turning off the engine the tutor currently uses resets that choice to the API
  provider default in the same transaction, so no turn runs on an engine the
  owner removed from the picker.

Nothing here touches detection: the probe stays the truth about what is
installed; prefs only say what the owner wants offered.
"""

from sqlalchemy import select

from mytutoros.platform.errors import PlatformError
from mytutoros.platform.identity.models import utcnow

from .models import AgentBackendPrefs

#: The synthetic row id for the API provider engine on the AI & Models page.
PROVIDER_BACKEND_ID = "provider"

MAX_DISPLAY_NAME_CHARS = 80

#: Field names this module may write into the settings audit vocabulary.
AUDIT_FIELDS = ("backend_prefs.enabled", "backend_prefs.display_name")


def default_prefs() -> dict:
    """The wire defaults for an engine with no stored row (a fresh dict each call)."""
    return {"enabled": True, "display_name": None}


def prefs_view(row) -> dict:
    """One engine's prefs as the wire shape, defaults when the row is absent."""
    if row is None:
        return default_prefs()
    return {"enabled": bool(row.enabled), "display_name": row.display_name}


def _known_backend_ids() -> set[str]:
    from mytutoros.services.subagent.backend_probe import BACKEND_SPECS

    return {spec.id for spec in BACKEND_SPECS}


def _clean_backend_id(backend_id) -> str:
    cleaned = str(backend_id or "").strip().lower()
    if not cleaned or len(cleaned) > 40:
        raise PlatformError(
            "validation_error", details={"fields": {"backend_id": "unknown_backend"}}
        )
    if cleaned != PROVIDER_BACKEND_ID and cleaned not in _known_backend_ids():
        # A prefs row for a tool nobody detects would be invisible on the page and
        # unremovable except by guessing the id again.
        raise PlatformError(
            "validation_error", details={"fields": {"backend_id": "unknown_backend"}}
        )
    return cleaned


def _clean_display_name(display_name):
    if display_name is None:
        return None
    cleaned = str(display_name).strip()
    if not cleaned:
        # An empty save is the clear gesture: back to the detection label.
        return None
    if len(cleaned) > MAX_DISPLAY_NAME_CHARS:
        raise PlatformError("validation_error", details={"fields": {"display_name": "too_long"}})
    return cleaned


def _prefs_row(session, *, tenant_id, user_id, backend_id):
    return session.execute(
        select(AgentBackendPrefs).where(
            AgentBackendPrefs.tenant_id == tenant_id,
            AgentBackendPrefs.user_id == user_id,
            AgentBackendPrefs.backend_id == backend_id,
        )
    ).scalar_one_or_none()


def prefs_map(session, actor) -> dict[str, dict]:
    """Every stored prefs row of this owner, as ``{backend_id: prefs_view}``.

    Absent ids simply do not appear: the client treats a missing entry as the
    defaults, so a page render needs one query and no row inflation.
    """
    rows = session.execute(
        select(AgentBackendPrefs).where(
            AgentBackendPrefs.tenant_id == actor.tenant_id,
            AgentBackendPrefs.user_id == actor.user_id,
        )
    ).scalars()
    return {row.backend_id: prefs_view(row) for row in rows}


def backend_enabled(session, actor, backend_id: str) -> bool:
    """Whether the owner still offers this engine in the tutor backend picker."""
    row = _prefs_row(
        session,
        tenant_id=actor.tenant_id,
        user_id=actor.user_id,
        backend_id=str(backend_id or "").strip().lower(),
    )
    return row is None or bool(row.enabled)


def _target_settings_row(session, actor):
    """The settings row whose tutor backend choice this owner's toggle can reset.

    The same winning row ``save_settings`` writes (the owner's own row when it
    exists, else the workspace row), so a reset never edits a row the owner
    could not have written themselves.
    """
    from .settings_service import load_rows

    user_row, workspace_row = load_rows(session, tenant_id=actor.tenant_id, user_id=actor.user_id)
    return user_row if user_row is not None else workspace_row


def save_backend_prefs(
    session,
    actor,
    backend_id,
    changes,
    *,
    environ=None,
) -> dict:
    """Create or update one engine's prefs row; reset the tutor choice when it must.

    ``changes`` carries ``enabled`` and/or ``display_name``; an absent key leaves
    that field unchanged, and ``display_name: null`` clears it back to the
    detection label. The answer carries the saved prefs and the actor's current
    tutor backend view, so one round trip updates both the row and the
    "used by your tutor" state.
    """
    from .settings_service import _audit, _tutor_backend_view, require_settings_admin

    require_settings_admin(actor)
    cleaned_id = _clean_backend_id(backend_id)
    if not isinstance(changes, dict) or not changes:
        raise PlatformError("validation_error", details={"fields": {"prefs": "required"}})
    unknown = set(changes) - {"enabled", "display_name"}
    if unknown:
        raise PlatformError(
            "validation_error",
            details={"fields": {f"prefs.{name}": "unknown_field" for name in sorted(unknown)}},
        )

    row = _prefs_row(
        session, tenant_id=actor.tenant_id, user_id=actor.user_id, backend_id=cleaned_id
    )
    if row is None:
        row = AgentBackendPrefs(
            tenant_id=actor.tenant_id,
            user_id=actor.user_id,
            backend_id=cleaned_id,
        )
        session.add(row)

    changed: list[str] = []
    if "enabled" in changes:
        enabled = changes["enabled"]
        if not isinstance(enabled, bool):
            raise PlatformError(
                "validation_error", details={"fields": {"prefs.enabled": "invalid"}}
            )
        if row.enabled != enabled:
            row.enabled = enabled
            changed.append("backend_prefs.enabled")
    if "display_name" in changes:
        display_name = _clean_display_name(changes["display_name"])
        if row.display_name != display_name:
            row.display_name = display_name
            changed.append("backend_prefs.display_name")

    tutor_backend_view = None
    if changed:
        row.updated_by = actor.user_id
        row.updated_at = utcnow()
        # Turning off the engine the tutor uses must leave the picker and the
        # saved choice in agreement: the choice resets to the provider default
        # in this same transaction. Only a CLI choice can point at a toggled row.
        settings_row = None
        if cleaned_id != PROVIDER_BACKEND_ID and row.enabled is False:
            settings_row = _target_settings_row(session, actor)
            if (
                settings_row is not None
                and settings_row.tutor_backend_kind == "cli"
                and settings_row.tutor_backend_id == cleaned_id
            ):
                settings_row.tutor_backend_kind = None
                settings_row.tutor_backend_id = None
                settings_row.tutor_backend_model = None
                settings_row.updated_by = actor.user_id
                settings_row.updated_at = utcnow()
                changed.append("tutor_backend")
        if "tutor_backend" in changed:
            tutor_backend_view = {"kind": "provider"}
        else:
            settings_row = settings_row or _target_settings_row(session, actor)
            tutor_backend_view = _tutor_backend_view(settings_row)
        _audit(
            session,
            actor,
            action="settings_saved",
            scope="user",
            changed=changed,
        )
    session.flush()
    return {"prefs": prefs_view(row), "tutor_backend": tutor_backend_view}
