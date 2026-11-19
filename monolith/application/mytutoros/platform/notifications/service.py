from uuid import UUID

from sqlalchemy import func, select, update

from mytutoros.platform.errors import PlatformError
from mytutoros.platform.identity.models import utcnow
from mytutoros.platform.identity.service import actor_for_user

from .models import Notification

PAGE_SIZE = 25
MAX_BATCH = 100


def _current(session, actor):
    return actor_for_user(session, actor.user_id, actor.tenant_id, actor.session_id)


def view(row):
    return {
        "id": str(row.id),
        "kind": row.kind,
        "title": row.title,
        "body": row.body,
        "ref": row.ref,
        "created_at": row.created_at.isoformat(),
        "read": row.read_at is not None,
    }


def notify(session, tenant_id, user_id, kind, title, body, ref, dedupe_key=None):
    """Create one notification in the caller's transaction. A repeated dedupe key returns the first."""
    if dedupe_key:
        existing = session.scalar(
            select(Notification).where(
                Notification.user_id == user_id, Notification.dedupe_key == dedupe_key
            )
        )
        if existing is not None:
            return view(existing)
    row = Notification(
        tenant_id=tenant_id,
        user_id=user_id,
        kind=kind,
        title=title[:200],
        body=body[:500],
        ref=ref,
        dedupe_key=dedupe_key,
    )
    session.add(row)
    session.flush()
    return view(row)


def list_notifications(session, actor, limit=PAGE_SIZE):
    _current(session, actor)
    if not 1 <= limit <= MAX_BATCH:
        raise PlatformError("validation_error")
    # Notifications belong to the person. An invitee may sign in under another tenant.
    rows = session.scalars(
        select(Notification)
        .where(Notification.user_id == actor.user_id)
        .order_by(Notification.created_at.desc(), Notification.id)
        .limit(limit)
    ).all()
    return {"items": [view(row) for row in rows]}


def unread_count(session, actor):
    _current(session, actor)
    count = session.scalar(
        select(func.count())
        .select_from(Notification)
        .where(Notification.user_id == actor.user_id, Notification.read_at.is_(None))
    )
    return {"count": count}


def _ids(values):
    if not isinstance(values, list) or not 1 <= len(values) <= MAX_BATCH:
        raise PlatformError("validation_error", "Choose between 1 and 100 notifications")
    try:
        return [value if isinstance(value, UUID) else UUID(str(value)) for value in values]
    except ValueError:
        raise PlatformError("validation_error") from None


def mark_read(session, actor, ids):
    _current(session, actor)
    ids = _ids(ids)
    result = session.execute(
        update(Notification)
        .where(
            Notification.id.in_(ids),
            Notification.user_id == actor.user_id,
            Notification.read_at.is_(None),
        )
        .values(read_at=utcnow())
        .execution_options(synchronize_session=False)
    )
    return {"updated": result.rowcount}
