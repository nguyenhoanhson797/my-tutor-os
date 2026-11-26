from copy import deepcopy
from datetime import date
from uuid import UUID

from sqlalchemy import select, text

from mytutoros.platform.context import ResolvedResource, ResourceRef
from mytutoros.platform.errors import PlatformError
from mytutoros.platform.events.outbox import request_digest
from mytutoros.platform.identity.models import utcnow
from mytutoros.platform.identity.service import actor_for_user
from mytutoros.platform.learning.activity import time_zone
from mytutoros.platform.learning.service import _enrollment, _lessons, _release
from mytutoros.platform.notifications.service import notify

from .models import Goal, LearningPlan, LearningProfile, PlanCommand
from .schedule import build_schedule


def current(session, actor):
    return actor_for_user(session, actor.user_id, actor.tenant_id, actor.session_id)


def owned(session, actor, model, record_id, lock=False):
    current(session, actor)
    query = select(model).where(
        model.id == record_id, model.tenant_id == actor.tenant_id, model.user_id == actor.user_id
    )
    row = session.scalar(query.with_for_update() if lock else query)
    if row is None:
        raise PlatformError("not_found")
    return row


def view(row):
    from datetime import datetime

    return {
        column.name: (
            value.isoformat()
            if isinstance(value, (date, datetime))
            else str(value)
            if isinstance(value, UUID)
            else value
        )
        for column in row.__table__.columns
        if (value := getattr(row, column.name)) is not None
    }


def goal_view(session, actor, row):
    """Goal with status and lesson progress from its enrollment. Completion beats overdue."""
    enrollment = _enrollment(session, actor, row.enrollment_id)
    total = len(_lessons(_release(session, actor, enrollment.release_id)))
    done = len(enrollment.completed_lesson_ids or [])
    if total and done >= total:
        status = "completed"
    elif row.target_date < utcnow().date():
        status = "overdue"
    else:
        status = "active"
    return view(row) | {"status": status, "progress": {"done": done, "total": total}}


def list_owned(session, actor, model, limit=25, cursor=None):
    current(session, actor)
    import base64

    if not 1 <= limit <= 100:
        raise PlatformError("validation_error")
    query = (
        select(model)
        .where(model.tenant_id == actor.tenant_id, model.user_id == actor.user_id)
        .order_by(model.id)
        .limit(limit + 1)
    )
    if cursor:
        try:
            after = UUID(base64.urlsafe_b64decode(cursor + "=" * (-len(cursor) % 4)).decode())
        except (ValueError, UnicodeError):
            raise PlatformError("validation_error", "Invalid cursor") from None
        query = query.where(model.id > after)
    rows = list(session.scalars(query))
    next_cursor = (
        base64.urlsafe_b64encode(str(rows[limit - 1].id).encode()).decode().rstrip("=")
        if len(rows) > limit
        else None
    )
    items = []
    for row in rows[:limit]:
        if model in (Goal, LearningPlan):
            goal = row if model is Goal else owned(session, actor, Goal, row.goal_id)
            try:
                _enrollment(session, actor, goal.enrollment_id)
            except PlatformError as error:
                if error.code in {"not_found", "forbidden"}:
                    continue
                raise
        items.append(goal_view(session, actor, row) if model is Goal else view(row))
    return {"items": items, "next_cursor": next_cursor}


def revision(row, expected):
    if expected != row.revision:
        raise PlatformError("revision_conflict")


def create_goal(session, actor, data):
    current(session, actor)
    _enrollment(session, actor, data["enrollment_id"])
    if data["target_date"] < utcnow().date():
        raise PlatformError("validation_error", "Target date is in the past")
    row = Goal(tenant_id=actor.tenant_id, user_id=actor.user_id, **data)
    session.add(row)
    session.flush()
    return goal_view(session, actor, row)


def edit_goal(session, actor, goal_id, expected, data):
    row = owned(session, actor, Goal, goal_id, True)
    revision(row, expected)
    if data.get("target_date") and data["target_date"] < utcnow().date():
        raise PlatformError("validation_error")
    for key, value in data.items():
        setattr(row, key, value)
    row.revision += 1
    session.flush()
    return goal_view(session, actor, row)


def profile(session, actor, data=None, expected=None):
    current(session, actor)
    # Serialize first-time profile/preference creation with other private writes.
    session.execute(
        text("SELECT pg_advisory_xact_lock(hashtextextended(:scope, 0))"),
        {"scope": f"planner:{actor.tenant_id}:{actor.user_id}"},
    )
    row = session.scalar(
        select(LearningProfile).where(
            LearningProfile.tenant_id == actor.tenant_id, LearningProfile.user_id == actor.user_id
        )
    )
    if row is None:
        row = LearningProfile(tenant_id=actor.tenant_id, user_id=actor.user_id)
        session.add(row)
        session.flush()
    if data is not None:
        revision(row, expected)
        row.availability = data["availability"]
        row.preferences = data["preferences"]
        row.revision += 1
        session.flush()
    return view(row)


def propose_plan(session, actor, goal_id, availability):
    goal = owned(session, actor, Goal, goal_id, True)
    enrollment = _enrollment(session, actor, goal.enrollment_id)
    release = _release(session, actor, enrollment.release_id)
    outline = release.model_dump(mode="json") if hasattr(release, "model_dump") else release
    lessons = [
        lesson
        for module in sorted(outline["modules"], key=lambda x: x["position"])
        for lesson in sorted(module["lessons"], key=lambda x: x["position"])
    ]
    saved_profile = profile(session, actor)
    availability = availability or saved_profile["availability"]
    if any(date.fromisoformat(x["date"]) < utcnow().date() for x in availability):
        raise PlatformError("validation_error", "Availability must not be in the past")
    from mytutoros.platform.mastery.service import review_proposals
    from mytutoros.platform.memory.service import personalization_enabled

    reviews = (
        review_proposals(session, actor, enrollment.id)
        if personalization_enabled(session, actor)
        else []
    )
    schedule = build_schedule(
        lessons, availability, set(enrollment.completed_lesson_ids), goal.target_date, reviews
    )
    schedule["availability"] = availability
    schedule["release_id"] = str(enrollment.release_id)
    schedule["rationale"] = (
        "Pinned course sequence, completed history, prerequisite IDs and your explicit availability. No model was used."
    )
    schedule["goal_priority"] = goal.priority
    schedule["personalization"] = personalization_enabled(session, actor)
    row = LearningPlan(
        tenant_id=actor.tenant_id,
        user_id=actor.user_id,
        goal_id=goal.id,
        goal_revision=goal.revision,
        schedule=schedule,
    )
    session.add(row)
    session.flush()
    return view(row)


def accept_plan(session, actor, plan_id, expected, idempotency_key):
    if not idempotency_key or len(idempotency_key) > 128:
        raise PlatformError("validation_error", "Idempotency-Key is required")
    current(session, actor)
    session.execute(
        text("SELECT pg_advisory_xact_lock(hashtextextended(:scope, 0))"),
        {"scope": f"planner:{actor.tenant_id}:{actor.user_id}"},
    )
    row = owned(session, actor, LearningPlan, plan_id, True)
    goal = owned(session, actor, Goal, row.goal_id)
    enrollment = _enrollment(session, actor, goal.enrollment_id)
    digest = request_digest([plan_id, expected])
    previous = session.scalar(
        select(PlanCommand).where(
            PlanCommand.tenant_id == actor.tenant_id,
            PlanCommand.user_id == actor.user_id,
            PlanCommand.operation == "accept",
            PlanCommand.idempotency_key == idempotency_key,
        )
    )
    if previous:
        if previous.request_digest != digest:
            raise PlatformError("idempotency_conflict")
        return previous.result
    revision(row, expected)
    if (
        row.state != "proposed"
        or row.goal_revision != goal.revision
        or row.schedule["release_id"] != str(enrollment.release_id)
    ):
        raise PlatformError("conflict", "Proposal is no longer current; request another proposal")
    row.state = "accepted"
    row.accepted_at = utcnow()
    row.revision += 1
    session.flush()
    result = view(row)
    session.add(
        PlanCommand(
            tenant_id=actor.tenant_id,
            user_id=actor.user_id,
            operation="accept",
            idempotency_key=idempotency_key,
            request_digest=digest,
            result=result,
        )
    )
    session.flush()
    return result


def edit_plan(session, actor, plan_id, expected, update):
    row = owned(session, actor, LearningPlan, plan_id, True)
    revision(row, expected)
    goal = owned(session, actor, Goal, row.goal_id)
    _enrollment(session, actor, goal.enrollment_id)
    schedule = deepcopy(row.schedule)
    if update["item_index"] >= len(schedule["items"]):
        raise PlatformError("validation_error")
    item = schedule["items"][update["item_index"]]
    action = update["action"]
    if action == "skip":
        item["status"] = "skipped"
    else:
        if not update.get("date"):
            raise PlatformError("validation_error", "Choose a new date explicitly")
        item["date"] = update["date"].isoformat()
        if update.get("minutes"):
            item["minutes"] = update["minutes"]
        item["status"] = "snoozed" if action == "snooze" else "scheduled"
    capacities = {x["date"]: x["minutes"] for x in schedule["availability"]}
    active = [x for x in schedule["items"] if x["status"] != "skipped"]
    for candidate in active:
        day = candidate["date"]
        if (
            date.fromisoformat(day) > goal.target_date
            or date.fromisoformat(day) < utcnow().date()
            or sum(x["minutes"] for x in active if x["date"] == day) > capacities.get(day, 0)
        ):
            raise PlatformError("validation_error", "Edit exceeds availability or goal deadline")
        for prerequisite in candidate.get("prerequisites", []):
            prereq_items = [x for x in schedule["items"] if x["lesson_id"] == prerequisite]
            if prereq_items and (
                any(x["status"] == "skipped" for x in prereq_items)
                or max(x["date"] for x in prereq_items) > day
            ):
                raise PlatformError("validation_error", "Edit would violate a prerequisite")
    schedule["items"] = sorted(schedule["items"], key=lambda x: x["date"])
    row.schedule = schedule
    row.revision += 1
    session.flush()
    return view(row)


def _accepted_items(session, actor):
    """Yield (plan, item) for accepted plans whose course the caller can still read.

    One read for the plans, their goals, their enrollments and the releases: the per-plan
    goal and enrollment lookups were the N+1 behind /plans/today and /recommendations. Each
    release is still authorized individually; an unreadable one skips its plan as before.
    """
    from mytutoros.platform.courses import service as courses
    from mytutoros.platform.learning.models import Enrollment
    from mytutoros.platform.learning.service import check_owner

    current(session, actor)
    plans = session.scalars(
        select(LearningPlan).where(
            LearningPlan.tenant_id == actor.tenant_id,
            LearningPlan.user_id == actor.user_id,
            LearningPlan.state == "accepted",
        )
    ).all()
    if not plans:
        return
    goals = {
        goal.id: goal
        for goal in session.scalars(
            select(Goal).where(
                Goal.id.in_({plan.goal_id for plan in plans}),
                Goal.tenant_id == actor.tenant_id,
                Goal.user_id == actor.user_id,
            )
        )
    }
    enrollments = {}
    if goals:
        enrollments = {
            enrollment.id: enrollment
            for enrollment in session.scalars(
                select(Enrollment).where(
                    Enrollment.id.in_({goal.enrollment_id for goal in goals.values()})
                )
            )
        }
    outlines, unreadable = courses.reader_releases(
        session, actor, {enrollment.release_id for enrollment in enrollments.values()}
    )
    for plan in plans:
        goal = goals.get(plan.goal_id)
        if goal is None:
            # Same answer as owned(): the plan points at a goal this actor does not have.
            raise PlatformError("not_found")
        enrollment = enrollments.get(goal.enrollment_id)
        try:
            check_owner(actor, enrollment)
        except PlatformError as error:
            if error.code in {"not_found", "forbidden"}:
                continue
            raise
        if enrollment.release_id in unreadable or enrollment.release_id not in outlines:
            continue
        for item in plan.schedule["items"]:
            yield plan, item


def plans_today(session, actor, now=None):
    """Accepted plan items dated today in the learner's time zone. Skipped items are left out."""
    current(session, actor)
    today = (now or utcnow()).astimezone(time_zone(session, actor)).date().isoformat()
    return [
        {
            "plan_id": str(plan.id),
            "lesson_id": item["lesson_id"],
            "title": item["title"],
            "date": item["date"],
            "minutes": item["minutes"],
            "kind": item["kind"],
            "status": item["status"],
        }
        for plan, item in _accepted_items(session, actor)
        if item["date"] == today and item["status"] != "skipped"
    ]


def remind_plan_day(session, tenant_id, user_id, day):
    """One reminder per learner per plan day. Returns None when nothing is due that day.

    Nothing calls this yet. The jobs area owns the schedule that will run it.
    """
    due = [
        item
        for plan in session.scalars(
            select(LearningPlan).where(
                LearningPlan.tenant_id == tenant_id,
                LearningPlan.user_id == user_id,
                LearningPlan.state == "accepted",
            )
        )
        for item in plan.schedule["items"]
        if item["date"] == day.isoformat() and item["status"] != "skipped"
    ]
    if not due:
        return None
    minutes = sum(item["minutes"] for item in due)
    return notify(
        session,
        tenant_id,
        user_id,
        "plan_reminder",
        "Study plan for today",
        f"{len(due)} item(s), {minutes} minutes planned",
        {"type": "plan_day", "date": day.isoformat()},
        dedupe_key=f"plan-reminder:{day.isoformat()}",
    )


def resolve_goal(session, actor, resource_id):
    row = owned(session, actor, Goal, resource_id)
    _enrollment(session, actor, row.enrollment_id)
    return ResolvedResource(
        ResourceRef("goal", row.id, row.tenant_id, row.user_id),
        frozenset({"learning.read", "learning.write"}),
    )
