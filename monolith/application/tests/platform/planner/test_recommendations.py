from datetime import timedelta
from uuid import UUID, uuid4

from mytutoros.platform.courses import service as courses
from mytutoros.platform.identity.models import utcnow
from mytutoros.platform.learning import activity
from mytutoros.platform.planner import service
from mytutoros.platform.planner.models import LearningPlan
from mytutoros.platform.sharing.models import CourseGrant


def test_recommendations_order_reviews_then_lessons_then_shared_courses(planner_db):
    session, actor, outsider, enrollment, lesson, _block, day = planner_db
    today = utcnow().date()
    goal = service.create_goal(
        session,
        actor,
        {"title": "Learn", "enrollment_id": enrollment, "target_date": day, "priority": 1},
    )
    plan = service.propose_plan(
        session, actor, UUID(goal["id"]), [{"date": today.isoformat(), "minutes": 30}]
    )
    service.accept_plan(session, actor, UUID(plan["id"]), 1, "accept")

    # A review that fell due yesterday, written into the accepted schedule.
    row = session.get(LearningPlan, UUID(plan["id"]))
    schedule = dict(row.schedule)
    schedule["items"] = schedule["items"] + [
        {
            "lesson_id": str(lesson),
            "title": "Review",
            "date": (today - timedelta(days=1)).isoformat(),
            "minutes": 10,
            "kind": "review",
            "status": "scheduled",
            "rationale": "Optional spaced review after a recent assessment.",
            "evidence_ids": [],
        }
    ]
    row.schedule = schedule
    session.flush()

    # A course the outsider made and shared with this learner through a user grant.
    shared = courses.create_course(
        session,
        outsider,
        {
            "title": "Shared course",
            "modules": [{"id": str(uuid4()), "title": "M", "position": 0, "lessons": []}],
        },
    )
    session.add(
        CourseGrant(
            course_id=UUID(shared["id"]),
            source_tenant_id=outsider.tenant_id,
            created_by=outsider.user_id,
            scope="user",
            target_id=actor.user_id,
            actions=["course.read", "release.read"],
        )
    )
    session.flush()

    recommendations = activity.recommendations(session, actor)
    assert recommendations == [
        {
            "kind": "review",
            "ref": str(lesson),
            "reason": "Optional spaced review after a recent assessment.",
        },
        {"kind": "lesson", "ref": str(lesson), "reason": "Continue Lesson"},
        {"kind": "course", "ref": shared["id"], "reason": "Shared with you"},
    ]
