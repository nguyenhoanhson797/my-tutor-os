"""Lesson settings: the view a lesson opens in and the tutor lead level, kept with the profile."""

from fastapi.testclient import TestClient
import pytest
from sqlalchemy import func, select

from mytutoros.platform.errors import PlatformError
from mytutoros.platform.memory import lesson_settings, onboarding
from mytutoros.platform.memory import service as memory
from mytutoros.platform.memory.models import MemoryPreference
from mytutoros.platform.planner import service as planner
from tests.platform.agent.test_limits import (
    ORIGIN,
    _CountingLimiter,
)
from tests.platform.agent.test_limits import (
    _login as limits_login,
)
from tests.platform.agent.test_limits import (
    _route_app as limits_route_app,
)

DEFAULTS = {"view": "lesson", "lead": "kick_off_each_lesson"}


def test_a_new_learner_reads_the_lesson_page_and_kick_off_without_a_row(planner_db):
    session, actor, *_ = planner_db
    assert lesson_settings.settings_view(session, actor) == DEFAULTS
    assert session.scalar(select(func.count()).select_from(MemoryPreference)) == 0


def test_the_lead_level_onboarding_saved_is_the_default_lead(planner_db):
    session, actor, *_ = planner_db
    onboarding.finish_onboarding(session, actor, state="done", tutor_lead="only_when_asked")
    assert lesson_settings.settings_view(session, actor) == {
        "view": "lesson",
        "lead": "only_when_asked",
    }


def test_view_and_lead_save_independently_and_both_survive(planner_db):
    session, actor, *_ = planner_db
    lesson_settings.save_settings(session, actor, view="tutor")
    result = lesson_settings.save_settings(session, actor, lead="lead_every_section")
    assert result == {"view": "tutor", "lead": "lead_every_section"}
    assert lesson_settings.settings_view(session, actor) == result


def test_saving_keeps_other_preferences_and_a_later_onboarding_write_keeps_the_view(planner_db):
    session, actor, *_ = planner_db
    saved = planner.profile(session, actor)
    planner.profile(
        session,
        actor,
        {"availability": [], "preferences": {"time_zone": "UTC"}},
        saved["revision"],
    )
    lesson_settings.save_settings(session, actor, view="tutor", lead="only_when_asked")
    preferences = planner.profile(session, actor)["preferences"]
    assert preferences["time_zone"] == "UTC"
    assert preferences["lesson_view"] == "tutor"
    onboarding.finish_onboarding(session, actor, state="done", tutor_lead="lead_every_section")
    assert lesson_settings.settings_view(session, actor) == {
        "view": "tutor",
        "lead": "lead_every_section",
    }


@pytest.mark.parametrize(
    "arguments",
    [{}, {"view": "chat"}, {"lead": "whenever"}, {"view": None, "lead": None}],
)
def test_bad_or_empty_input_is_a_validation_error_and_changes_nothing(planner_db, arguments):
    session, actor, *_ = planner_db
    with pytest.raises(PlatformError) as error:
        lesson_settings.save_settings(session, actor, **arguments)
    assert error.value.code == "validation_error"
    assert lesson_settings.settings_view(session, actor) == DEFAULTS


def test_settings_work_with_personalization_off(planner_db):
    session, actor, *_ = planner_db
    memory.preferences(session, actor, False)
    result = lesson_settings.save_settings(session, actor, view="tutor", lead="only_when_asked")
    assert result == {"view": "tutor", "lead": "only_when_asked"}
    assert lesson_settings.settings_view(session, actor) == result


def test_each_learner_has_their_own_settings(planner_db):
    session, actor, outsider, *_ = planner_db
    lesson_settings.save_settings(session, actor, view="tutor")
    assert lesson_settings.settings_view(session, outsider) == DEFAULTS


def test_the_routes_need_a_session_and_a_csrf_token(planner_db, pg_factory, tmp_path):
    app, email, *_ = limits_route_app(
        planner_db, pg_factory, tmp_path, verified=True, limiter=_CountingLimiter()
    )
    with TestClient(app) as anonymous:
        assert anonymous.get("/api/v1/lesson-settings").status_code == 401
        assert (
            anonymous.put(
                "/api/v1/lesson-settings", json={"view": "tutor"}, headers=ORIGIN
            ).status_code
            == 401
        )
    with TestClient(app) as learner:
        limits_login(learner, email)
        refused = learner.put("/api/v1/lesson-settings", json={"view": "tutor"}, headers=ORIGIN)
        assert refused.status_code == 403
        assert learner.get("/api/v1/lesson-settings").json() == DEFAULTS


def test_the_routes_validate_the_body_and_round_trip(planner_db, pg_factory, tmp_path):
    app, email, *_ = limits_route_app(
        planner_db, pg_factory, tmp_path, verified=True, limiter=_CountingLimiter()
    )
    with TestClient(app) as learner:
        limits_login(learner, email)
        csrf = learner.get("/api/v1/auth/session").json()["csrf_token"]
        headers = {**ORIGIN, "X-CSRF-Token": csrf}
        assert learner.get("/api/v1/lesson-settings").json() == DEFAULTS
        for body in ({}, {"view": "chat"}, {"lead": "whenever"}, {"view": "tutor", "x": 1}):
            assert (
                learner.put("/api/v1/lesson-settings", json=body, headers=headers).status_code
                == 422
            )
        first = learner.put("/api/v1/lesson-settings", json={"view": "tutor"}, headers=headers)
        assert first.status_code == 200, first.text
        second = learner.put(
            "/api/v1/lesson-settings", json={"lead": "only_when_asked"}, headers=headers
        )
        assert second.json() == {"view": "tutor", "lead": "only_when_asked"}
        assert learner.get("/api/v1/lesson-settings").json() == second.json()
        profile = learner.get("/api/v1/learning-profile").json()
        assert profile["preferences"]["lesson_view"] == "tutor"
