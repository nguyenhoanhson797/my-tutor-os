from contextlib import contextmanager

from sqlalchemy import event

from mytutoros.platform.learning import service as learning


@contextmanager
def statements_on(session):
    """Every SQL statement the session's engine executes inside the block."""
    seen = []
    engine = session.get_bind().engine

    def record(_conn, _cursor, statement, _parameters, _context, _executemany):
        seen.append(" ".join(statement.split()))

    event.listen(engine, "before_cursor_execute", record)
    try:
        yield seen
    finally:
        event.remove(engine, "before_cursor_execute", record)


def _complete(db):
    session, actor, _, enrollment, lesson, block, _ = db
    learning.submit_attempt(session, actor, enrollment, lesson, block, {"value": True}, "a1")
    learning.save_progress(
        session,
        actor,
        enrollment,
        lesson,
        {"completed_block_ids": [str(block)], "resume_block_id": None, "practice_state": {}},
        "p1",
    )


def test_summary_is_opt_in_and_reports_the_outline_counts(learner_db):
    session, actor, _, enrollment, *_rest = learner_db
    plain = learning.list_enrollments(session, actor)["items"][0]
    assert "counts" not in plain and "current_lesson_title" not in plain

    row = learning.list_enrollments(session, actor, summary=True)["items"][0]
    assert row["current_lesson_title"] == "Lesson"
    assert row["module_title"] == "Module"
    assert row["percent"] == 0
    assert row["last_activity_at"] is None
    assert row["counts"] == {"modules": 1, "lessons": 1, "assessments": 1}


def test_summary_tracks_progress_and_last_activity(learner_db):
    session, actor, _, enrollment, *_rest = learner_db
    _complete(learner_db)
    row = learning.list_enrollments(session, actor, summary=True)["items"][0]
    assert row["percent"] == 100
    assert row["current_lesson_title"] == "Lesson"
    assert row["last_activity_at"] is not None


def test_summary_is_empty_of_activity_for_another_learner(learner_db):
    session, _, outsider, *_rest = learner_db
    assert learning.list_enrollments(session, outsider, summary=True)["items"] == []


def test_summary_reads_last_activity_once_for_the_page(learner_db):
    """The page reads last activity in one grouped statement, not one max() per enrollment.

    On the N+1 shape each row asked for its own max(occurred_at). The release outline is also
    read once per row for the whole page; that part is covered by the harness count in the
    measurement report because an identity-mapped release hides the duplicate statement.
    """
    session, actor, *_rest = learner_db
    with statements_on(session) as seen:
        rows = learning.list_enrollments(session, actor, summary=True)["items"]
    assert len(rows) == 1
    activity_reads = [
        item for item in seen if "max(platform_learning_activity.occurred_at)" in item
    ]
    per_row = [
        item
        for item in activity_reads
        if "GROUP BY platform_learning_activity.enrollment_id" not in item
    ]
    grouped = [
        item
        for item in activity_reads
        if "GROUP BY platform_learning_activity.enrollment_id" in item
    ]
    assert per_row == [], seen
    assert len(grouped) == 1, seen
