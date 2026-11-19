"""Lesson settings: the view a lesson opens in, and how much the tutor leads.

Both live in the learner profile preferences next to the onboarding lead level, so they work
with personalization off and travel with the learner across devices.
"""

from sqlalchemy import select

from mytutoros.platform.errors import PlatformError
from mytutoros.platform.planner.models import LearningProfile
from mytutoros.platform.planner.service import current, profile

from .onboarding import LEAD_KEY, TUTOR_LEAD_LEVELS
from .service import preferences

VIEWS = ("lesson", "tutor")
VIEW_KEY = "lesson_view"
DEFAULT_VIEW = "lesson"
DEFAULT_LEAD = "kick_off_each_lesson"


def settings_view(session, actor):
    """The learner's view and lead level. Reads only: it creates no row."""
    current(session, actor)
    saved = (
        session.scalar(
            select(LearningProfile.preferences).where(
                LearningProfile.tenant_id == actor.tenant_id,
                LearningProfile.user_id == actor.user_id,
            )
        )
        or {}
    )
    view, lead = saved.get(VIEW_KEY), saved.get(LEAD_KEY)
    return {
        "view": view if view in VIEWS else DEFAULT_VIEW,
        "lead": lead if lead in TUTOR_LEAD_LEVELS else DEFAULT_LEAD,
    }


def save_settings(session, actor, *, view=None, lead=None):
    """Save the view, the lead level, or both. A value left as ``None`` is unchanged."""
    if view is None and lead is None:
        raise PlatformError("validation_error", "Choose a view or a lead level")
    if view is not None and view not in VIEWS:
        raise PlatformError("validation_error", "Unknown view")
    if lead is not None and lead not in TUTOR_LEAD_LEVELS:
        raise PlatformError("validation_error", "Unknown tutor lead level")
    # Takes the per-learner advisory lock, so two saves cannot overwrite each other.
    preferences(session, actor)
    saved = profile(session, actor)
    merged = dict(saved.get("preferences") or {})
    if view is not None:
        merged[VIEW_KEY] = view
    if lead is not None:
        merged[LEAD_KEY] = lead
    profile(
        session,
        actor,
        {"availability": saved["availability"], "preferences": merged},
        saved["revision"],
    )
    return settings_view(session, actor)
