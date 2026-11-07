from uuid import uuid4

import pytest

from mytutoros.platform.errors import PlatformError
from mytutoros.platform.notifications import service


def test_notify_is_idempotent_for_the_same_dedupe_key(notifications_db):
    session, actor, _ = notifications_db
    first = service.notify(
        session,
        actor.tenant_id,
        actor.user_id,
        "plan_reminder",
        "Study block today",
        "Lesson One, 25 minutes",
        {"type": "plan_item", "id": "lesson-1:2026-11-02"},
        dedupe_key="plan:lesson-1:2026-11-02",
    )
    again = service.notify(
        session,
        actor.tenant_id,
        actor.user_id,
        "plan_reminder",
        "Study block today",
        "Lesson One, 25 minutes",
        {"type": "plan_item", "id": "lesson-1:2026-11-02"},
        dedupe_key="plan:lesson-1:2026-11-02",
    )
    assert again["id"] == first["id"]
    assert service.unread_count(session, actor) == {"count": 1}


def test_list_unread_and_mark_read_are_owner_scoped(notifications_db):
    session, actor, outsider = notifications_db
    kept = service.notify(session, actor.tenant_id, actor.user_id, "listing_approved", "A", "", {})
    service.notify(session, actor.tenant_id, actor.user_id, "invite_received", "B", "", {})
    assert len(service.list_notifications(session, actor)["items"]) == 2
    assert service.list_notifications(session, outsider)["items"] == []
    assert service.unread_count(session, outsider) == {"count": 0}

    # Another user's ids change nothing, and the response does not reveal them.
    assert service.mark_read(session, outsider, [kept["id"]]) == {"updated": 0}
    assert service.unread_count(session, actor) == {"count": 2}

    assert service.mark_read(session, actor, [kept["id"]]) == {"updated": 1}
    assert service.mark_read(session, actor, [kept["id"]]) == {"updated": 0}
    assert service.unread_count(session, actor) == {"count": 1}


def test_mark_read_rejects_oversized_batches(notifications_db):
    session, actor, _ = notifications_db
    with pytest.raises(PlatformError) as error:
        service.mark_read(session, actor, [str(uuid4()) for _ in range(101)])
    assert error.value.code == "validation_error"
