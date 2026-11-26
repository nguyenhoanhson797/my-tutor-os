from datetime import timedelta

from sqlalchemy import select

from mytutoros.platform.identity.models import utcnow
from mytutoros.platform.learning.models import Attempt, Enrollment
from mytutoros.platform.learning.service import _enrollment
from mytutoros.platform.planner.service import current, view

from .models import Evidence

STRONG_AT = 0.8


def topics(session, actor):
    """Topic levels from graded attempts only. Opening or completing a lesson is not mastery.

    A topic is the module title until lessons carry their own tags.
    """
    from mytutoros.platform.courses import service as courses

    current(session, actor)
    known, fractions = set(), {}
    enrollments = session.scalars(
        select(Enrollment).where(
            Enrollment.tenant_id == actor.tenant_id, Enrollment.learner_id == actor.user_id
        )
    ).all()
    if not enrollments:
        return []
    # One release fetch and one attempts read for the page; each release is still authorized
    # on its own, and an unreadable one skips its enrollment exactly as before.
    outlines, unreadable = courses.reader_releases(
        session, actor, {enrollment.release_id for enrollment in enrollments}
    )
    graded_by_enrollment = {}
    for attempt in session.scalars(
        select(Attempt).where(
            Attempt.enrollment_id.in_([enrollment.id for enrollment in enrollments])
        )
    ):
        graded_by_enrollment.setdefault((attempt.enrollment_id, attempt.release_id), []).append(
            attempt
        )
    for enrollment in enrollments:
        if enrollment.release_id in unreadable:
            continue
        outline = outlines[enrollment.release_id]
        lesson_topic = {}
        for module in outline["modules"]:
            known.add(module["title"])
            for lesson in module["lessons"]:
                lesson_topic[str(lesson["id"])] = module["title"]
        for attempt in graded_by_enrollment.get((enrollment.id, enrollment.release_id), ()):
            if attempt.max_score and str(attempt.lesson_id) in lesson_topic:
                fractions.setdefault(lesson_topic[str(attempt.lesson_id)], []).append(
                    attempt.score / attempt.max_score
                )
    items = []
    for topic in sorted(known):
        values = fractions.get(topic)
        if not values:
            items.append({"topic": topic, "level": "new", "score": None})
            continue
        score = round(sum(values) / len(values), 2)
        items.append(
            {
                "topic": topic,
                "level": "strong" if score >= STRONG_AT else "developing",
                "score": score,
            }
        )
    return items


def evidence(session, actor, enrollment_id=None):
    current(session, actor)
    query = select(Evidence).where(
        Evidence.tenant_id == actor.tenant_id, Evidence.user_id == actor.user_id
    )
    if enrollment_id:
        _enrollment(session, actor, enrollment_id)
        query = query.where(Evidence.enrollment_id == enrollment_id)
    rows = []
    for row in session.scalars(query.order_by(Evidence.occurred_at, Evidence.id)):
        # Recheck revoked source access even for derived private evidence.
        enrollment = _enrollment(session, actor, row.enrollment_id)
        if row.release_id != enrollment.release_id:
            continue  # explicit upgrades never carry old assessment estimates
        rows.append(row)
    return rows


def mastery_view(session, actor, enrollment_id=None):
    groups = {}
    for row in evidence(session, actor, enrollment_id):
        group = groups.setdefault(str(row.lesson_id), [])
        group.append(row)
    items = []
    for lesson_id, rows in groups.items():
        scored = [x for x in rows if x.score is not None]
        weighted = [
            (x.score, 1 / (1 + max(0, (utcnow() - x.occurred_at).days) / 30)) for x in scored
        ]
        estimate = (
            sum(score * weight for score, weight in weighted)
            / sum(weight for _, weight in weighted)
            if weighted
            else None
        )
        items.append(
            {
                "lesson_id": lesson_id,
                "estimate": estimate,
                "confidence": min(0.8, len(scored) / 5),
                "assessment_count": len(scored),
                "evidence": [view(x) for x in rows],
                "rule_version": "recency-v1",
                "interpretation": "Observed results, not a permanent ability judgment. Completion alone does not establish mastery.",
            }
        )
    return {"items": items, "next_cursor": None}


def review_proposals(session, actor, enrollment_id):
    rows = evidence(session, actor, enrollment_id)
    groups = {}
    for row in rows:
        if row.kind == "attempt":
            groups.setdefault(str(row.lesson_id), []).append(row)
    reviews = []
    for lesson_id, attempts in groups.items():
        recent = attempts[-3:]
        misses = sum(x.score < 1 for x in recent)
        interval = 1 if misses >= 2 else 7
        reviews.append(
            {
                "lesson_id": lesson_id,
                "due_date": (recent[-1].occurred_at + timedelta(days=interval)).date().isoformat(),
                "evidence_ids": [str(x.id) for x in recent],
                "rationale": "Multiple recent assessment misses suggest optional review, not a fixed knowledge gap."
                if misses >= 2
                else "Optional spaced review after a recent assessment; no ability label is inferred.",
            }
        )
    return reviews
