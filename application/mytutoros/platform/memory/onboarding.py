"""Onboarding: whether the learner finished it, their pace, and how much the tutor leads.

Pace and the tutor lead level are planner settings, so they work with personalization off.
The facts a learner confirms during onboarding go through the confirmed memory write.
"""

from datetime import timedelta

from sqlalchemy import select

from mytutoros.platform.errors import PlatformError
from mytutoros.platform.identity.models import utcnow
from mytutoros.platform.planner.models import LearningProfile
from mytutoros.platform.planner.service import current, profile

from .models import ONBOARDING_STATES, MemoryPreference
from .service import preferences

TUTOR_LEAD_LEVELS = ("lead_every_section", "kick_off_each_lesson", "only_when_asked")
# Availability is written as dated entries, one per chosen weekday, for this many weeks.
PACE_WEEKS = 12
MIN_MINUTES, MAX_MINUTES = 5, 480
LEAD_KEY = "tutor_lead"


def onboarding_view(session, actor):
    """The learner's onboarding state and tutor lead level. Reads only: it creates no row."""
    current(session, actor)
    state = session.scalar(
        select(MemoryPreference.onboarding_state).where(
            MemoryPreference.tenant_id == actor.tenant_id,
            MemoryPreference.user_id == actor.user_id,
        )
    )
    preferences_saved = session.scalar(
        select(LearningProfile.preferences).where(
            LearningProfile.tenant_id == actor.tenant_id,
            LearningProfile.user_id == actor.user_id,
        )
    )
    lead = (preferences_saved or {}).get(LEAD_KEY)
    return {"state": state, "tutor_lead": lead if lead in TUTOR_LEAD_LEVELS else None}


def _availability(pace):
    minutes, weekdays = pace.get("minutes"), pace.get("weekdays")
    if (
        isinstance(minutes, bool)
        or not isinstance(minutes, int)
        or not MIN_MINUTES <= minutes <= MAX_MINUTES
        or not isinstance(weekdays, list)
        or not 1 <= len(weekdays) <= 7
        or len(set(weekdays)) != len(weekdays)
        or any(
            isinstance(day, bool) or not isinstance(day, int) or not 0 <= day <= 6
            for day in weekdays
        )
    ):
        raise PlatformError("validation_error", "Choose 5 to 480 minutes and 1 to 7 weekdays")
    # The planner rejects dates before today's UTC date, so the window starts there.
    today = utcnow().date()
    days = (today + timedelta(days=offset) for offset in range(PACE_WEEKS * 7))
    return [
        {"date": day.isoformat(), "minutes": minutes} for day in days if day.weekday() in weekdays
    ]


def finish_onboarding(session, actor, *, state, pace=None, tutor_lead=None):
    """Record that onboarding is done or skipped, and write the pace and lead level it chose.

    A pace replaces the learner's dated availability for the next twelve weeks. The profile
    write goes through ``planner.service.profile`` so its revision and locking rules hold.
    """
    current(session, actor)
    if state not in ONBOARDING_STATES:
        raise PlatformError("validation_error", "State must be done or skipped")
    if state == "skipped" and (pace is not None or tutor_lead is not None):
        raise PlatformError("validation_error", "A skipped onboarding carries no answers")
    if tutor_lead is not None and tutor_lead not in TUTOR_LEAD_LEVELS:
        raise PlatformError("validation_error", "Unknown tutor lead level")
    entries = _availability(pace) if pace is not None else None
    # Takes the per-learner advisory lock and creates the row on first use.
    preferences(session, actor)
    row = session.scalar(
        select(MemoryPreference).where(
            MemoryPreference.tenant_id == actor.tenant_id,
            MemoryPreference.user_id == actor.user_id,
        )
    )
    if entries is not None or tutor_lead is not None:
        saved = profile(session, actor)
        merged = dict(saved.get("preferences") or {})
        if tutor_lead is not None:
            merged[LEAD_KEY] = tutor_lead
        profile(
            session,
            actor,
            {
                "availability": entries if entries is not None else saved["availability"],
                "preferences": merged,
            },
            saved["revision"],
        )
    row.onboarding_state = state
    session.flush()
    return onboarding_view(session, actor)
