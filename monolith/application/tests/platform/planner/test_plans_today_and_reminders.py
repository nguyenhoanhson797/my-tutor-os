from contextlib import contextmanager
from datetime import timedelta
from uuid import UUID
from zoneinfo import ZoneInfo

from sqlalchemy import event

from mytutoros.platform.identity.models import utcnow
from mytutoros.platform.notifications import service as notifications
from mytutoros.platform.planner import service

ZONE = "Pacific/Auckland"


def _accepted_today(db):
    """Accept a plan with one 30-minute slot today in the learner's zone. Returns that date."""
    session, actor, _, enrollment, *_rest = db
    target = db[-1]
    today = utcnow().astimezone(ZoneInfo(ZONE)).date()
    service.profile(session, actor, {"availability": [], "preferences": {"time_zone": ZONE}}, 1)
    goal = service.create_goal(
        session,
        actor,
        {"title": "Learn", "enrollment_id": enrollment, "target_date": target, "priority": 1},
    )
    plan = service.propose_plan(
        session, actor, UUID(goal["id"]), [{"date": today.isoformat(), "minutes": 30}]
    )
    service.accept_plan(session, actor, UUID(plan["id"]), 1, "accept-today")
    return today


def test_plans_today_lists_only_accepted_items_for_the_learners_local_day(planner_db):
    session, actor, *_ = planner_db
    today = _accepted_today(planner_db)
    items = service.plans_today(session, actor)
    assert [(item["date"], item["title"], item["minutes"], item["kind"]) for item in items] == [
        (today.isoformat(), "Lesson", 20, "lesson")
    ]
    assert items[0]["plan_id"]
    # Three days later the same plan has nothing due.
    assert service.plans_today(session, actor, now=utcnow() + timedelta(days=3)) == []


def test_plans_today_hides_proposals_that_were_never_accepted(planner_db):
    session, actor, _, enrollment, *_rest = planner_db
    today = utcnow().astimezone(ZoneInfo(ZONE)).date()
    goal = service.create_goal(
        session,
        actor,
        {
            "title": "Draft",
            "enrollment_id": enrollment,
            "target_date": planner_db[-1],
            "priority": 1,
        },
    )
    service.propose_plan(
        session, actor, UUID(goal["id"]), [{"date": today.isoformat(), "minutes": 30}]
    )
    assert service.plans_today(session, actor) == []


def test_plan_reminder_is_one_notification_per_learner_day(planner_db):
    session, actor, outsider, *_rest = planner_db
    today = _accepted_today(planner_db)
    first = service.remind_plan_day(session, actor.tenant_id, actor.user_id, today)
    again = service.remind_plan_day(session, actor.tenant_id, actor.user_id, today)
    assert first is not None and again["id"] == first["id"]
    rows = notifications.list_notifications(session, actor)["items"]
    assert [row["kind"] for row in rows] == ["plan_reminder"]
    assert notifications.list_notifications(session, outsider)["items"] == []


def test_plan_reminder_is_skipped_when_nothing_is_due(planner_db):
    session, actor, *_rest = planner_db
    _accepted_today(planner_db)
    quiet_day = utcnow().date() - timedelta(days=30)
    assert service.remind_plan_day(session, actor.tenant_id, actor.user_id, quiet_day) is None
    assert notifications.list_notifications(session, actor)["items"] == []


@contextmanager
def statements_on(session):
    """Every SQL statement the session's engine executes inside the block."""
    seen = []
    engine = session.get_bind().engine

    def record(_conn, _cursor, statement, _parameters, _context, _executemany):
        seen.append(" ".join(statement.split()))

    event.listen(engine, "before_cursor_execute", record)
    try:
        yield seen
    finally:
        event.remove(engine, "before_cursor_execute", record)


def test_plans_today_reads_goals_and_enrollments_for_the_page(planner_db):
    """The goal and enrollment behind accepted plans are fetched once, not once per plan.

    On the N+1 shape every plan ran its own goal lookup (``owned``) and its own enrollment
    lookup (``_enrollment``), and re-authorized the same release each time.
    """
    session, actor, *_rest = planner_db
    _accepted_today(planner_db)
    with statements_on(session) as seen:
        items = service.plans_today(session, actor)
    assert items
    goal_reads = [item for item in seen if "FROM platform_goals" in item]
    enrollment_reads = [item for item in seen if "FROM platform_learning_enrollments" in item]
    assert len(goal_reads) == 1 and "IN (" in goal_reads[0], goal_reads
    assert len(enrollment_reads) == 1 and "IN (" in enrollment_reads[0], enrollment_reads
