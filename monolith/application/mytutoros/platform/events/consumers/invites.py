"""Sends invite emails from the outbox. Tokens are minted here and never stored in plaintext."""

import logging
import smtplib
from uuid import UUID

from sqlalchemy import select

from mytutoros.platform.courses.models import CourseDraft
from mytutoros.platform.errors import PlatformError
from mytutoros.platform.events.models import ConsumerReceipt, OutboxEvent
from mytutoros.platform.events.outbox import consume_event
from mytutoros.platform.identity.models import utcnow
from mytutoros.platform.sharing.invites import issue_accept_token
from mytutoros.platform.sharing.models import CourseInvite

logger = logging.getLogger(__name__)
EVENT_TYPE = "invite.created"
CONSUMER = "invite.email.v1"
SUBJECT = "You are invited to a course on My Tutor OS"


def _body(course_title, link):
    return (
        f'You were invited to the course "{course_title}" on My Tutor OS.\n\n'
        "Accept the invitation by signing in with the invited email address:\n"
        f"{link}\n\n"
        "The link expires in 7 days and works once.\n"
    )


def _effect(transaction, event, settings, sender):
    invite = transaction.get(CourseInvite, UUID(event.payload["invite_id"]))
    if (
        invite is None
        or invite.revoked_at is not None
        or invite.accepted_at is not None
        or invite.expires_at <= utcnow()
    ):
        return
    course = transaction.get(CourseDraft, invite.course_id)
    token = issue_accept_token(transaction, invite)
    link = settings.public_base_url.rstrip("/") + "/invites/" + token
    sender.send(invite.invited_email, SUBJECT, _body(course.title if course else "a course", link))


def process_pending_invite_emails(session, settings, sender, limit=50):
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
            # A failed send rolls back its savepoint, including the minted digest, so the retry is clean.
            with session.begin_nested():
                consume_event(
                    session,
                    event.id,
                    CONSUMER,
                    lambda transaction, current: _effect(transaction, current, settings, sender),
                )
            processed += 1
        except (smtplib.SMTPException, OSError, PlatformError):
            logger.warning("invite email deferred for outbox event %s", event.id)
    return processed
