"""The server-side data behind the learner tools, all read under one actor.

Every function here takes the caller's actor and resolves its rows with the learning, paths and
mastery services: the tenant and learner id come from that actor, never from an argument, so a
tool argument can only name an id the actor already owns.

Two rules decide what is selected:

* reads never select a quiz key, an explanation, or a submitted response - a teach turn reports
  that an answer was right or wrong, never which one was right;
* the one write is ``learning.service.save_progress``, the same command the learner UI uses, so a
  step is recorded with the service's ownership, revision and idempotency checks and no raw row is
  written here.

The write is idempotent by construction: the idempotency key is a digest of what was asked, so a
repeated call returns the stored result instead of adding a second command.
"""

from __future__ import annotations

from uuid import UUID

from sqlalchemy import select

from mytutoros.platform.errors import PlatformError

# A plan is a few steps, not the whole course; every list here is capped so a tool result stays
# inside what a model can read in one turn.
MAX_ENROLLMENTS = 20
MAX_SCORES = 20
MAX_STEPS = 5
MAX_BLOCKS = 20
MAX_COURSES = 10
COURSE_SUMMARY_CHARS = 280

FEEDBACK_CORRECT = "Correct"
FEEDBACK_TRY_AGAIN = "Try again"


def _lessons(release):
    return [lesson for module in release["modules"] for lesson in module["lessons"]]


def _row_lesson(session, actor, row, lesson_id):
    """One lesson from the actor's pinned release, or None once it is gone."""
    from mytutoros.platform.learning.service import _lesson

    try:
        return _lesson(session, actor, row, lesson_id)
    except PlatformError:
        return None


def _own_enrollments(session, actor, enrollment_id=None):
    """The named enrollment, or this learner's own active ones, newest first."""
    from mytutoros.platform.learning.models import Enrollment
    from mytutoros.platform.learning.service import _enrollment

    if enrollment_id:
        return [_enrollment(session, actor, enrollment_id)]
    return list(
        session.scalars(
            select(Enrollment)
            .where(
                Enrollment.tenant_id == actor.tenant_id,
                Enrollment.learner_id == actor.user_id,
            )
            .order_by(Enrollment.created_at.desc())
            .limit(MAX_ENROLLMENTS)
        )
    )


def _scores(session, row):
    """Attempt outcomes for one enrollment: score only, never the response or the feedback.

    ``Attempt.feedback`` can carry the explanation a post-completion policy releases, so it is
    not selected at all. Nothing here is ordered by answer.
    """
    from mytutoros.platform.learning.models import Attempt

    statements = session.execute(
        select(
            Attempt.lesson_id,
            Attempt.block_id,
            Attempt.attempt_number,
            Attempt.score,
            Attempt.max_score,
            Attempt.passed,
            Attempt.submitted_at,
        )
        .where(Attempt.enrollment_id == row.id, Attempt.release_id == row.release_id)
        .order_by(Attempt.submitted_at.desc())
        .limit(MAX_SCORES)
    )
    return [
        {
            "lesson_id": str(item.lesson_id),
            "block_id": str(item.block_id),
            "attempt_number": item.attempt_number,
            "score": item.score,
            "max_score": item.max_score,
            "passed": item.passed,
            "submitted_at": item.submitted_at.isoformat(),
        }
        for item in statements
    ]


def read_progress(session, actor, enrollment_id=None):
    """The learner's own completions, current lesson and stored scores.

    A named enrollment is resolved through the learning service, so another learner's id or a
    cross-tenant id is ``not_found`` rather than an empty answer.
    """
    from mytutoros.platform.learning.service import _release, _summary

    items = []
    for row in _own_enrollments(session, actor, enrollment_id):
        try:
            release = _release(session, actor, row.release_id)
            summary = _summary(session, actor, row)
        except PlatformError as error:
            # A withdrawn release must not block the rest of the learner's own progress.
            if error.code in {"not_found", "forbidden"}:
                continue
            raise
        items.append(
            {
                "enrollment_id": str(row.id),
                "course_title": release.get("title"),
                "status": row.status,
                "percent": row.progress_percent,
                "completed_lesson_ids": [str(value) for value in row.completed_lesson_ids or []],
                "current_lesson_id": summary["current_lesson_id"],
                "current_lesson_title": summary["current_lesson_title"],
                "module_title": summary["module_title"],
                "last_activity_at": summary["last_activity_at"],
                "scores": _scores(session, row),
            }
        )
    return {"enrollments": items}


def today_plan(session, actor, limit=MAX_STEPS):
    """A short ordered plan: the learner's followed path first, then the lessons left behind.

    A lesson step names a lesson id from the pinned release the learner can read, so the plan can
    never point at a lesson that does not exist. A course step names a readable release in a
    followed path, taken from that release's own title, for a course not enrolled in yet.
    """
    from mytutoros.platform.learning.service import list_enrollments
    from mytutoros.platform.paths.service import next_courses

    limit = max(1, min(MAX_STEPS, int(limit or MAX_STEPS)))
    # ``list_enrollments`` returns the enrollment view, whose own key is ``id``.
    enrollments = {
        item["id"]: item
        for item in list_enrollments(session, actor, limit=MAX_ENROLLMENTS, summary=True)["items"]
    }
    steps, seen = [], set()
    for course in next_courses(session, actor, limit=2):
        current = enrollments.get(course["enrollment_id"])
        if (
            current is not None
            and current["status"] != "completed"
            and current["current_lesson_id"]
        ):
            if current["current_lesson_id"] in seen:
                continue
            seen.add(current["current_lesson_id"])
            steps.append(
                {
                    "kind": "lesson",
                    "enrollment_id": current["id"],
                    "lesson_id": current["current_lesson_id"],
                    "title": current["current_lesson_title"],
                    "reason": f"Next in your path {course['path_title']}",
                }
            )
        elif current is None:
            steps.append(
                {
                    "kind": "course",
                    "path_id": course["path_id"],
                    "path_title": course["path_title"],
                    "course_title": course["course_title"],
                    "reason": "The first course in your path you have not started",
                }
            )
        if len(steps) >= limit:
            return {"steps": steps[:limit]}
    for item in enrollments.values():
        if item["status"] == "completed" or not item["current_lesson_id"]:
            continue
        if item["current_lesson_id"] in seen:
            continue
        seen.add(item["current_lesson_id"])
        steps.append(
            {
                "kind": "lesson",
                "enrollment_id": item["id"],
                "lesson_id": item["current_lesson_id"],
                "title": item["current_lesson_title"],
                "reason": f"Continue {item['current_lesson_title']}",
            }
        )
        if len(steps) >= limit:
            break
    if not steps:
        return {
            "steps": [],
            "note": "Nothing is due today: no course is in progress and no path is followed.",
        }
    return {"steps": steps[:limit]}


def grade_one(session, actor, enrollment_id, lesson_id, block_id, response):
    """Grade one submitted answer against the protected block, then forget the key.

    ``courses.get_grading_block`` is the worker-private read that adds the key; it is used here and
    the result is reduced to the two fields grading already gives a learner: right or wrong and the
    fixed feedback. The key, the options and any explanation never leave this function.
    """
    from mytutoros.platform.courses.service import get_grading_block
    from mytutoros.platform.learning.grading import grade_response
    from mytutoros.platform.learning.service import _enrollment, _lesson

    row = _enrollment(session, actor, enrollment_id)
    lesson = _lesson(session, actor, row, lesson_id)
    if not any(str(block["id"]) == str(block_id) for block in lesson["blocks"]):
        raise PlatformError("not_found")
    block = get_grading_block(session, actor, row.release_id, lesson_id, block_id)
    try:
        result = grade_response(block, response)
    except PlatformError:
        raise
    except (KeyError, TypeError, ValueError):
        # A block whose protected data cannot be graded is a shape error, never a leak.
        raise PlatformError("validation_error", "Invalid assessment response") from None
    return {
        "correct": bool(result["passed"]),
        "feedback": FEEDBACK_CORRECT if result["passed"] else FEEDBACK_TRY_AGAIN,
    }


def _practice_block(lesson):
    """The first quiz block of a lesson, as the item to practise; its key is never read."""
    block = next(
        (
            item
            for item in lesson.get("blocks") or []
            if str(item.get("type", "")).startswith("quiz.")
        ),
        None,
    )
    return str(block["id"]) if block is not None else None


def next_practice(session, actor, enrollment_id):
    """The next thing to practise: a due review, then a weak topic, then the next lesson.

    Read-only. Reviews come from the mastery service, which reads graded attempts and never
    presents them as an ability judgement; the lesson is confirmed to exist in the pinned release
    before it is offered.
    """
    from mytutoros.platform.learning.service import _enrollment, _release
    from mytutoros.platform.mastery import service as mastery

    row = _enrollment(session, actor, enrollment_id)
    completed = {str(value) for value in row.completed_lesson_ids or []}

    reviews = [item for item in mastery.review_proposals(session, actor, enrollment_id)]
    for review in sorted(reviews, key=lambda item: (item["due_date"], item["lesson_id"])):
        lesson = _row_lesson(session, actor, row, review["lesson_id"])
        if lesson is not None:
            return {
                "kind": "review",
                "lesson_id": review["lesson_id"],
                "block_id": _practice_block(lesson),
                "title": lesson["title"],
                "reason": review["rationale"],
            }

    # A weak topic is a module with a low observed score; its first unfinished lesson is the step.
    weak = sorted(
        (item for item in mastery.topics(session, actor) if item["level"] == "developing"),
        key=lambda item: (item["score"] if item["score"] is not None else 0.0, item["topic"]),
    )
    release = _release(session, actor, row.release_id)
    lessons = _lessons(release)
    # A topic is a module title until lessons carry their own tags (mastery.service.topics).
    by_topic = {module["title"]: list(module["lessons"]) for module in release["modules"]}
    for topic in weak:
        match = next(
            (
                lesson
                for lesson in by_topic.get(topic["topic"], [])
                if str(lesson["id"]) not in completed
            ),
            None,
        )
        if match is not None:
            return {
                "kind": "practice",
                "lesson_id": str(match["id"]),
                "block_id": _practice_block(match),
                "title": match["title"],
                "reason": f"Your recent results in {topic['topic']} were below the review band",
            }

    remaining = next((lesson for lesson in lessons if str(lesson["id"]) not in completed), None)
    if remaining is not None:
        return {
            "kind": "lesson",
            "lesson_id": str(remaining["id"]),
            "block_id": _practice_block(remaining),
            "title": remaining["title"],
            "reason": "The next lesson you have not finished",
        }
    return {"kind": "none", "reason": "Every lesson in this course is finished; nothing is due."}


def mark_step(session, actor, enrollment_id, lesson_id, block_ids, resume_block_id=None):
    """Record that the learner finished one or more steps, through the learning service.

    The service checks that the enrollment is the actor's, that every block belongs to the pinned
    lesson, and that an answer-required block has a passed attempt. Only ids are accepted: there is
    no free text to store. The idempotency key is derived from the request, so a retried call
    returns the first stored result instead of recording the step twice.
    """
    from mytutoros.platform.learning.service import save_progress

    values = [str(value) for value in block_ids or []]
    if not values or len(values) > MAX_BLOCKS or any(not value for value in values):
        raise PlatformError("validation_error", "Choose between one and twenty steps")
    if resume_block_id is not None and not str(resume_block_id):
        raise PlatformError("validation_error", "Invalid resume step")
    key = f"agent.mark:{enrollment_id}:{lesson_id}:{'|'.join(sorted(set(values)))}"
    update = {"completed_block_ids": values}
    if resume_block_id is not None:
        update["resume_block_id"] = str(resume_block_id)
    result = save_progress(session, actor, enrollment_id, lesson_id, update, key[:200])
    return {
        "enrollment_id": result["enrollment_id"],
        "lesson_id": result["lesson_id"],
        "completed_block_ids": result["completed_block_ids"],
        "completed_lesson_ids": result["completed_lesson_ids"],
        "progress_percent": result["progress_percent"],
    }


def _latest_release(session, course):
    """The newest release of a course, from the course's own tenant (as the accessible list does)."""
    from mytutoros.platform.courses.models import CourseRelease

    return session.scalar(
        select(CourseRelease)
        .where(CourseRelease.course_id == course.id, CourseRelease.tenant_id == course.tenant_id)
        .order_by(CourseRelease.release_number.desc())
        .limit(1)
    )


def _started_enrollment(session, actor, course_id):
    from mytutoros.platform.learning.models import Enrollment

    return session.scalar(
        select(Enrollment).where(
            Enrollment.tenant_id == actor.tenant_id,
            Enrollment.learner_id == actor.user_id,
            Enrollment.course_id == course_id,
        )
    )


def available_courses(session, actor, limit=MAX_COURSES):
    """Courses this learner can start: readable to them, published, and not enrolled in yet.

    The candidates come from the accessible-course query the web list reads, so the rule for
    what counts as accessible lives in one place. Each one is then checked with the release
    read the enrollment service itself uses, so a course the enrollment would refuse is never
    offered here.
    """
    from mytutoros.platform.courses import service as courses
    from mytutoros.platform.courses.models import CourseDraft

    limit = max(1, min(MAX_COURSES, int(limit or MAX_COURSES)))
    items = []
    for item in courses.list_accessible_courses(session, actor, limit=100)["items"]:
        if item["enrolled"] or not item["release_id"]:
            continue
        try:
            release = courses._release(session, actor, UUID(item["release_id"]))
        except PlatformError:
            continue
        course = session.get(CourseDraft, UUID(item["id"]))
        if course is None:
            continue
        modules = release.snapshot.get("modules") or []
        items.append(
            {
                "course_id": item["id"],
                "title": item["title"],
                "summary": (course.description or "").strip()[:COURSE_SUMMARY_CHARS],
                "module_count": len(modules),
                "lesson_count": sum(len(module.get("lessons") or []) for module in modules),
                "is_own": course.owner_id == actor.user_id,
            }
        )
        if len(items) >= limit:
            break
    return {"courses": items}


def start_course(session, actor, course_id):
    """Enroll this learner in one course they can start, through the learning service.

    The course must be one ``available_courses`` would offer: readable to the actor, with a
    published release. The enrollment command is the one the learner UI sends, so the service
    checks release access and records the command. Its idempotency key is a digest of the course
    and release, so a repeated call returns the first result. A learner already enrolled in the
    course gets their existing enrollment back, never a second one.
    """
    from mytutoros.platform.courses import service as courses
    from mytutoros.platform.courses.models import CourseDraft
    from mytutoros.platform.learning.service import enroll

    try:
        wanted = UUID(str(course_id))
    except (TypeError, ValueError):
        raise PlatformError("not_found") from None
    _, readable = courses.accessible_course_ids(session, actor)
    course = session.get(CourseDraft, wanted)
    if course is None or wanted not in readable:
        raise PlatformError("not_found")
    release = _latest_release(session, course)
    if release is None:
        raise PlatformError("not_found")
    existing = _started_enrollment(session, actor, wanted)
    if existing is not None:
        row_id, release_id, created = existing.id, existing.release_id, False
    else:
        key = f"agent.start:{wanted}:{release.id}"
        result = enroll(session, actor, release.id, key[:200])
        row_id, release_id, created = UUID(result["id"]), release.id, True
    return {
        "enrollment_id": str(row_id),
        "course_id": str(wanted),
        "release_id": str(release_id),
        "created": created,
        "route": f"/learn/courses/{row_id}",
    }


__all__ = [
    "available_courses",
    "grade_one",
    "mark_step",
    "next_practice",
    "read_progress",
    "start_course",
    "today_plan",
]
