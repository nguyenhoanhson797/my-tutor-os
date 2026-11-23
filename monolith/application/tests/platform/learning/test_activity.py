from datetime import datetime, timedelta, timezone

from sqlalchemy import func, select

from mytutoros.platform.learning import activity
from mytutoros.platform.learning import service as learning
from mytutoros.platform.learning.models import LearningActivity
from mytutoros.platform.planner.models import LearningProfile


def activity_rows(session):
    return session.scalars(select(LearningActivity).order_by(LearningActivity.occurred_at)).all()


def test_attempt_and_completed_block_each_write_one_activity_row(learner_db):
    session, actor, _, enrollment, lesson, block, _ = learner_db
    learning.submit_attempt(session, actor, enrollment, lesson, block, {"value": True}, "a1")
    rows = activity_rows(session)
    assert [row.kind for row in rows] == ["attempt"]
    assert rows[0].learner_id == actor.user_id and rows[0].enrollment_id == enrollment

    learning.save_progress(
        session,
        actor,
        enrollment,
        lesson,
        {"completed_block_ids": [str(block)], "resume_block_id": None, "practice_state": {}},
        "p1",
    )
    assert [row.kind for row in activity_rows(session)] == ["attempt", "block"]


def test_resaving_progress_and_opening_a_lesson_write_no_activity(learner_db):
    session, actor, _, enrollment, lesson, block, _ = learner_db
    learning.submit_attempt(session, actor, enrollment, lesson, block, {"value": True}, "a1")
    update = {"completed_block_ids": [str(block)], "resume_block_id": None, "practice_state": {}}
    learning.save_progress(session, actor, enrollment, lesson, update, "p1")
    before = session.scalar(select(func.count()).select_from(LearningActivity))
    learning.get_lesson(session, actor, enrollment, lesson)
    learning.save_progress(session, actor, enrollment, lesson, update, "p2")
    assert session.scalar(select(func.count()).select_from(LearningActivity)) == before


def test_streak_counts_consecutive_days_in_the_learners_time_zone(learner_db):
    session, actor, _, enrollment, *_ = learner_db
    session.add(
        LearningProfile(
            tenant_id=actor.tenant_id,
            user_id=actor.user_id,
            preferences={"time_zone": "Pacific/Auckland"},
        )
    )
    now = datetime(2026, 11, 3, 12, 0, tzinfo=timezone.utc)  # 1:00 on 4 Nov in Auckland
    for days_ago in (0, 1, 3):
        session.add(
            LearningActivity(
                tenant_id=actor.tenant_id,
                learner_id=actor.user_id,
                enrollment_id=enrollment,
                kind="attempt",
                occurred_at=now - timedelta(days=days_ago),
            )
        )
    session.flush()
    result = activity.streak(session, actor, now=now)
    assert result["current_days"] == 2
    assert result["longest_days"] == 2
    assert result["week"][-1] == {"date": "2026-11-04", "active": True}
    assert result["week"][-2] == {"date": "2026-11-03", "active": True}
    assert result["week"][-3] == {"date": "2026-11-02", "active": False}
    assert result["week"][-4] == {"date": "2026-11-01", "active": True}
    assert len(result["week"]) == 7


def test_streak_ignores_activity_older_than_the_lookback_window(learner_db):
    session, actor, _, enrollment, *_ = learner_db
    now = datetime(2026, 11, 3, 12, 0, tzinfo=timezone.utc)
    for days_ago in (125, 126):
        session.add(
            LearningActivity(
                tenant_id=actor.tenant_id,
                learner_id=actor.user_id,
                enrollment_id=enrollment,
                kind="block",
                occurred_at=now - timedelta(days=days_ago),
            )
        )
    session.flush()
    result = activity.streak(session, actor, now=now)
    assert result["current_days"] == 0
    assert result["longest_days"] == 0


def test_streak_is_private_to_the_learner(learner_db):
    session, actor, outsider, enrollment, lesson, block, _ = learner_db
    learning.submit_attempt(session, actor, enrollment, lesson, block, {"value": True}, "a1")
    assert activity.streak(session, actor)["current_days"] == 1
    outsider_view = activity.streak(session, outsider)
    assert outsider_view["current_days"] == 0
    assert outsider_view["longest_days"] == 0
    assert not any(day["active"] for day in outsider_view["week"])
