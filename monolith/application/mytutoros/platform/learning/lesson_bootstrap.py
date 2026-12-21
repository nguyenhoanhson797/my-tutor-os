"""GET /enrollments/{id}/lessons/{lessonId}/bootstrap: the lesson page in one read.

Every key calls the same service the standalone route calls, so shapes, limits, auth checks,
empty semantics and the per-domain error codes cannot drift. The composite opens with the two
reads that decide whether this learner may see this lesson at all — the enrollment, then the
lesson — so a refusal there is that route's own 404 (another learner's enrollment, an unknown
lesson). After that each domain answers its key, and a domain that raises is answered as that
key's fallback rather than a 500 for the whole page: `release`, `attempts` and `notes` are
null (the client reads them on their own, as it did), `thread` and `lesson_settings` fall back
to their empty/default views so the page still draws. Notes are the learner's note records for
this lesson's blocks, ids scoped to the lesson, in one read keyed by block id; a block with no
record is absent, which is what lets the page skip its per-block note reads.
"""

import logging
from uuid import UUID

from sqlalchemy import select

from mytutoros.platform.errors import PlatformError

from . import service as learning_service
from .models import PrivateNote

logger = logging.getLogger(__name__)

#: How many attempts the aggregate reads: the lesson-wide limit the page used before.
ATTEMPT_LIMIT = 100

EMPTY_SETTINGS = {"view": "lesson", "lead": "kick_off_each_lesson"}


def _panel(name, read, default=None):
    try:
        return read()
    except Exception as error:  # one sick domain must not take down the lesson
        logger.warning("lesson bootstrap panel %s failed: %s", name, type(error).__name__)
        return default


def _notes(session, row, lesson):
    """The learner's note record for every block of this lesson that has one, by block id."""
    # One odd block id (not a UUID) must not cost the lesson its other notes.
    block_ids = []
    for block in lesson["blocks"]:
        try:
            block_ids.append(UUID(str(block["id"])))
        except (ValueError, TypeError, AttributeError):
            continue
    if not block_ids:
        return {}
    records = session.scalars(
        select(PrivateNote).where(
            PrivateNote.enrollment_id == row.id,
            PrivateNote.release_id == row.release_id,
            PrivateNote.block_id.in_(block_ids),
        )
    ).all()
    notes = {}
    for record in records:
        content = record.content or {}
        notes[str(record.block_id)] = {
            "enrollment_id": str(row.id),
            "block_id": str(record.block_id),
            **({"text": "", "reflection": "", "bookmarked": False} | content),
            "updated_at": record.updated_at.isoformat() if record.updated_at else None,
        }
    return notes


def _thread(session, actor, enrollment_id, lesson_id):
    from mytutoros.platform.agent.conversations import lesson_thread

    return lesson_thread(session, actor, enrollment_id, lesson_id)


def _attempts(session, actor, enrollment_id, lesson_id):
    view = learning_service.list_attempts(
        session, actor, enrollment_id, lesson_id, limit=ATTEMPT_LIMIT
    )
    return {"items": view["items"], "next_cursor": view["next_cursor"]}


def lesson_bootstrap(session, actor, enrollment_id, lesson_id):
    # The page is the learner's own lesson or it is not there: both checks, in the order the
    # lesson page made them, and every refusal is the standalone routes' 404.
    row = learning_service._enrollment(session, actor, enrollment_id)
    try:
        lesson = learning_service._lesson(session, actor, row, lesson_id)
    except PlatformError:
        raise PlatformError("not_found") from None
    from mytutoros.platform.memory.lesson_settings import settings_view

    return {
        "enrollment": learning_service.enrollment_view(row),
        "release": _panel(
            "release",
            lambda: learning_service._json(
                learning_service._release(session, actor, row.release_id)
            ),
        ),
        "lesson": learning_service.get_lesson(session, actor, enrollment_id, lesson_id),
        # A lesson with no quiz block answers an empty page, as the page skipped that read.
        "attempts": _panel("attempts", lambda: _attempts(session, actor, enrollment_id, lesson_id)),
        "notes": _panel("notes", lambda: _notes(session, row, lesson)),
        "thread": _panel(
            "thread",
            lambda: _thread(session, actor, enrollment_id, lesson_id),
            default={"conversation_id": None, "turns": []},
        ),
        "lesson_settings": _panel(
            "settings", lambda: settings_view(session, actor), dict(EMPTY_SETTINGS)
        ),
    }
