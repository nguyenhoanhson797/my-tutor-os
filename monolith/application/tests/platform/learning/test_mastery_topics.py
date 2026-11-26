from contextlib import contextmanager

from sqlalchemy import event

from mytutoros.platform.learning import service as learning
from mytutoros.platform.mastery import service as mastery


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


def test_topics_are_new_until_a_graded_attempt_exists(learner_db):
    session, actor, outsider, enrollment, lesson, *_rest = learner_db
    learning.get_lesson(session, actor, enrollment, lesson)
    assert mastery.topics(session, actor) == [{"topic": "Module", "level": "new", "score": None}]
    assert mastery.topics(session, outsider) == []


def test_topic_level_follows_graded_attempt_scores(learner_db):
    session, actor, _, enrollment, lesson, block, _ = learner_db
    learning.submit_attempt(session, actor, enrollment, lesson, block, {"value": True}, "a1")
    assert mastery.topics(session, actor) == [{"topic": "Module", "level": "strong", "score": 1.0}]
    learning.submit_attempt(session, actor, enrollment, lesson, block, {"value": False}, "a2")
    assert mastery.topics(session, actor) == [
        {"topic": "Module", "level": "developing", "score": 0.5}
    ]


def test_topics_read_attempts_for_the_page_in_one_statement(learner_db):
    """Attempts are read once for every enrollment, not once per enrollment.

    On the N+1 shape each enrollment ran its own ``WHERE enrollment_id = ...`` attempt
    query. The harness count for the seeded page (102 statements before) is recorded in the
    branch notes; this guard makes the per-row query fail here.
    """
    session, actor, *_rest = learner_db
    with statements_on(session) as seen:
        mastery.topics(session, actor)
    attempt_reads = [item for item in seen if "FROM platform_learning_attempts" in item]
    assert len(attempt_reads) == 1, seen
    assert "IN (" in attempt_reads[0], attempt_reads[0]
