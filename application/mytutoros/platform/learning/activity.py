"""Learner activity: the append-only log that feeds the streak, and the streak view."""

from datetime import timedelta
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from sqlalchemy import select

from mytutoros.platform.identity.models import utcnow
from mytutoros.platform.identity.service import actor_for_user
from mytutoros.platform.planner.models import LearningProfile

from .models import LearningActivity

# Same window as the retention rule for learner activity. Older days never count.
LOOKBACK = timedelta(days=120)
WEEK = 7


def record(session, enrollment, kind, occurred_at=None):
    """Append one activity row in the caller's transaction. Kind is "block" or "attempt"."""
    session.add(
        LearningActivity(
            tenant_id=enrollment.tenant_id,
            learner_id=enrollment.learner_id,
            enrollment_id=enrollment.id,
            kind=kind,
            occurred_at=occurred_at or utcnow(),
        )
    )
    session.flush()


def time_zone(session, actor):
    """The learner's zone from the planner profile. Missing or unknown zones fall back to UTC."""
    profile = session.scalar(
        select(LearningProfile).where(
            LearningProfile.tenant_id == actor.tenant_id,
            LearningProfile.user_id == actor.user_id,
        )
    )
    name = (profile.preferences or {}).get("time_zone", "UTC") if profile else "UTC"
    try:
        return ZoneInfo(name)
    except (ZoneInfoNotFoundError, ValueError, TypeError):
        return ZoneInfo("UTC")


def recommendations(session, actor, now=None, limit=10):
    """Rule-based and deterministic: due reviews, unfinished courses, then courses shared with you.

    Imports are local because the planner and learning services import this module.
    """
    from mytutoros.platform.courses.service import list_accessible_courses
    from mytutoros.platform.learning.service import list_enrollments
    from mytutoros.platform.planner.service import _accepted_items

    today = (now or utcnow()).astimezone(time_zone(session, actor)).date().isoformat()
    reviews = sorted(
        (
            item
            for _, item in _accepted_items(session, actor)
            if item["kind"] == "review" and item["date"] <= today and item["status"] != "skipped"
        ),
        key=lambda item: (item["date"], item["lesson_id"]),
    )
    items = [
        {"kind": "review", "ref": item["lesson_id"], "reason": item["rationale"]}
        for item in reviews
    ]
    enrollments = list_enrollments(session, actor, limit=100, summary=True)["items"]
    items += [
        {
            "kind": "lesson",
            "ref": row["current_lesson_id"],
            "reason": f"Continue {row['current_lesson_title']}",
        }
        for row in enrollments
        if row["status"] != "completed" and row["current_lesson_id"]
    ]
    items += [
        {"kind": "course", "ref": course["id"], "reason": "Shared with you"}
        for course in list_accessible_courses(session, actor, limit=100)["items"]
        if not course["enrolled"]
    ]
    return items[:limit]


def streak(session, actor, now=None):
    actor_for_user(session, actor.user_id, actor.tenant_id, actor.session_id)
    now = now or utcnow()
    zone = time_zone(session, actor)
    today = now.astimezone(zone).date()
    stamps = session.scalars(
        select(LearningActivity.occurred_at).where(
            LearningActivity.tenant_id == actor.tenant_id,
            LearningActivity.learner_id == actor.user_id,
            LearningActivity.occurred_at >= now - LOOKBACK,
        )
    ).all()
    active = {stamp.astimezone(zone).date() for stamp in stamps}
    # Today may still be unfinished, so a run that ended yesterday still counts as current.
    cursor = today if today in active else today - timedelta(days=1)
    current = 0
    while cursor in active:
        current += 1
        cursor -= timedelta(days=1)
    longest = run = 0
    previous = None
    for day in sorted(active):
        run = run + 1 if previous and day - previous == timedelta(days=1) else 1
        longest = max(longest, run)
        previous = day
    week = []
    for offset in range(WEEK - 1, -1, -1):
        day = today - timedelta(days=offset)
        week.append({"date": day.isoformat(), "active": day in active})
    return {"current_days": current, "longest_days": longest, "week": week}
