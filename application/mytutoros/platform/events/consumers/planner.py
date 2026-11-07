from uuid import UUID

from sqlalchemy import select

from mytutoros.platform.context import ResourceRef
from mytutoros.platform.errors import PlatformError
from mytutoros.platform.events.models import ConsumerReceipt, OutboxEvent
from mytutoros.platform.events.outbox import consume_event
from mytutoros.platform.identity.service import actor_for_user
from mytutoros.platform.jobs.models import Job
from mytutoros.platform.jobs.service import enqueue_job
from mytutoros.platform.learning.models import Attempt, Enrollment, LessonProgress
from mytutoros.platform.learning.service import _enrollment
from mytutoros.platform.mastery.models import Evidence

EVENT_TYPES = frozenset({"learning.attempt_submitted.v1", "learning.progress_updated.v1"})
CONSUMER = "planner.evidence.v1"
JOB_KIND = "planner.consume.v1"


def _effect(session, event):
    enrollment = session.get(Enrollment, event.subject_id)
    if (
        not enrollment
        or enrollment.tenant_id != event.tenant_id
        or enrollment.learner_id != event.actor_id
    ):
        raise PlatformError("not_found")
    actor = actor_for_user(session, event.actor_id, event.tenant_id, UUID(int=0))
    _enrollment(session, actor, enrollment.id)
    if event.payload.get("release_id") != str(enrollment.release_id):
        # An explicit upgrade invalidates old pending effects, not historical rows.
        return
    if event.event_type == "learning.attempt_submitted.v1":
        source = session.get(Attempt, UUID(event.payload["attempt_id"]))
        if (
            not source
            or source.enrollment_id != enrollment.id
            or source.release_id != enrollment.release_id
        ):
            raise PlatformError("not_found")
        lesson_id, source_id, score, kind = (
            source.lesson_id,
            source.id,
            source.score / source.max_score,
            "attempt",
        )
    else:
        if not event.payload.get("lesson_id"):
            return
        lesson_id = UUID(event.payload["lesson_id"])
        source = session.scalar(
            select(LessonProgress).where(
                LessonProgress.enrollment_id == enrollment.id,
                LessonProgress.release_id == enrollment.release_id,
                LessonProgress.lesson_id == lesson_id,
            )
        )
        if source is None:
            raise PlatformError("not_found")
        source_id, score, kind = source.id, None, "progress"
    session.add(
        Evidence(
            tenant_id=event.tenant_id,
            user_id=event.actor_id,
            event_id=event.id,
            enrollment_id=enrollment.id,
            release_id=enrollment.release_id,
            lesson_id=lesson_id,
            source_id=source_id,
            score=score,
            kind=kind,
            occurred_at=event.occurred_at,
            provenance={
                "event_type": event.event_type,
                "source_kind": kind,
                "rule_version": "observed-v1",
            },
        )
    )


def consume_learning_event(session, event_id):
    event = session.get(OutboxEvent, event_id)
    if event is None or event.event_type not in EVENT_TYPES:
        raise PlatformError("not_found")
    return consume_event(session, event_id, CONSUMER, _effect)


def queue_pending_events(session, limit=100):
    from sqlalchemy import String, cast

    # Already queued/terminal jobs must not starve later events behind a limit.
    already_queued = (
        select(Job.id)
        .where(
            Job.kind == JOB_KIND,
            Job.tenant_id == OutboxEvent.tenant_id,
            Job.actor_id == OutboxEvent.actor_id,
            Job.idempotency_key == cast(OutboxEvent.id, String),
        )
        .exists()
    )
    query = (
        select(OutboxEvent)
        .where(
            OutboxEvent.event_type.in_(EVENT_TYPES),
            ~already_queued,
            ~select(ConsumerReceipt.event_id)
            .where(
                ConsumerReceipt.event_id == OutboxEvent.id,
                ConsumerReceipt.consumer_name == CONSUMER,
            )
            .exists(),
        )
        .order_by(OutboxEvent.occurred_at)
        .limit(limit)
    )
    count = 0
    for event in session.scalars(query):
        try:
            with session.begin_nested():
                actor = actor_for_user(session, event.actor_id, event.tenant_id, UUID(int=0))
                enrollment = _enrollment(session, actor, event.subject_id)
                enqueue_job(
                    session,
                    actor,
                    JOB_KIND,
                    ResourceRef(
                        "enrollment", enrollment.id, enrollment.tenant_id, enrollment.learner_id
                    ),
                    str(event.id),
                    {"event_id": str(event.id)},
                )
                count += 1
        except PlatformError as error:
            if error.code not in {"not_found", "unauthenticated", "forbidden"}:
                raise
    return count


def handle_job(session, lease):
    event = session.get(OutboxEvent, UUID(lease.payload["event_id"]))
    if (
        not event
        or event.tenant_id != lease.actor.tenant_id
        or event.actor_id != lease.actor.user_id
        or event.subject_id != lease.resource.id
    ):
        raise PlatformError("not_found")
    consume_learning_event(session, event.id)
    return {"event_id": str(event.id)}
