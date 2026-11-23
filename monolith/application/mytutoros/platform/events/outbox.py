import hashlib
import json

from sqlalchemy import select
from sqlalchemy.dialects.postgresql import insert

from mytutoros.platform.errors import PlatformError
from mytutoros.platform.events.models import ConsumerReceipt, OutboxEvent
from mytutoros.platform.identity.models import utcnow
from mytutoros.platform.identity.service import actor_for_user


def request_digest(value):
    return hashlib.sha256(
        json.dumps(value, sort_keys=True, separators=(",", ":"), default=str).encode()
    ).hexdigest()


def append_event(transaction, actor, event_type, subject_ref, idempotency_key, payload=None):
    actor_for_user(transaction, actor.user_id, actor.tenant_id, actor.session_id)
    if (
        subject_ref.tenant_id != actor.tenant_id
        or not idempotency_key
        or len(idempotency_key) > 128
    ):
        raise PlatformError("validation_error")
    payload = payload or {}
    # Events contain identifiers and scalar evidence, never arbitrary private prose.
    if any(
        key.lower() in {"password", "token", "answer", "notes", "reflection", "content", "prompt"}
        for key in payload
    ):
        raise PlatformError("validation_error")
    digest = request_digest([event_type, subject_ref.kind, subject_ref.id, payload])
    values = dict(
        tenant_id=actor.tenant_id,
        actor_id=actor.user_id,
        event_type=event_type,
        subject_kind=subject_ref.kind,
        subject_id=subject_ref.id,
        idempotency_key=idempotency_key,
        request_digest=digest,
        payload=payload,
    )
    transaction.execute(
        insert(OutboxEvent)
        .values(**values)
        .on_conflict_do_nothing(
            index_elements=["tenant_id", "actor_id", "event_type", "idempotency_key"]
        )
    )
    event = transaction.scalar(
        select(OutboxEvent).where(
            OutboxEvent.tenant_id == actor.tenant_id,
            OutboxEvent.actor_id == actor.user_id,
            OutboxEvent.event_type == event_type,
            OutboxEvent.idempotency_key == idempotency_key,
        )
    )
    if event.request_digest != digest:
        raise PlatformError("idempotency_conflict")
    return event


def consume_event(transaction, event_id, consumer_name, effect):
    event = transaction.scalar(
        select(OutboxEvent).where(OutboxEvent.id == event_id).with_for_update()
    )
    if not event:
        raise PlatformError("not_found")
    receipt = transaction.scalar(
        select(ConsumerReceipt).where(
            ConsumerReceipt.event_id == event_id, ConsumerReceipt.consumer_name == consumer_name
        )
    )
    if receipt:
        return False
    effect(transaction, event)
    transaction.add(ConsumerReceipt(event_id=event_id, consumer_name=consumer_name))
    transaction.flush()
    return True


def dispatch_events(transaction, publish, limit=100):
    events = transaction.scalars(
        select(OutboxEvent)
        .where(OutboxEvent.published_at.is_(None))
        .order_by(OutboxEvent.occurred_at)
        .limit(limit)
        .with_for_update(skip_locked=True)
    ).all()
    for event in events:
        event.attempt_count += 1
        try:
            publish(str(event.id))
        except Exception:
            continue
        event.published_at = utcnow()
    return len(events)
