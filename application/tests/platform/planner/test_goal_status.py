from datetime import timedelta
from uuid import UUID

from mytutoros.platform.identity.models import utcnow
from mytutoros.platform.learning import service as learning
from mytutoros.platform.planner import service
from mytutoros.platform.planner.models import Goal


def test_goal_reports_status_and_lesson_progress(planner_db):
    session, actor, _, enrollment, lesson, block, day = planner_db
    goal = service.create_goal(
        session,
        actor,
        {"title": "Learn", "enrollment_id": enrollment, "target_date": day, "priority": 1},
    )
    assert goal["status"] == "active"
    assert goal["progress"] == {"done": 0, "total": 1}

    late = service.create_goal(
        session,
        actor,
        {"title": "Late", "enrollment_id": enrollment, "target_date": day, "priority": 1},
    )
    session.get(Goal, UUID(late["id"])).target_date = utcnow().date() - timedelta(days=1)
    session.flush()
    listed = {row["id"]: row for row in service.list_owned(session, actor, Goal)["items"]}
    assert listed[late["id"]]["status"] == "overdue"
    assert listed[goal["id"]]["status"] == "active"

    learning.submit_attempt(session, actor, enrollment, lesson, block, {"value": True}, "a1")
    learning.save_progress(
        session,
        actor,
        enrollment,
        lesson,
        {"completed_block_ids": [str(block)], "resume_block_id": None, "practice_state": {}},
        "p1",
    )
    listed = {row["id"]: row for row in service.list_owned(session, actor, Goal)["items"]}
    assert listed[goal["id"]]["status"] == "completed"
    assert listed[goal["id"]]["progress"] == {"done": 1, "total": 1}
    assert listed[late["id"]]["status"] == "completed"
