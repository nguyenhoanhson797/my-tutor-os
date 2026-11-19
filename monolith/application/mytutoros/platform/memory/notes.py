"""L2 course notes: one short note per learner per enrollment.

The consolidation job writes them through ``upsert_note``. The learner can read, edit and
delete their own through the other functions here.
"""

from uuid import UUID

from sqlalchemy import select

from mytutoros.platform.planner.service import current, owned, revision, view

from .models import MemoryNote
from .service import clean_evidence, clean_text, personalization_enabled, personalization_on

MAX_SOURCES = 20


def list_notes(session, actor):
    current(session, actor)
    rows = session.scalars(
        select(MemoryNote)
        .where(MemoryNote.tenant_id == actor.tenant_id, MemoryNote.user_id == actor.user_id)
        .order_by(MemoryNote.updated_at.desc(), MemoryNote.id)
    )
    return [view(row) for row in rows]


def correct_note(session, actor, note_id: UUID, expected: int, text: str):
    row = owned(session, actor, MemoryNote, note_id, True)
    revision(row, expected)
    row.text = clean_text(text)
    row.edited_by_user = True
    row.revision += 1
    session.flush()
    return view(row)


def delete_note(session, actor, note_id: UUID) -> None:
    row = owned(session, actor, MemoryNote, note_id, True)
    session.delete(row)
    session.flush()


def note_text(session, actor, enrollment_id: UUID):
    """The note text a model prompt may carry, or ``None``. Read-only, and no lock is taken.

    ``None`` when personalization is off or the enrollment has no note.
    """
    current(session, actor)
    if not personalization_on(session, actor):
        return None
    return session.scalar(
        select(MemoryNote.text).where(
            MemoryNote.tenant_id == actor.tenant_id,
            MemoryNote.user_id == actor.user_id,
            MemoryNote.enrollment_id == enrollment_id,
        )
    )


def upsert_note(session, actor, enrollment_id: UUID, text: str, sources: list):
    """Write the note for one enrollment. Server code only; the job calls it.

    Returns ``None`` when personalization is off or the learner edited the note, so a
    learner's own wording is never overwritten.
    """
    from mytutoros.platform.learning.service import _enrollment

    current(session, actor)
    cleaned_text = clean_text(text)
    cleaned_sources = clean_evidence(sources, MAX_SOURCES)
    # Raises not_found for an enrollment the learner does not own.
    _enrollment(session, actor, enrollment_id)
    if not personalization_enabled(session, actor):
        return None
    row = session.scalar(
        select(MemoryNote)
        .where(
            MemoryNote.tenant_id == actor.tenant_id,
            MemoryNote.user_id == actor.user_id,
            MemoryNote.enrollment_id == enrollment_id,
        )
        .with_for_update()
    )
    if row is None:
        row = MemoryNote(
            tenant_id=actor.tenant_id,
            user_id=actor.user_id,
            enrollment_id=enrollment_id,
            text=cleaned_text,
            sources=cleaned_sources,
        )
        session.add(row)
    elif row.edited_by_user:
        return None
    else:
        row.text = cleaned_text
        row.sources = cleaned_sources
        row.revision += 1
    session.flush()
    return view(row)
