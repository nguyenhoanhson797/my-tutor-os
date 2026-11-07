"""Onboarding: the learner's state, pace written to the planner profile, and the tutor lead level."""

from datetime import date, timedelta

from fastapi.testclient import TestClient
import pytest
from sqlalchemy import func, select

from mytutoros.platform.errors import PlatformError
from mytutoros.platform.identity.models import utcnow
from mytutoros.platform.memory import onboarding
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

MON_WED_FRI = [0, 2, 4]


def _weekday(iso):
    return date.fromisoformat(iso).weekday()


def _preference_rows(session):
    return session.scalar(select(func.count()).select_from(MemoryPreference))


def _finish(session, actor, state="done", pace=None, tutor_lead=None):
    return onboarding.finish_onboarding(
        session, actor, state=state, pace=pace, tutor_lead=tutor_lead
    )


def test_a_new_learner_reads_null_without_a_row_and_learners_stay_separate(planner_db):
    session, actor, outsider, *_ = planner_db
    assert onboarding.onboarding_view(session, actor) == {"state": None, "tutor_lead": None}
    assert _preference_rows(session) == 0
    _finish(session, actor, "skipped")
    assert onboarding.onboarding_view(session, actor)["state"] == "skipped"
    assert onboarding.onboarding_view(session, outsider) == {"state": None, "tutor_lead": None}


def test_done_with_a_pace_writes_twelve_weeks_on_the_chosen_weekdays(planner_db):
    session, actor, *_ = planner_db
    result = _finish(session, actor, pace={"minutes": 30, "weekdays": MON_WED_FRI})
    assert result["state"] == "done"
    availability = planner.profile(session, actor)["availability"]
    today = utcnow().date()
    dates = [item["date"] for item in availability]
    assert dates == sorted(set(dates))
    assert {item["minutes"] for item in availability} == {30}
    assert {_weekday(value) for value in dates} == set(MON_WED_FRI)
    assert all(value >= today.isoformat() for value in dates)
    assert dates[-1] <= (today + timedelta(days=onboarding.PACE_WEEKS * 7)).isoformat()
    # Eighty-four days hold each weekday exactly twelve times.
    assert len(dates) == 3 * onboarding.PACE_WEEKS


def test_done_keeps_profile_preferences_sets_the_lead_level_and_bumps_revision_once(planner_db):
    session, actor, *_ = planner_db
    saved = planner.profile(session, actor)
    planner.profile(
        session,
        actor,
        {"availability": [], "preferences": {"time_zone": "Europe/Berlin"}},
        saved["revision"],
    )
    before = planner.profile(session, actor)["revision"]
    result = _finish(session, actor, tutor_lead="kick_off_each_lesson")
    after = planner.profile(session, actor)
    assert result == {"state": "done", "tutor_lead": "kick_off_each_lesson"}
    assert after["preferences"] == {
        "time_zone": "Europe/Berlin",
        "tutor_lead": "kick_off_each_lesson",
    }
    assert after["revision"] == before + 1
    assert onboarding.onboarding_view(session, actor)["tutor_lead"] == "kick_off_each_lesson"


def test_finishing_twice_replaces_the_schedule_and_a_skipped_learner_can_finish_later(planner_db):
    session, actor, *_ = planner_db
    _finish(session, actor, "skipped")
    _finish(session, actor, pace={"minutes": 30, "weekdays": MON_WED_FRI})
    _finish(session, actor, pace={"minutes": 45, "weekdays": [5, 6]})
    availability = planner.profile(session, actor)["availability"]
    dates = [item["date"] for item in availability]
    assert len(dates) == len(set(dates))
    assert {_weekday(value) for value in dates} == {5, 6}
    assert {item["minutes"] for item in availability} == {45}
    assert onboarding.onboarding_view(session, actor)["state"] == "done"
    assert _preference_rows(session) == 1


def test_onboarding_settings_work_with_personalization_off(planner_db):
    session, actor, *_ = planner_db
    memory.preferences(session, actor, False)
    result = _finish(
        session, actor, pace={"minutes": 20, "weekdays": [1]}, tutor_lead="only_when_asked"
    )
    assert result == {"state": "done", "tutor_lead": "only_when_asked"}
    assert planner.profile(session, actor)["availability"]
    assert memory.preferences(session, actor)["personalization"] is False


@pytest.mark.parametrize(
    "arguments",
    [
        {"state": "skipped", "pace": {"minutes": 30, "weekdays": [0]}},
        {"state": "skipped", "tutor_lead": "only_when_asked"},
        {"state": "later"},
        {"pace": {"minutes": 4, "weekdays": [0]}},
        {"pace": {"minutes": 481, "weekdays": [0]}},
        {"pace": {"minutes": 30, "weekdays": []}},
        {"pace": {"minutes": 30, "weekdays": [7]}},
        {"pace": {"minutes": 30, "weekdays": [1, 1]}},
        {"tutor_lead": "whenever"},
    ],
)
def test_finish_rejects_bad_input_and_changes_nothing(planner_db, arguments):
    session, actor, *_ = planner_db
    with pytest.raises(PlatformError) as error:
        _finish(session, actor, **arguments)
    assert error.value.code == "validation_error"
    assert onboarding.onboarding_view(session, actor)["state"] is None
    assert planner.profile(session, actor)["availability"] == []


def test_the_routes_need_a_session_and_a_csrf_token(planner_db, pg_factory, tmp_path):
    app, email, *_ = limits_route_app(
        planner_db, pg_factory, tmp_path, verified=True, limiter=_CountingLimiter()
    )
    with TestClient(app) as anonymous:
        assert anonymous.get("/api/v1/onboarding").status_code == 401
        assert (
            anonymous.put(
                "/api/v1/onboarding", json={"state": "skipped"}, headers=ORIGIN
            ).status_code
            == 401
        )
    with TestClient(app) as learner:
        limits_login(learner, email)
        refused = learner.put("/api/v1/onboarding", json={"state": "skipped"}, headers=ORIGIN)
        assert refused.status_code == 403
        assert learner.get("/api/v1/onboarding").json()["state"] is None


def test_the_routes_validate_the_body_and_round_trip(planner_db, pg_factory, tmp_path):
    app, email, *_ = limits_route_app(
        planner_db, pg_factory, tmp_path, verified=True, limiter=_CountingLimiter()
    )
    with TestClient(app) as learner:
        limits_login(learner, email)
        csrf = learner.get("/api/v1/auth/session").json()["csrf_token"]
        headers = {**ORIGIN, "X-CSRF-Token": csrf}
        assert learner.get("/api/v1/onboarding").json() == {"state": None, "tutor_lead": None}
        for body in (
            {"state": "skipped", "pace": {"minutes": 30, "weekdays": [0]}},
            {"state": "done", "pace": {"minutes": 30, "weekdays": [7]}},
            {"state": "done", "pace": {"minutes": 30, "weekdays": []}},
            {"state": "done", "pace": {"minutes": 4, "weekdays": [0]}},
            {"state": "done", "tutor_lead": "whenever"},
            {"state": "done", "surprise": True},
        ):
            assert learner.put("/api/v1/onboarding", json=body, headers=headers).status_code == 422
        saved = learner.put(
            "/api/v1/onboarding",
            json={
                "state": "done",
                "pace": {"minutes": 30, "weekdays": MON_WED_FRI},
                "tutor_lead": "kick_off_each_lesson",
            },
            headers=headers,
        )
        assert saved.status_code == 200, saved.text
        assert saved.json() == {"state": "done", "tutor_lead": "kick_off_each_lesson"}
        assert learner.get("/api/v1/onboarding").json() == saved.json()
        profile = learner.get("/api/v1/learning-profile").json()
        assert profile["preferences"]["tutor_lead"] == "kick_off_each_lesson"
        assert len(profile["availability"]) == 36
