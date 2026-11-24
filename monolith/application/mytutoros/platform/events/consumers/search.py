"""Keeps the course search index current from the outbox.

``course.release_published.v1`` already exists; this consumer reads the published snapshot and
writes one document per block. It runs in the worker cycle beside the invite consumer, so a
publish that succeeded is indexed without holding a request open, and a failure is retried from
the same event.
"""

import logging

from sqlalchemy import select

from mytutoros.platform.courses.models import CourseRelease
from mytutoros.platform.courses.service import reader_outline
from mytutoros.platform.errors import PlatformError
from mytutoros.platform.events.models import ConsumerReceipt, OutboxEvent
from mytutoros.platform.events.outbox import consume_event
from mytutoros.platform.search.course import index_release

logger = logging.getLogger(__name__)
EVENT_TYPE = "course.release_published.v1"
CONSUMER = "course.search.index.v1"


def _effect(transaction, event):
    release = transaction.get(CourseRelease, event.payload["release_id"])
    if release is None:
        return
    index_release(
        transaction,
        tenant_id=release.tenant_id,
        course_id=release.course_id,
        release_id=release.id,
        # reader_outline applies the learner projection: instructor-only blocks never reach
        # the index, and the snapshot already had answer keys removed at publish.
        snapshot=reader_outline(release.snapshot),
    )


def process_pending_release_indexes(session, limit=20):
    pending = session.scalars(
        select(OutboxEvent)
        .where(
            OutboxEvent.event_type == EVENT_TYPE,
            ~select(ConsumerReceipt.event_id)
            .where(
                ConsumerReceipt.event_id == OutboxEvent.id,
                ConsumerReceipt.consumer_name == CONSUMER,
            )
            .exists(),
        )
        .order_by(OutboxEvent.occurred_at)
        .limit(limit)
    ).all()
    processed = 0
    for event in pending:
        try:
            # A failed index write rolls back its savepoint and leaves the event for the next cycle.
            with session.begin_nested():
                consume_event(
                    session,
                    event.id,
                    CONSUMER,
                    lambda transaction, current: _effect(transaction, current),
                )
            processed += 1
        except (PlatformError, ValueError):
            logger.warning("course search index deferred for outbox event %s", event.id)
    return processed
