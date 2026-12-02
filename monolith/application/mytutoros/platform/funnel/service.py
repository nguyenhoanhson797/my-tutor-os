"""Validate and append funnel events. The vocabulary and the shape live here, not in the
route, so they are testable without a database and the table stays queryable."""

import json

from sqlalchemy.orm import Session

from mytutoros.platform.errors import PlatformError
from mytutoros.platform.funnel.models import FunnelEvent

# The closed vocabulary. A new name is a migration that widens the CHECK plus this tuple —
# the pattern 0029 and 0033 established on the agent event log.
FUNNEL_EVENT_TYPES = ("page_view",)
MAX_SCREEN = 120
MAX_VISIT_ID = 64
MIN_VISIT_ID = 8
MAX_PROPS_KEYS = 8
MAX_PROPS_BYTES = 2048
MAX_PROPS_STRING = 200
MAX_BATCH = 25


def _validate_screen(screen):
    if not isinstance(screen, str):
        raise PlatformError("validation_error", "screen must be a string")
    screen = screen.strip()
    if (
        not screen.startswith("/")
        or len(screen) > MAX_SCREEN
        or any(character in screen for character in "?# ")
        or any(ord(character) < 33 or ord(character) > 126 for character in screen)
    ):
        raise PlatformError("validation_error", "screen must be a bare route path")
    return screen


def _validate_visit_id(visit_id):
    if visit_id is None:
        return None
    if (
        not isinstance(visit_id, str)
        or not MIN_VISIT_ID <= len(visit_id) <= MAX_VISIT_ID
        or any(not (character.isalnum() or character in "_-") for character in visit_id)
    ):
        raise PlatformError("validation_error", "visit_id must be 8-64 url-safe characters")
    return visit_id


def _validate_props(props):
    if props is None:
        return {}
    if not isinstance(props, dict) or len(props) > MAX_PROPS_KEYS:
        raise PlatformError("validation_error", "props must be an object of at most 8 keys")
    for key, value in props.items():
        if not isinstance(key, str) or len(key) > 40:
            raise PlatformError("validation_error", "props keys are strings of at most 40")
        if value is None or isinstance(value, (bool, int, float)):
            continue
        if isinstance(value, str):
            if len(value) > MAX_PROPS_STRING:
                raise PlatformError("validation_error", "props string values are capped")
            continue
        raise PlatformError(
            "validation_error", "props values are scalars: str, number, bool or null"
        )
    if len(json.dumps(props).encode()) > MAX_PROPS_BYTES:
        raise PlatformError("validation_error", "props too large")
    return props


def normalize_event(event):
    """Return one event as the columns it will carry, or refuse the whole batch."""
    if not isinstance(event, dict):
        raise PlatformError("validation_error", "each event is an object")
    event_type = event.get("event_type")
    if event_type not in FUNNEL_EVENT_TYPES:
        raise PlatformError(
            "validation_error", f"event_type must be one of {', '.join(FUNNEL_EVENT_TYPES)}"
        )
    return {
        "event_type": event_type,
        "screen": _validate_screen(event.get("screen")),
        "visit_id": _validate_visit_id(event.get("visit_id")),
        "props": _validate_props(event.get("props")),
    }


def normalize_batch(events):
    if not isinstance(events, (list, tuple)) or not 1 <= len(events) <= MAX_BATCH:
        raise PlatformError("validation_error", f"events must be 1 to {MAX_BATCH} objects")
    return [normalize_event(event) for event in events]


def append(session: Session, user_id, events):
    """Write one batch as it arrived, in order, stamped by the server clock.

    The client sends events as they happen (one small request per navigation), so arrival
    time is event time within a few milliseconds and the batch order preserves the visit's
    order. Nothing is echoed back: the response is a count.
    """
    rows = [FunnelEvent(user_id=user_id, **normalized) for normalized in normalize_batch(events)]
    session.add_all(rows)
    session.flush()
    return len(rows)
