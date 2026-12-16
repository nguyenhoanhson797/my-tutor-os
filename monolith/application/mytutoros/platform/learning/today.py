"""GET /me/today: the learner's home dashboard as one read.

Each panel calls the same service the standalone route calls, so shapes, limits,
auth checks and empty semantics cannot drift. Every key is always present. A panel
that raises is answered as None (never a 500 for the whole page), and releases are
batch-resolved through courses.reader_releases so release queries stay O(1).
"""

import logging

from mytutoros.platform.planner.models import Goal

from . import activity
from . import service as learning_service

logger = logging.getLogger(__name__)


def _panel(name, read):
    try:
        return read()
    except Exception as error:  # one sick domain must not take down the dashboard
        logger.warning("today aggregate panel %s failed: %s", name, type(error).__name__)
        return None


def _releases(session, actor, enrollments):
    try:
        if not enrollments:
            return {}
        from mytutoros.platform.courses.service import reader_releases

        ids = {item["release_id"] for item in enrollments.get("items", ())}
        if not ids:
            return {}
        views, _unreadable = reader_releases(session, actor, ids)
        return {str(release_id): view for release_id, view in views.items()}
    except Exception as error:
        logger.warning("today aggregate releases failed: %s", type(error).__name__)
        return {}


def today(session, actor):
    from mytutoros.platform.catalog import service as catalog_service
    from mytutoros.platform.courses import service as courses_service
    from mytutoros.platform.identity.service import actor_resolution_cache
    from mytutoros.platform.mastery import service as mastery_service
    from mytutoros.platform.planner import service as planner_service

    with actor_resolution_cache(session):
        streak = _panel("streak", lambda: activity.streak(session, actor))
        plan = _panel("plan", lambda: planner_service.plans_today(session, actor))
        enrollments = _panel(
            "enrollments",
            lambda: learning_service.list_enrollments(session, actor, limit=100, summary=True),
        )
        mastery = _panel("mastery", lambda: mastery_service.topics(session, actor))
        goals = _panel(
            "goals",
            lambda: planner_service.list_owned(session, actor, Goal, limit=100),
        )
        recommendations = _panel(
            "recommendations", lambda: activity.recommendations(session, actor)
        )
        courses = _panel(
            "courses",
            lambda: courses_service.list_accessible_courses(session, actor, limit=100),
        )
        profile = _panel("profile", lambda: planner_service.profile(session, actor))
        ratings = _panel("ratings", lambda: catalog_service.search(session, actor, limit=100))
        releases = _releases(session, actor, enrollments)
    return {
        "streak": streak,
        "plan": plan,
        "enrollments": enrollments,
        "mastery": mastery,
        "goals": goals,
        "recommendations": recommendations,
        "courses": courses,
        "profile": profile,
        "ratings": ratings,
        "releases": releases,
    }
