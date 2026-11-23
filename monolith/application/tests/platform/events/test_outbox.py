from uuid import uuid4

import pytest
from sqlalchemy import select

from mytutoros.platform.context import ResourceRef
from mytutoros.platform.events.models import ConsumerReceipt, OutboxEvent
from mytutoros.platform.events.outbox import append_event, consume_event, dispatch_events
from mytutoros.platform.identity.service import create_session, resolve_actor, signup

pytestmark = pytest.mark.integration


def test_outbox_broker_loss_receipt_replay_and_rollback(pg_session):
    session = pg_session
    user, tenant = signup(session, "event@example.test", "a valid long password", "Event")
    auth, token = create_session(session, user, tenant)
    actor = resolve_actor(session, token)
    ref = ResourceRef("enrollment", uuid4(), tenant.id, user.id)
    event = append_event(
        session, actor, "learning.progress_updated.v1", ref, "one", {"lesson_id": str(uuid4())}
    )

    def unavailable(event_id):
        raise ConnectionError()

    dispatch_events(session, unavailable)
    assert event.published_at is None

    def apply(transaction, source):
        transaction.info["effect_count"] = transaction.info.get("effect_count", 0) + 1

    assert consume_event(session, event.id, "test", apply)
    assert not consume_event(session, event.id, "test", apply)
    assert session.info["effect_count"] == 1
    session.rollback()
    assert session.scalar(select(OutboxEvent.id)) is None
    assert session.scalar(select(ConsumerReceipt.id)) is None
